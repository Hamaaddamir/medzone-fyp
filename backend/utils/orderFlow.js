import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { restoreConsumption } from './saleConsumption.js';

// Once an order reaches a terminal state it cannot be transitioned again —
// prevents e.g. a Delivered order being moved back to Pending, a Rejected order
// being reopened, or a collected pickup order being marked picked up twice.
// 'Returned' is terminal too: the customer refused the order, the medicines went
// back on the shelf and the rider owes nothing for it. Reopening one would either
// re-charge the customer or re-credit the stock.
export const TERMINAL_ORDER_STATUSES = ['Delivered', 'Rejected', 'picked_up', 'Returned'];

// Statuses that count as realised revenue. Pickup orders finish at 'picked_up'
// rather than 'Delivered', so every revenue query must consider both or pickup
// sales silently vanish from the CEO dashboard and the pharmacist's Billing page.
//
// 'Returned' is deliberately absent — a refused delivery earns nobody anything.
export const REVENUE_STATUSES = ['Delivered', 'picked_up'];

// The pickup flow is strictly ordered:
//   Pending → Confirmed → Assigned → Preparing → ready_for_pickup → picked_up
// (with Rejected available until the order is being handed over).
export const PICKUP_NEXT = {
    Pending: ['Confirmed', 'Rejected'],
    Confirmed: ['Assigned', 'Rejected'],
    Assigned: ['Preparing', 'Rejected'],
    Preparing: ['ready_for_pickup', 'Rejected'],
    ready_for_pickup: ['picked_up'],
};

// The delivery flow. 'Dispatched' is reachable ONLY from 'Ready' — a manager
// used to be able to dispatch straight from Confirmed/Assigned/Preparing,
// skipping the cashier's own prepare/ready hand-off entirely, so an order
// could be marked dispatched (and a rider sent) before the cashier had even
// started preparing it. What was already closed, and stays closed: the jump
// out of Pending — an unaccepted order could previously be marked Delivered
// in one call, which both skipped the accept step and booked revenue for an
// order nobody had looked at.
export const ONLINE_NEXT = {
    Pending: ['Confirmed', 'Rejected'],
    Confirmed: ['Assigned', 'Preparing', 'Ready', 'Rejected'],
    Assigned: ['Preparing', 'Ready', 'Rejected'],
    Preparing: ['Ready', 'Rejected'],
    Ready: ['available_for_pickup', 'Dispatched', 'Delivered', 'Rejected'],
    // Batch H1: the rider broadcast window. A rider's accept (or the manager's
    // manual Assign Rider) returns the order to 'Ready' with a rider attached —
    // the exact state the pre-H1 accept produced — so arrived-pharmacy,
    // picked-up and the OTP flow downstream are untouched.
    available_for_pickup: ['Ready', 'Dispatched', 'Rejected'],
    // A dispatched order can come back: the customer refuses it at the door and
    // the rider carries it to the pharmacy, where the return OTP closes it out.
    Dispatched: ['Delivered', 'Rejected', 'Returned'],
};

/**
 * Gate an order status change.
 *
 * Pickup orders are validated against the strict PICKUP_NEXT graph; online orders
 * against the looser ONLINE_NEXT one. Walk-ins pass straight through — they are
 * created already at 'Delivered', so the terminal check above is the only rule
 * that can ever apply to them.
 *
 * @returns {{ok: true} | {ok: false, message: string}}
 */
export function validateTransition(order, next) {
    if (TERMINAL_ORDER_STATUSES.includes(order.orderStatus)) {
        return {
            ok: false,
            message: `Cannot change status of an order that is already ${order.orderStatus}`,
        };
    }

    if (order.orderType === 'walkin') return { ok: true };

    const isPickup = order.orderType === 'pickup';
    const graph = isPickup ? PICKUP_NEXT : ONLINE_NEXT;
    const allowed = graph[order.orderStatus] || [];
    if (!allowed.includes(next)) {
        // Dispatching before the cashier has marked the order Ready is the
        // specific gap this graph exists to close — worth its own message
        // rather than the generic one below, so both the manager's Dispatch
        // button and the rider's own pickup-confirmation route (which reuses
        // this same validator) surface exactly why.
        if (next === 'Dispatched' && !isPickup && !['Ready', 'available_for_pickup'].includes(order.orderStatus)) {
            return { ok: false, message: 'Order must be marked Ready by cashier before dispatching' };
        }
        return {
            ok: false,
            message: `Invalid transition for a ${isPickup ? 'pickup' : 'delivery'} order: ${order.orderStatus} → ${next}`,
        };
    }
    return { ok: true };
}

/**
 * Return an order's reserved stock to the shelf.
 *
 * Stock is deducted the moment an order is created (see routes/order.js and the
 * Stripe checkout in routes/payments.js), so an order that never completes has to
 * give it back or the units are lost from inventory permanently.
 *
 * Callers MUST have already established that the order is leaving a live state for
 * a terminal one — `validateTransition` refuses to move an order that is already
 * terminal, which is what stops a double-reject from crediting the stock twice.
 */
export async function restoreOrderStock(order) {
    const items = order.items?.length ? order.items : order.medicines;
    if (!items?.length) return;

    for (const item of items) {
        if (!item.medicineId || !(item.quantity > 0)) continue;

        // Batch F3 — the reverse of utils/saleConsumption.js's deductAndConsume,
        // which is what actually drew this order's stock down (routes/order.js,
        // routes/payments.js). `item.quantity` has always meant base units — it
        // was already what a strip/loose split multiplied out to, unchanged
        // through F1/F2 — so it needs no conversion here.
        //
        // Crediting only the aggregate, as this used to, left every lot
        // `item.batchConsumption` drew from permanently short of what is
        // genuinely back on the shelf — the exact drift Batch F2 fixed for a
        // stock adjustment, now fixed here too. An order placed before Batch
        // F3 has no batchConsumption recorded (online orders never drew from
        // lots before this), so restoreConsumption's loop over it is simply
        // empty and only the aggregate moves, which is correct for those.
        await restoreConsumption({
            medicineId: item.medicineId,
            baseQty: item.quantity,
            batchConsumption: item.batchConsumption,
        });
    }
}

/**
 * Whether a value is a usable order quantity.
 *
 * Guards the `$gte` stock check in every order-creating route: a negative quantity
 * satisfies `stockQuantity: { $gte: -5 }` trivially and then `$inc`s the shelf
 * count UPWARD, and a fractional one leaves stock at 4.5 units. Today only the
 * Order schema's `min: 1` catches these, and only after the deduction has already
 * been written.
 */
export function isValidQuantity(value) {
    return Number.isInteger(value) && value > 0 && value <= 1000;
}

/**
 * Compose the counter address a pickup customer should be sent to.
 *
 * A pharmacy is a User with role 'pharmacist'. Branch managers created from a
 * CEO's branch request carry a specific `branchName` but User.address is only
 * required for self-signup pharmacists (those without a parentId) — so a branch
 * can legitimately have no address at all, and the fallback must still name the
 * place rather than rendering "… — undefined".
 */
export async function resolvePickupAddress(pharmacistId) {
    const pharmacy = await User.findById(pharmacistId).select('pharmacyName branchName address');
    if (!pharmacy) return 'Pharmacy counter';

    const name = pharmacy.branchName || pharmacy.pharmacyName || 'Pharmacy';
    const where = (pharmacy.address || '').trim();
    return where ? `${name} — ${where}` : `${name} (contact the pharmacy for directions)`;
}

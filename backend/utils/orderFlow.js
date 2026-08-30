import User from '../models/User.js';

// Once an order reaches a terminal state it cannot be transitioned again —
// prevents e.g. a Delivered order being moved back to Pending, a Rejected order
// being reopened, or a collected pickup order being marked picked up twice.
export const TERMINAL_ORDER_STATUSES = ['Delivered', 'Rejected', 'picked_up'];

// Statuses that count as realised revenue. Pickup orders finish at 'picked_up'
// rather than 'Delivered', so every revenue query must consider both or pickup
// sales silently vanish from the CEO dashboard and the pharmacist's Billing page.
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

/**
 * Gate an order status change.
 *
 * Pickup orders are validated against the PICKUP_NEXT graph. Online and walk-in
 * orders deliberately pass straight through once the terminal check clears —
 * their existing flow is permissive on purpose (a manager can dispatch straight
 * from Confirmed, skipping the cashier), and enforcing a linear graph on them
 * would break that established workflow.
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

    if (order.orderType !== 'pickup') return { ok: true };

    const allowed = PICKUP_NEXT[order.orderStatus] || [];
    if (!allowed.includes(next)) {
        return {
            ok: false,
            message: `Invalid transition for a pickup order: ${order.orderStatus} → ${next}`,
        };
    }
    return { ok: true };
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

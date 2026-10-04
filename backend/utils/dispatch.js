import Order from '../models/Order.js';
import User from '../models/User.js';
import { emitTo } from '../socket.js';
import { notifyBranch } from './notify.js';
import { haversineMetres } from './osrm.js';
import { DELIVERY_FEE, COD_CAP, riderCut } from './riderPay.js';
import { outstandingCodForRider } from './riderCod.js';
import { openOrderConversations } from './chatGuard.js';
import { freshRiderIds, getRiderPosition } from './riderPositions.js';

/**
 * Batch H1 — rider-picks dispatch.
 *
 * When a delivery order becomes Ready the server moves it to
 * 'available_for_pickup' and broadcasts it to nearby online riders; the first to
 * accept wins. The manager's Assign Rider dropdown (routes/order.js) stays as the
 * fallback and cancels any live broadcast the moment it is used.
 *
 * The timers live in this module-level map rather than on the order document: a
 * mongoose document is re-fetched on every request, so a handle stored on one
 * would be gone by the time the accept route needed to cancel it. A restart
 * drops them, which is why `Order.dispatchStartedAt` is persisted — the manager's
 * dashboard derives "needs manual assignment" from that date, not from a timer.
 */

export const FIRST_RADIUS_KM = 3;
export const WIDENED_RADIUS_KM = 5;
export const CARD_WINDOW_MS = 30 * 1000;
export const WIDEN_AFTER_MS = 30 * 1000;
export const STUCK_AFTER_MS = 60 * 1000;
// Network latency allowance on a card that has just ticked to zero.
const ACCEPT_GRACE_MS = 2000;

// orderId -> { widenTimer, stuckTimer, notified: Map<riderId, cardExpiresAtMs> }
const dispatches = new Map();

const isCoord = (n) => typeof n === 'number' && Number.isFinite(n);

// Area only, never the street: the full address is revealed after accept.
const customerAreaOf = (order) => {
    const a = order.deliveryAddress || {};
    return (a.city || a.state || '').trim() || 'Customer area';
};

export const hasActiveDispatch = (orderId) => dispatches.has(String(orderId));

/**
 * Stop a broadcast and tell every rider who was shown the card that it is gone.
 * Safe to call when nothing is active.
 */
export function cancelDispatch(orderId) {
    const id = String(orderId);
    const state = dispatches.get(id);
    if (!state) return;
    clearTimeout(state.widenTimer);
    clearTimeout(state.stuckTimer);
    dispatches.delete(id);
    for (const riderId of state.notified.keys()) {
        emitTo(`user_${riderId}`, 'order_taken', { orderId: id });
    }
}

async function broadcast(orderId, radiusKm) {
    const id = String(orderId);
    const state = dispatches.get(id);
    if (!state) return;

    const order = await Order.findById(orderId).select(
        'orderId pharmacistId paymentMethod deliveryAddress orderStatus'
    );
    if (!order || order.orderStatus !== 'available_for_pickup') {
        cancelDispatch(id);
        return;
    }

    const pharmacy = await User.findById(order.pharmacistId).select(
        'pharmacyName branchName name latitude longitude'
    );
    const hasOrigin = isCoord(pharmacy?.latitude) && isCoord(pharmacy?.longitude);

    // Candidates are the riders whose app reported a position recently (real GPS,
    // or their chosen zone's centre when they denied location — Batch H2); the
    // database then confirms they are still online and in good standing.
    const reporting = freshRiderIds();
    const riders = reporting.length === 0 ? [] : await User.find({
        _id: { $in: reporting },
        role: 'rider',
        isApproved: true,
        isActive: true,
        isBanned: false,
        isSuspended: false,
        riderStatus: 'online',
    }).select('name');

    const isCod = order.paymentMethod === 'cod';
    const expiresAt = Date.now() + CARD_WINDOW_MS;
    let sent = 0;

    for (const rider of riders) {
        const riderId = String(rider._id);
        if (state.notified.has(riderId)) continue;

        const position = getRiderPosition(riderId);
        if (!position) continue;
        let distanceKm = null;
        if (hasOrigin) {
            distanceKm = haversineMetres(
                pharmacy.latitude, pharmacy.longitude, position.lat, position.lng
            ) / 1000;
            if (distanceKm > radiusKm) continue;
        }

        // A rider already holding the cash cap keeps taking prepaid work only.
        if (isCod && (await outstandingCodForRider(rider._id)) >= COD_CAP) continue;

        // The state may have been cancelled while the awaits above ran.
        if (!dispatches.has(id)) return;

        state.notified.set(riderId, expiresAt);
        emitTo(`user_${riderId}`, 'new_order_available', {
            orderId: id,
            orderIdDisplay: order.orderId,
            pharmacyName: pharmacy?.pharmacyName || pharmacy?.branchName || pharmacy?.name || 'Pharmacy',
            customerArea: customerAreaOf(order),
            deliveryFee: DELIVERY_FEE,
            riderEarnings: riderCut(DELIVERY_FEE),
            distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
            // The pharmacy's point, so the rider app can re-measure live as the
            // rider moves and keep the pool sorted nearest-first (Batch H2).
            pharmacyLat: hasOrigin ? pharmacy.latitude : null,
            pharmacyLng: hasOrigin ? pharmacy.longitude : null,
            expiresAt,
        });
        console.log(
            `📡 dispatch ${order.orderId}: ${riderId} at ${position.lat.toFixed(4)},${position.lng.toFixed(4)} (${position.source}) `
            + `is ${distanceKm === null ? '?' : distanceKm.toFixed(1)} km from the pharmacy`
        );
        sent += 1;
    }

    console.log(`📡 dispatch ${order.orderId}: ${sent} rider(s) notified within ${radiusKm} km`);
}

async function markStuck(orderId) {
    const id = String(orderId);
    const state = dispatches.get(id);
    if (!state) return;
    clearTimeout(state.widenTimer);
    dispatches.delete(id);

    const order = await Order.findById(orderId).select('orderId pharmacistId orderStatus');
    if (!order || order.orderStatus !== 'available_for_pickup') return;

    emitTo(`pharmacy_${order.pharmacistId}`, 'order_stuck', {
        orderId: id,
        orderIdDisplay: order.orderId,
    });
    await notifyBranch(order.pharmacistId, {
        type: 'general',
        title: 'No rider accepted',
        body: `Order ${order.orderId} was not accepted by any rider. Assign one manually.`,
        relatedId: order._id,
    });
}

/**
 * Open the broadcast for a Ready delivery order.
 *
 * The status flip is a conditional update, so two callers racing to start the
 * same order's dispatch (a cashier's Ready and a manager's) open exactly one.
 *
 * TODO future: implement acceptance rate tracking and auto-assign
 * after N consecutive skips to prevent cherry-picking
 *
 * @returns {Promise<boolean>} whether this call opened the broadcast
 */
export async function startDispatch(order) {
    const id = String(order._id);
    if (dispatches.has(id)) return false;

    const claimed = await Order.findOneAndUpdate(
        { _id: order._id, orderStatus: 'Ready', orderType: { $ne: 'pickup' } },
        { $set: { orderStatus: 'available_for_pickup', dispatchStartedAt: new Date() } },
        { new: true }
    ).select('orderStatus dispatchStartedAt customerId pharmacistId');
    if (!claimed) return false;

    // Keep the caller's in-memory document in step, or its own later save would
    // write the stale 'Ready' straight back.
    order.orderStatus = claimed.orderStatus;
    order.dispatchStartedAt = claimed.dispatchStartedAt;

    const state = { notified: new Map(), widenTimer: null, stuckTimer: null };
    dispatches.set(id, state);

    emitTo(`pharmacy_${claimed.pharmacistId}`, 'order_update', {
        orderId: id,
        status: 'available_for_pickup',
        dispatchStartedAt: claimed.dispatchStartedAt,
    });
    emitTo(`user_${claimed.customerId}`, 'order_update', { orderId: id, status: 'available_for_pickup' });

    state.widenTimer = setTimeout(() => {
        broadcast(id, WIDENED_RADIUS_KM).catch((e) => console.error(`dispatch widen failed: ${e.message}`));
    }, WIDEN_AFTER_MS);
    state.stuckTimer = setTimeout(() => {
        markStuck(id).catch((e) => console.error(`dispatch stuck failed: ${e.message}`));
    }, STUCK_AFTER_MS);

    await broadcast(id, FIRST_RADIUS_KM);
    return true;
}

/**
 * A rider claims a broadcast order. The conditional findOneAndUpdate is the race
 * guard: it only matches while the order is still 'available_for_pickup', so of
 * two simultaneous accepts exactly one writes.
 *
 * On success the order goes back to 'Ready' with the rider attached and accepted
 * — the state a manual assign + accept has always produced — NOT straight to
 * 'Dispatched'. 'Dispatched' means the rider physically has the parcel (see the
 * picked-up route), and the arrived-pharmacy / OTP flow downstream depends on
 * that.
 *
 * @returns {Promise<{ok: true, order: object} | {ok: false, status: number, body: object}>}
 */
export async function acceptDispatch(orderId, rider) {
    const id = String(orderId);
    const riderId = String(rider._id);
    const unavailable = { ok: false, status: 409, body: { success: false, expired: true, message: 'This order is no longer available' } };
    const taken = { ok: false, status: 409, body: { success: false, taken: true, message: 'Already taken' } };

    if (rider.riderStatus !== 'online') {
        return {
            ok: false,
            status: 400,
            body: {
                success: false,
                message: rider.riderStatus === 'on-delivery'
                    ? 'Finish your current delivery before taking another'
                    : 'Clock in before accepting orders',
            },
        };
    }

    const state = dispatches.get(id);
    const cardExpiresAt = state?.notified.get(riderId);
    if (!state || !cardExpiresAt) {
        // Distinguish "someone beat you to it" from "this window is over".
        const current = await Order.findById(orderId).select('orderStatus');
        return current && current.orderStatus === 'available_for_pickup' ? unavailable : taken;
    }
    if (Date.now() > cardExpiresAt + ACCEPT_GRACE_MS) return unavailable;

    const pending = await Order.findById(orderId).select('paymentMethod');
    if (pending?.paymentMethod === 'cod' && (await outstandingCodForRider(rider._id)) >= COD_CAP) {
        return {
            ok: false,
            status: 400,
            body: { success: false, code: 'COD_CAP_REACHED', message: 'You are holding the cash limit. Deposit before taking a cash order.' },
        };
    }

    const now = new Date();
    const claimed = await Order.findOneAndUpdate(
        { _id: orderId, orderStatus: 'available_for_pickup' },
        {
            $set: { orderStatus: 'Ready', riderId: rider._id, riderAssignedAt: now, riderAcceptedAt: now },
            $unset: { riderOfferExpiresAt: 1, dispatchStartedAt: 1 },
        },
        { new: true }
    );
    if (!claimed) return taken;

    cancelDispatch(id); // emits order_taken to everyone who saw the card
    await User.updateOne({ _id: rider._id }, { $set: { riderStatus: 'on-delivery' } });

    try {
        await openOrderConversations(claimed);
    } catch (error) {
        console.error(`Failed to open chat threads for order ${claimed._id}: ${error.message}`);
    }

    emitTo(`pharmacy_${claimed.pharmacistId}`, 'order_accepted', {
        orderId: id,
        riderId: riderId,
        riderName: rider.name,
    });
    emitTo(`pharmacy_${claimed.pharmacistId}`, 'order_update', {
        orderId: id, status: claimed.orderStatus, riderId, riderName: rider.name,
    });
    emitTo(`user_${claimed.customerId}`, 'rider_on_the_way', {
        orderId: id,
        orderIdDisplay: claimed.orderId,
        riderName: rider.name,
    });
    emitTo(`user_${claimed.customerId}`, 'order_update', { orderId: id, status: claimed.orderStatus });

    await notifyBranch(claimed.pharmacistId, {
        type: 'order_assigned',
        title: 'Rider accepted',
        body: `${rider.name} accepted order ${claimed.orderId}.`,
        relatedId: claimed._id,
    });

    return { ok: true, order: claimed };
}

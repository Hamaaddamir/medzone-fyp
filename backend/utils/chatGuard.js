import Conversation from '../models/Conversation.js';
import Order from '../models/Order.js';
import User from '../models/User.js';

/**
 * Who may talk to whom, and whether a given thread still accepts messages.
 *
 * `canConverse` used to live in routes/chat.js, where socket.js could not reach
 * it — which is exactly why it was only ever enforced at thread CREATION. Moving
 * it here lets every write path share one rule. Imports models only, never
 * socket.js, so socket.js can depend on this without a cycle.
 */

// The window during which an order is "live": the rider has it or is about to.
// A delivery reaches a rider at 'Ready' and leaves them at 'Delivered' /
// 'Returned', so these two statuses are the whole of a rider's involvement.
export const LIVE_ORDER_STATUSES = ['Ready', 'Dispatched'];

const idsMatch = (a, b) => !!a && !!b && String(a) === String(b);

/**
 * Whether two accounts are allowed to hold a conversation at all.
 *
 * Membership of an existing thread was always checked, but thread CREATION was
 * not: any authenticated account could open one with any other user id, which let
 * a customer start (and then spam) a thread with another customer, with a cashier
 * at an unrelated pharmacy, or with an admin. These are the only pairs the product
 * actually has, mirroring the directories in GET /chat/team and /chat/ceo-managers.
 *
 * @param {object} a          one participant (a User doc or req.user)
 * @param {object} b          the other participant
 * @param {string} [orderId]  when given, the pair is judged against that one
 *                            delivery instead of by role — see below
 */
export const canConverse = async (a, b, orderId) => {
    if (!a || !b) return false;
    if (idsMatch(a._id || a.id, b._id || b.id)) return false;

    // An order-scoped thread has a much tighter rule than "these two roles may
    // speak": THIS order must link THESE two parties, and it must still be live.
    // That is stronger than searching for any live order between them, and it is
    // what closes the thread automatically when the delivery ends.
    if (orderId) {
        const order = await Order.findById(orderId).select(
            'customerId riderId pharmacistId orderStatus'
        );
        if (!order) return false;
        if (!LIVE_ORDER_STATUSES.includes(order.orderStatus)) return false;
        if (!order.riderId) return false;

        const rider = a.role === 'rider' ? a : b.role === 'rider' ? b : null;
        const other = rider === a ? b : a;
        if (!rider) return false;
        if (!idsMatch(order.riderId, rider._id || rider.id)) return false;

        if (other.role === 'user') return idsMatch(order.customerId, other._id || other.id);
        if (other.role === 'pharmacist') return idsMatch(order.pharmacistId, other._id || other.id);
        return false;
    }

    const pair = (roleA, roleB) =>
        (a.role === roleA && b.role === roleB) || (a.role === roleB && b.role === roleA);

    // A customer may message any approved pharmacy, and vice versa.
    if (pair('user', 'pharmacist')) return true;

    // A branch manager and one of their own cashiers.
    if (pair('pharmacist', 'cashier')) {
        const cashier = a.role === 'cashier' ? a : b;
        const manager = a.role === 'cashier' ? b : a;
        return String(cashier.parentId || '') === String(manager._id);
    }

    // A CEO and one of their own branch managers.
    if (pair('ceo', 'pharmacist')) {
        const manager = a.role === 'pharmacist' ? a : b;
        const ceo = a.role === 'pharmacist' ? b : a;
        return String(manager.parentId || '') === String(ceo._id);
    }

    // A rider and the customer they are currently delivering to, or the manager of
    // the pharmacy that packed it.
    //
    // Deliberately scoped to a LIVE order rather than "any rider may message any
    // customer": a rider who has finished (or never had) a delivery for someone
    // has no reason to be able to open a thread with them, and the customer's
    // identity is exactly the sort of thing a delivery job leaks if unchecked.
    if (pair('rider', 'user') || pair('rider', 'pharmacist')) {
        const rider = a.role === 'rider' ? a : b;
        const other = a.role === 'rider' ? b : a;
        const key = other.role === 'user' ? 'customerId' : 'pharmacistId';
        const liveOrder = await Order.exists({
            riderId: rider._id,
            [key]: other._id,
            orderStatus: { $in: LIVE_ORDER_STATUSES },
        });
        return !!liveOrder;
    }

    // A rider and an admin — the Contact Admin button on the support page. Riders
    // handle cash and get flagged by an automated chain, so they always need a
    // route to a human.
    if (pair('rider', 'admin')) return true;

    return false;
};

/**
 * Whether a message may be written into a conversation right now.
 *
 * This is the fix for a real hole: `canConverse` was called from exactly one
 * place, POST /chat/conversations. Both `socket.on('sendMessage')` and
 * POST /chat/messages/image checked participant membership only, so once a
 * rider↔customer thread existed the rider could keep messaging that customer
 * forever — dropping them from the /rider-contacts directory changed nothing,
 * because sending is a raw emit against a conversationId the client already holds.
 *
 * @returns {Promise<{ok: true, conversation: object} | {ok: false, message: string}>}
 */
export const assertSendable = async (conversationId, senderId, receiverId) => {
    if (!conversationId || !receiverId) {
        return { ok: false, message: 'A conversation and a recipient are required' };
    }
    if (String(senderId) === String(receiverId)) {
        return { ok: false, message: 'You cannot message yourself' };
    }

    let conversation;
    try {
        conversation = await Conversation.findById(conversationId);
    } catch {
        // A malformed id is a missing conversation, not a 500.
        return { ok: false, message: 'Conversation not found' };
    }
    if (!conversation) return { ok: false, message: 'Conversation not found' };

    const participantIds = conversation.participants.map((p) => p.toString());
    if (!participantIds.includes(String(senderId)) || !participantIds.includes(String(receiverId))) {
        return { ok: false, message: 'Not authorized to send to this conversation' };
    }

    if (conversation.closedAt) {
        return {
            ok: false,
            message: conversation.orderId
                ? 'This delivery is complete — the chat is now read-only.'
                : 'This conversation is closed.',
        };
    }

    // Roles decide whether the permission rule needs re-running. Re-checking every
    // pair on every send would also revoke, say, a cashier's old manager thread the
    // moment they were transferred — a behaviour change well beyond this fix. The
    // leak being closed is the rider one, so that is what gets re-checked.
    const people = await User.find({ _id: { $in: [senderId, receiverId] } })
        .select('_id role parentId');
    if (people.length !== 2) {
        return { ok: false, message: 'Not authorized to send to this conversation' };
    }

    const involvesRider = people.some((p) => p.role === 'rider');
    if (conversation.orderId || involvesRider) {
        const allowed = await canConverse(people[0], people[1], conversation.orderId);
        if (!allowed) {
            return {
                ok: false,
                message: 'This delivery is no longer active, so the chat is closed.',
            };
        }
    }

    return { ok: true, conversation };
};

/**
 * Open the two threads a delivery needs, idempotently.
 *
 * Called when a rider accepts an order. Safe to call again: a retry, a duplicate
 * request or two concurrent accepts all converge on the same two rows, because
 * the unique partial index on (orderId, scope) refuses the second insert and we
 * simply read back the winner.
 */
export const openOrderConversations = async (order) => {
    if (!order?.riderId) return {};

    const wanted = [
        { scope: 'order_customer', other: order.customerId },
        { scope: 'order_manager', other: order.pharmacistId },
    ].filter((w) => !!w.other);

    const out = {};
    for (const { scope, other } of wanted) {
        let conversation = await Conversation.findOne({ orderId: order._id, scope });
        if (!conversation) {
            try {
                conversation = await Conversation.create({
                    participants: [order.riderId, other],
                    orderId: order._id,
                    scope,
                });
            } catch (error) {
                // Lost the race — the other writer created it. Any other failure
                // must not turn an accepted delivery into a 500, so it degrades to
                // "no thread" and the panel's own findOrCreate retries on open.
                conversation = error?.code === 11000
                    ? await Conversation.findOne({ orderId: order._id, scope })
                    : null;
            }
        }
        out[scope] = conversation;
    }
    return out;
};

/**
 * Make a delivery's threads read-only. The rows survive — they are the audit
 * record of what was said during the delivery.
 */
export const closeOrderConversations = async (orderId) => {
    if (!orderId) return 0;
    const res = await Conversation.updateMany(
        { orderId, closedAt: null },
        { $set: { closedAt: new Date() } }
    );
    return res.modifiedCount || 0;
};

import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { getIO } from '../socket.js';

/**
 * Persist a notification and push it to the recipient in real time.
 *
 * Every call site treats notifications as best-effort garnish on an action that
 * has already succeeded — a failed insert must never turn a completed order
 * update into a 500 — so this swallows its own errors and reports success as a
 * boolean instead of throwing.
 *
 * Emits to the `user_<id>` room rather than a single socket id so a recipient
 * with several tabs open sees the toast in all of them.
 */
export async function notifyUser({ userId, type, title, body, relatedId = '' }) {
    if (!userId) return false;

    try {
        const notification = await Notification.create({
            userId: String(userId),
            type,
            title,
            body,
            relatedId: relatedId ? String(relatedId) : '',
        });

        try {
            getIO().to(`user_${userId}`).emit('newNotification', notification);
        } catch {
            // Socket layer unavailable (e.g. during tests) — the row is still
            // stored, so the recipient picks it up on their next fetch/poll.
        }

        return true;
    } catch {
        return false;
    }
}

// Convenience for the "tell several people the same thing" cases, e.g. an order
// completing notifies both the branch manager and the customer.
export async function notifyUsers(userIds, payload) {
    const unique = [...new Set(userIds.filter(Boolean).map(String))];
    await Promise.all(unique.map((userId) => notifyUser({ ...payload, userId })));
}

/**
 * Notify a branch's manager and, when the branch belongs to a chain, its CEO.
 *
 * A CEO owns several pharmacies and has no per-order involvement, so they would
 * otherwise never hear about activity in their branches. `parentId` on a
 * pharmacist points at that CEO (it is undefined for an independent pharmacy,
 * in which case only the manager is notified).
 */
export async function notifyBranch(pharmacistId, payload) {
    if (!pharmacistId) return;

    let ceoId = null;
    try {
        const manager = await User.findById(pharmacistId).select('parentId');
        ceoId = manager?.parentId || null;
    } catch {
        // Lookup failed — still notify the manager below.
    }

    await notifyUsers([pharmacistId, ceoId], payload);
}

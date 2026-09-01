import cron from 'node-cron';
import Order from '../models/Order.js';
import RiderShift from '../models/RiderShift.js';
import User from '../models/User.js';
import { notifyUser } from './notify.js';
import { emitTo } from '../socket.js';
import { sendAccountBanned } from './email.js';
import {
    ESCALATION_DEACTIVATE_MIN,
    ESCALATION_FRAUD_FLAG_MIN,
    FRAUD_FLAGS_BEFORE_BAN,
} from './riderPay.js';

/**
 * Three recurring sweeps for the rider system.
 *
 *  1. Reclaim expired order offers. A rider has 30 seconds to accept; if they
 *     never answer, the order has to go back into the pool rather than sit
 *     assigned to someone who closed the app.
 *
 *  2. Escalate overdue COD deposits: warn → deactivate → fraud flag → auto-ban.
 *
 *  3. Lift time-limited suspensions once they expire. The automated rating policy
 *     suspends for a fixed number of days; nothing else in the app can end a
 *     suspension without an admin, so without this pass a "7-day suspension"
 *     would in practice be permanent.
 *
 * All are written as *reconciliations* rather than timers. Every decision is
 * derived from stored timestamps, so a restart loses nothing and a run repeated
 * at the same instant changes nothing the second time. That is what
 * `RiderShift.escalationStage` is for: the sweep passes over the same overdue
 * rows every ten minutes and must not re-warn or re-flag on each pass.
 *
 * Mirrors utils/expiryChecker.js: a module-level re-entry guard, a `.catch()` so
 * a failed run can never kill the process, and per-row try/catch so one bad
 * record cannot abort the whole sweep.
 */

const minutesAfter = (date, minutes) =>
    new Date(new Date(date).getTime() + minutes * 60 * 1000);

/**
 * Return orders whose 30-second offer window elapsed without an answer.
 *
 * @returns {Promise<number>} how many offers were reclaimed
 */
export async function reclaimExpiredOffers(now = new Date()) {
    const expired = await Order.find({
        riderId: { $ne: null },
        riderAcceptedAt: null,
        riderOfferExpiresAt: { $lt: now },
        orderStatus: 'Ready',
    }).select('_id orderId riderId pharmacistId');

    let reclaimed = 0;
    for (const order of expired) {
        try {
            const riderId = order.riderId;

            order.riderId = null;
            order.riderAssignedAt = undefined;
            order.riderOfferExpiresAt = undefined;
            await order.save();

            // Back to idle only if this order was what occupied them. Never force
            // 'online' onto a rider who has since gone offline.
            await User.updateOne(
                { _id: riderId, riderStatus: 'on-delivery' },
                { $set: { riderStatus: 'online' } }
            );

            emitTo(`user_${riderId}`, 'rider_offer_expired', {
                orderId: String(order._id),
                orderIdDisplay: order.orderId,
            });
            await notifyUser({
                userId: riderId,
                type: 'rider_offer_expired',
                title: 'Delivery offer expired',
                body: `You did not respond to order ${order.orderId} in time, so it went back to the pool.`,
                relatedId: order._id,
            });
            emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', {
                orderId: String(order._id),
                status: 'Ready',
            });

            reclaimed += 1;
        } catch (error) {
            console.error(`Failed to reclaim offer on order ${order._id}: ${error.message}`);
        }
    }

    return reclaimed;
}

/**
 * Walk one overdue shift one step further along the escalation chain.
 *
 * Applies at most one stage per call, and only the stage actually due, so the
 * outcome does not depend on how often the sweep runs.
 */
async function escalateShift(shift, now) {
    const deadline = shift.depositDeadline;
    if (!deadline) return false;

    const deactivateAt = minutesAfter(deadline, ESCALATION_DEACTIVATE_MIN);
    const flagAt = minutesAfter(deadline, ESCALATION_FRAUD_FLAG_MIN);

    // Stage 1 — the deadline passed. Warn, nothing more.
    if (shift.escalationStage < 1 && now >= deadline) {
        shift.escalationStage = 1;
        shift.depositStatus = 'late';
        await shift.save();

        await Order.updateMany(
            { riderId: shift.riderId, depositStatus: 'pending', paymentMethod: 'cod' },
            { $set: { depositStatus: 'late' } }
        );

        await notifyUser({
            userId: shift.riderId,
            type: 'rider_deposit_due',
            title: 'COD deposit overdue',
            body: `Rs ${shift.codCollected} from your last shift is past its deposit deadline. Deposit now to keep your account active.`,
            relatedId: shift._id,
        });
        return true;
    }

    // Stage 2 — an hour past. Take them off the road.
    if (shift.escalationStage < 2 && now >= deactivateAt) {
        shift.escalationStage = 2;
        await shift.save();

        await User.updateOne(
            { _id: shift.riderId },
            { $set: { isActive: false, riderStatus: 'offline' } }
        );

        await notifyUser({
            userId: shift.riderId,
            type: 'rider_deposit_overdue',
            title: 'Account deactivated — deposit outstanding',
            body: `Your account is deactivated until Rs ${shift.codCollected} is deposited and confirmed.`,
            relatedId: shift._id,
        });
        return true;
    }

    // Stage 3 — a day past. A fraud matter now, and three of these ban.
    if (shift.escalationStage < 3 && now >= flagAt) {
        shift.escalationStage = 3;
        shift.depositStatus = 'fraud';
        await shift.save();

        await Order.updateMany(
            {
                riderId: shift.riderId,
                depositStatus: { $in: ['pending', 'late'] },
                paymentMethod: 'cod',
            },
            { $set: { depositStatus: 'fraud' } }
        );

        const rider = await User.findById(shift.riderId);
        if (!rider) return true;

        // issuedBy stays unset: it is an ObjectId ref to the admin who acted, and
        // no admin acted here. The UI renders a missing author as "System".
        rider.fraudFlags.push({
            reason: `COD not deposited — Rs ${shift.codCollected} outstanding since ${new Date(deadline).toISOString().slice(0, 10)}`,
            severity: 'high',
            issuedAt: now,
        });

        if (rider.fraudFlags.length >= FRAUD_FLAGS_BEFORE_BAN && !rider.isBanned) {
            rider.isBanned = true;
            rider.bannedAt = now;
            rider.banReason = `Automatically banned after ${rider.fraudFlags.length} fraud flags.`;
            // A ban supersedes a suspension, matching the admin ban route.
            rider.isSuspended = false;
            rider.suspendedAt = undefined;
            rider.suspensionReason = '';
            rider.isActive = false;
            rider.riderStatus = 'offline';
        }
        await rider.save();

        await notifyUser({
            userId: rider._id,
            type: rider.isBanned ? 'rider_status_change' : 'rider_deposit_overdue',
            title: rider.isBanned ? 'Account permanently banned' : 'Fraud flag recorded',
            body: rider.isBanned
                ? rider.banReason
                : `A high-severity fraud flag was recorded for the undeposited Rs ${shift.codCollected}.`,
            relatedId: shift._id,
        });

        if (rider.isBanned) {
            await sendAccountBanned(rider.email, { reason: rider.banReason });
        }
        return true;
    }

    return false;
}

/**
 * End suspensions whose fixed term has run out.
 *
 * Only touches rows that carry a `suspendedUntil` — an admin suspension leaves it
 * unset and stays in force until a human lifts it, which is the existing
 * behaviour and must not change.
 *
 * `isActive` is restored to `isApproved`, not to `true`: lifting a punishment can
 * never smuggle in an approval. Same rule as the admin unsuspend route.
 *
 * @returns {Promise<number>} how many suspensions were lifted
 */
export async function liftExpiredSuspensions(now = new Date()) {
    const due = await User.find({
        role: 'rider',
        isSuspended: true,
        isBanned: false,
        suspendedUntil: { $ne: null, $lte: now },
    }).select('_id name email isApproved');

    let lifted = 0;
    for (const rider of due) {
        try {
            await User.updateOne(
                { _id: rider._id },
                {
                    $set: {
                        isSuspended: false,
                        suspensionReason: '',
                        isActive: !!rider.isApproved,
                    },
                    $unset: { suspendedAt: '', suspendedUntil: '' },
                }
            );

            await notifyUser({
                userId: rider._id,
                type: 'rider_status_change',
                title: 'Your suspension has ended',
                body: 'You can log in and go online again. Keep your rating above 2.5 to avoid another suspension.',
                relatedId: rider._id,
            });

            lifted += 1;
        } catch (error) {
            console.error(`Failed to lift suspension for rider ${rider._id}: ${error.message}`);
        }
    }

    return lifted;
}

/**
 * One full sweep. `now` is injectable so a test can drive the escalation chain
 * through all three stages, and a timed suspension past its end date, without
 * waiting a day.
 */
export async function runDepositCheck(now = new Date()) {
    const stats = { reclaimed: 0, escalated: 0, unsuspended: 0, failed: 0 };

    try {
        stats.reclaimed = await reclaimExpiredOffers(now);
    } catch (error) {
        stats.failed += 1;
        console.error(`Offer reclaim sweep failed: ${error.message}`);
    }

    try {
        stats.unsuspended = await liftExpiredSuspensions(now);
    } catch (error) {
        stats.failed += 1;
        console.error(`Suspension lift sweep failed: ${error.message}`);
    }

    // Only closed shifts that owe money and have not finished escalating.
    const overdue = await RiderShift.find({
        isActive: false,
        depositStatus: { $in: ['pending', 'late', 'fraud'] },
        depositDeadline: { $ne: null, $lte: now },
        escalationStage: { $lt: 3 },
    });

    for (const shift of overdue) {
        try {
            if (await escalateShift(shift, now)) stats.escalated += 1;
        } catch (error) {
            stats.failed += 1;
            console.error(`Deposit escalation failed for shift ${shift._id}: ${error.message}`);
        }
    }

    return stats;
}

let task = null;

export const startDepositChecker = () => {
    if (task) {
        console.log('Deposit checker already scheduled — skipping duplicate start');
        return task;
    }

    // Every ten minutes: prompt enough to reclaim a 30-second offer and to land
    // an hour-granularity escalation on time, without hammering the database.
    // Pinned to Asia/Karachi so this and utils/settlementWeek.js agree on what
    // day it is regardless of where the server runs.
    task = cron.schedule(
        '*/10 * * * *',
        () => {
            runDepositCheck().catch((error) => {
                console.error(`Deposit check run failed: ${error.message}`);
            });
        },
        { timezone: 'Asia/Karachi' }
    );

    console.log('Deposit checker scheduled (every 10 minutes)');
    return task;
};

export default startDepositChecker;

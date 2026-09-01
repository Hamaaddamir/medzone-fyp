import mongoose from 'mongoose';
import RiderReview from '../models/RiderReview.js';
import User from '../models/User.js';
import { notifyUser } from './notify.js';
import { sendAccountWarning, sendAccountSuspended } from './email.js';

/**
 * Rider rating maths and the automated service-quality policy.
 *
 * Kept out of the review route for the same reason riderPay.js exists: the
 * thresholds are commercial policy, and they need to be readable and changeable
 * in one place rather than buried in a handler.
 *
 * IMPORTANT: this file only ever touches `User.warnings`. A rider's cash-handling
 * record lives in `User.fraudFlags`, where three flags trigger an automatic
 * permanent ban (utils/depositChecker.js). Pushing a service complaint there would
 * mean three bad reviews permanently ban a rider, and would make "how often was
 * this rider short on cash?" unanswerable.
 */

// A rating this low is actionable...
export const RATING_WARN_THRESHOLD = 2.5;
// ...but only once there is enough evidence. Without a minimum, a single one-star
// review gives a brand-new rider an average of 1.0 and an instant warning.
export const RATING_WARN_MIN_REVIEWS = 5;
// And at most one automatic warning per rider per month. Without a cooldown every
// subsequent review re-fires the check, so three reviews could suspend a rider
// within minutes of their first bad day.
export const RATING_WARN_COOLDOWN_DAYS = 30;

// Warnings inside the rolling window that escalate to a suspension, and how long
// that suspension lasts.
export const WARNINGS_BEFORE_SUSPEND = 3;
export const SUSPEND_WINDOW_DAYS = 30;
export const SUSPEND_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

// An aggregation pipeline does not cast its arguments the way a query does, so a
// string id in `$match` silently matches nothing.
const oidOf = (id) => new mongoose.Types.ObjectId(String(id));

/** One decimal place, the precision every rating display uses. */
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

/**
 * Recompute a rider's cached rating from their reviews.
 *
 * Deliberately a full aggregate rather than an incremental update. `User.rating`
 * and `User.totalReviews` are a CACHE of RiderReview, so recomputing means an
 * admin deleting a bogus review restores the exact average — which a running
 * total, having already absorbed the deleted row, cannot do.
 */
export async function recomputeRiderRating(riderId) {
    const [agg] = await RiderReview.aggregate([
        { $match: { riderId: oidOf(riderId) } },
        { $group: { _id: null, average: { $avg: '$rating' }, total: { $sum: 1 } } },
    ]);

    const rating = round1(agg?.average || 0);
    const totalReviews = agg?.total || 0;

    await User.updateOne({ _id: riderId, role: 'rider' }, { $set: { rating, totalReviews } });

    return { rating, totalReviews };
}

/**
 * Per-rating distribution and a daily trend, for the profile and admin views.
 *
 * The trend is bucketed server-side so the chart component stays dumb — it
 * receives one point per day that actually has reviews and draws bars.
 */
export async function riderRatingStats(riderId, trendDays = 30) {
    const oid = oidOf(riderId);
    const since = new Date(Date.now() - trendDays * DAY_MS);

    const [buckets, trend] = await Promise.all([
        RiderReview.aggregate([
            { $match: { riderId: oid } },
            { $group: { _id: '$rating', count: { $sum: 1 } } },
        ]),
        RiderReview.aggregate([
            { $match: { riderId: oid, createdAt: { $gte: since } } },
            {
                $group: {
                    _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                    average: { $avg: '$rating' },
                    count: { $sum: 1 },
                },
            },
            { $sort: { _id: 1 } },
        ]),
    ]);

    // Every star level present, so the UI never has to fill gaps itself.
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    let total = 0;
    buckets.forEach((b) => {
        distribution[b._id] = b.count;
        sum += b._id * b.count;
        total += b.count;
    });

    return {
        averageRating: total ? round1(sum / total) : 0,
        totalReviews: total,
        distribution,
        trend: trend.map((t) => ({
            day: t._id,
            average: round1(t.average),
            count: t.count,
        })),
    };
}

/**
 * Warn, and if warranted suspend, a rider whose service rating has fallen.
 *
 * Safe to call after every review: both the minimum-review and the cooldown guard
 * make repeat calls no-ops, so it needs no separate "have I already done this?"
 * bookkeeping at the call site.
 *
 * @returns {Promise<{warned: boolean, suspended: boolean, reason?: string}>}
 */
export async function enforceRatingPolicy(riderId) {
    const rider = await User.findOne({ _id: riderId, role: 'rider' });
    if (!rider) return { warned: false, suspended: false };

    // A banned account needs no further warnings, and stacking a second
    // suspension on a live one would only reset its end date.
    if (rider.isBanned || rider.isSuspended) return { warned: false, suspended: false };

    if ((rider.totalReviews || 0) < RATING_WARN_MIN_REVIEWS) {
        return { warned: false, suspended: false };
    }
    if ((Number(rider.rating) || 0) >= RATING_WARN_THRESHOLD) {
        return { warned: false, suspended: false };
    }

    const now = new Date();
    const cooldownEnds = rider.ratingWarnedAt
        ? new Date(rider.ratingWarnedAt.getTime() + RATING_WARN_COOLDOWN_DAYS * DAY_MS)
        : null;
    if (cooldownEnds && now < cooldownEnds) {
        return { warned: false, suspended: false };
    }

    const reason =
        `Customer rating has fallen to ${(Number(rider.rating) || 0).toFixed(1)} / 5 across `
        + `${rider.totalReviews} rated deliveries.`;
    // Severity tracks how far below the threshold they are, so an admin scanning
    // the warning table can tell a slide from a collapse.
    const severity = (Number(rider.rating) || 0) < 2 ? 'high' : 'medium';

    rider.warnings.push({ reason, severity, issuedAt: now });
    rider.ratingWarnedAt = now;

    // Count within the rolling window, using the array we just pushed to, so the
    // new warning is included without a re-read.
    const windowStart = new Date(now.getTime() - SUSPEND_WINDOW_DAYS * DAY_MS);
    const recent = rider.warnings.filter(
        (w) => w.issuedAt && new Date(w.issuedAt) >= windowStart
    ).length;

    let suspended = false;
    let suspensionReason = '';
    if (recent >= WARNINGS_BEFORE_SUSPEND) {
        suspended = true;
        suspensionReason =
            `${recent} service warnings in ${SUSPEND_WINDOW_DAYS} days. `
            + `Suspended for ${SUSPEND_DAYS} days.`;
        rider.isSuspended = true;
        rider.suspendedAt = now;
        rider.suspendedUntil = new Date(now.getTime() + SUSPEND_DAYS * DAY_MS);
        rider.suspensionReason = suspensionReason;
        // Matches the admin suspend route: clear isActive and force them offline so
        // dispatch cannot pick them up before their session is evicted.
        rider.isActive = false;
        rider.riderStatus = 'offline';
    }

    await rider.save();

    // Email and notification are garnish on a decision already recorded — a dead
    // SMTP server must not roll back the suspension or fail the customer's review.
    try {
        if (suspended) {
            await sendAccountSuspended(rider.email, { reason: suspensionReason });
        } else {
            await sendAccountWarning(rider.email, { reason, severity });
        }
    } catch {
        // Nothing to do — the warning is stored and visible in their account.
    }

    await notifyUser({
        userId: rider._id,
        type: suspended ? 'rider_status_change' : 'account_warning',
        title: suspended
            ? `Your rider account has been suspended for ${SUSPEND_DAYS} days`
            : 'Service quality warning',
        body: suspended ? suspensionReason : reason,
        relatedId: rider._id,
    });

    return { warned: true, suspended, reason };
}

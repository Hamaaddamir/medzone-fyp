import CreditOverrideLog from '../models/CreditOverrideLog.js';

/**
 * Close out credit override requests nobody ever answered.
 *
 * A request lives for 60 seconds. Three things normally end one — the manager
 * approves, the manager denies, or the cashier's socket drops (handled in
 * socket.js). This is the backstop for every other way a request can be
 * abandoned: the server restarted mid-request, the manager's device went away
 * without a clean disconnect, or the process was simply not running when the
 * clock ran out.
 *
 * Why it matters that these don't linger as 'pending': a pending row is the
 * state the approve endpoint accepts. Left alone, a request from last Tuesday
 * would still be approvable today, which turns the 60-second window into no
 * window at all. `expiresAt` is checked on approve as well, so this sweep is
 * belt-and-braces — but it is also what keeps the Override History readable,
 * since a list of permanently "pending" rows tells a manager nothing.
 *
 * Idempotent by construction: it only ever moves rows whose expiry has already
 * passed, so running it late, twice, or on a fresh boot is harmless.
 */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export const runExpiryCleanup = async () => {
    try {
        const result = await CreditOverrideLog.updateMany(
            { status: 'pending', expiresAt: { $lt: new Date() } },
            { $set: { status: 'expired', resolvedAt: new Date() } }
        );
        if (result.modifiedCount > 0) {
            console.log(`[CreditOverride] Auto-expired ${result.modifiedCount} pending requests`);
        }
        return result.modifiedCount;
    } catch (err) {
        console.error('[CreditOverride] Expiry cleanup failed:', err.message);
        return 0;
    }
};

/**
 * Run once at boot to clear anything stranded by the last shutdown, then every
 * five minutes. The interval is unref'd so it can never hold the process open.
 */
export const startCreditOverrideExpiry = () => {
    runExpiryCleanup();
    const timer = setInterval(runExpiryCleanup, SWEEP_INTERVAL_MS);
    timer.unref?.();
    return timer;
};

export default startCreditOverrideExpiry;

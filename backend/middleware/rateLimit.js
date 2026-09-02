const attempts = new Map();

// Expired entries are only ever overwritten when the same key is hit again, so a
// caller rotating source IPs (or hitting a key that embeds an order id) grows
// this Map without bound. Sweep on a timer and cap the size so the process
// cannot be walked out of memory by traffic it already refused.
const MAX_TRACKED_KEYS = 50_000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

const sweep = () => {
    const now = Date.now();
    for (const [key, entry] of attempts) {
        if (now >= entry.resetAt) attempts.delete(key);
    }
    // Still oversized after dropping the expired ones: evict oldest-first. Map
    // preserves insertion order, so this drops the least recently created keys.
    if (attempts.size > MAX_TRACKED_KEYS) {
        const excess = attempts.size - MAX_TRACKED_KEYS;
        let dropped = 0;
        for (const key of attempts.keys()) {
            attempts.delete(key);
            if (++dropped >= excess) break;
        }
    }
};

// unref() so an idle timer never holds the process open.
const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

/**
 * Lightweight per-process protection for password and handover-code endpoints.
 * Use a shared store (for example Redis) if the API is deployed with more than
 * one server instance.
 *
 * `keyBy` overrides the default IP bucketing. Behind a proxy every request
 * carries the proxy's address, so an IP-keyed limit on an authenticated route
 * lets one caller lock out everyone else; those routes pass a function keying on
 * the authenticated principal (and, for OTP, the order) instead.
 */
export const authRateLimit = ({ windowMs = 15 * 60 * 1000, max = 10, keyBy } = {}) => (req, res, next) => {
    const key = typeof keyBy === 'function' ? keyBy(req) : `${req.ip}:${req.path}`;
    const now = Date.now();
    const entry = attempts.get(key);

    if (!entry || now >= entry.resetAt) {
        attempts.set(key, { count: 1, resetAt: now + windowMs });
        return next();
    }

    entry.count += 1;
    if (entry.count > max) {
        res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
        return res.status(429).json({ success: false, message: 'Too many attempts. Please try again later.' });
    }
    next();
};

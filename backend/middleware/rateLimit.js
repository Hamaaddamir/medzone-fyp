const attempts = new Map();

// Lightweight per-process protection for password endpoints. Use a shared store
// (for example Redis) if the API is deployed with more than one server instance.
export const authRateLimit = ({ windowMs = 15 * 60 * 1000, max = 10 } = {}) => (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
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

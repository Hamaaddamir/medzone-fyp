import { verifyToken } from '../utils/jwt.js';
import User from '../models/User.js';

// Protect routes - verify JWT token
export const protect = async (req, res, next) => {
    let token;

    // Prefer the httpOnly cookie, but also accept Bearer tokens for API clients.
    if (req.cookies.token) token = req.cookies.token;
    else if (req.headers.authorization?.startsWith('Bearer ')) {
        token = req.headers.authorization.slice(7);
    }

    // Make sure token exists
    if (!token) {
        return res.status(401).json({
            success: false,
            message: 'Not authorized to access this route',
        });
    }

    try {
        // Verify token
        const decoded = verifyToken(token);

        if (!decoded) {
            return res.status(401).json({
                success: false,
                message: 'Not authorized, token failed',
            });
        }

        // Get user from token
        req.user = await User.findById(decoded.id).select('-password');

        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: 'User not found',
            });
        }

        // Evict an already-logged-in account that an admin has since suspended
        // or banned — without this, an active session would keep working until
        // its cookie expired. Admins are exempt so they can never lock
        // themselves out of the panel. A ban supersedes a suspension.
        if (req.user.role !== 'admin') {
            if (req.user.isBanned) {
                return res.status(403).json({
                    success: false,
                    message: 'Your account has been permanently banned.',
                    error: 'Your account has been permanently banned.',
                    reason: req.user.banReason || '',
                    code: 'ACCOUNT_BANNED',
                });
            }
            if (req.user.isSuspended) {
                return res.status(403).json({
                    success: false,
                    message: 'Your account has been suspended.',
                    error: 'Your account has been suspended.',
                    reason: req.user.suspensionReason || '',
                    code: 'ACCOUNT_SUSPENDED',
                });
            }
        }

        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: 'Not authorized to access this route',
        });
    }
};

// Authorize specific roles
export const authorize = (...roles) => {
    return (req, res, next) => {
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: `User role '${req.user.role}' is not authorized to access this route`,
            });
        }
        next();
    };
};

// Check if pharmacist is approved
export const checkApproval = (req, res, next) => {
    if (req.user.role === 'pharmacist' && !req.user.isApproved) {
        return res.status(403).json({
            success: false,
            message: 'Your pharmacist account is pending approval',
        });
    }
    next();
};

// Cashier-only guard
export const cashierOnly = (req, res, next) => {
    if (req.user.role !== 'cashier') {
        return res.status(403).json({
            success: false,
            error: 'Cashier access only',
        });
    }
    next();
};

// CEO-only guard
export const ceoOnly = (req, res, next) => {
    if (req.user.role !== 'ceo') {
        return res.status(403).json({
            success: false,
            error: 'CEO access only',
        });
    }
    next();
};

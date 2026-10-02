import jwt from 'jsonwebtoken';

// Generate JWT Token
export const generateToken = (userId) => {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRE,
    });
};

// Verify JWT Token
export const verifyToken = (token) => {
    try {
        return jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        return null;
    }
};

// Send token response with cookie
export const sendTokenResponse = (user, statusCode, res) => {
    // Create token
    const token = generateToken(user._id);

    // Deliberately a SESSION cookie: no `expires`/`maxAge`, so the browser drops it
    // when the browser closes. It previously carried a 7-day expiry, which is why
    // closing the browser without logging out left the next visitor signed in as
    // the previous user.
    //
    // Note this bounds the cookie's lifetime, not the token's. The JWT itself is
    // stateless and stays valid for JWT_EXPIRE (7d) if it is ever captured, and a
    // backend restart cannot revoke one — invalidating live sessions would need a
    // `tokenVersion` on User that `protect` compares against the token's claim.
    const options = {
        httpOnly: true, // Prevent XSS attacks
        secure: process.env.NODE_ENV === 'production', // HTTPS only in production
        // Cross-origin deployment (Vercel frontend ↔ Render backend) requires
        // 'none' so the browser sends the cookie across different domains.
        // 'strict' would block cookies entirely on cross-origin requests.
        // 'none' mandates secure: true, which is already set above for production.
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    };

    // Remove password from output
    const userResponse = {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        // Mirrors the GET /auth/me whitelist — the nav gates chat tabs on this
        // immediately after login, without waiting for a refresh round-trip.
        parentId: user.parentId || null,
        businessScale: user.businessScale || null,
        pharmacyName: user.pharmacyName,
        licenseNumber: user.licenseNumber,
        cnic: user.cnic,
        address: user.address,
        phone: user.phone,
        latitude: user.latitude,
        longitude: user.longitude,
        isApproved: user.isApproved,
        documents: user.documents || {},
        rejectionReason: user.rejectionReason || '',
        // Kept in sync with the GET /auth/me whitelist so the dashboard layouts
        // can gate on these immediately after login, without a refresh round-trip.
        // `warnings` belongs here for the same reason: AuthContext.login() seeds
        // its user straight from this payload, so omitting it left the warning
        // banner blank until something happened to re-fetch /auth/me.
        warnings: user.warnings || [],
        isSuspended: user.isSuspended || false,
        suspendedAt: user.suspendedAt,
        suspensionReason: user.suspensionReason || '',
        isBanned: user.isBanned || false,
        bannedAt: user.bannedAt,
        banReason: user.banReason || '',
        resubmitRequired: user.resubmitRequired || false,
        resubmitNotes: user.resubmitNotes || '',
        importNudgeDismissed: user.importNudgeDismissed || false,
        // Rider fields, for the same reason as the block above: the rider layout
        // gates on these immediately after login rather than waiting for a
        // /rider/me round-trip. Undefined for every other role.
        zone: user.zone || '',
        vehicleType: user.vehicleType,
        riderStatus: user.riderStatus,
        rating: user.rating,
        totalDeliveries: user.totalDeliveries,
        totalEarnings: user.totalEarnings,
        isActive: user.isActive,
    };

    res.status(statusCode).cookie('token', token, options).json({
        success: true,
        token,
        user: userResponse,
    });
};

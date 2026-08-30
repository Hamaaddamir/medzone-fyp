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

    const options = {
        expires: new Date(
            Date.now() + process.env.COOKIE_EXPIRE * 24 * 60 * 60 * 1000
        ),
        httpOnly: true, // Prevent XSS attacks
        secure: process.env.NODE_ENV === 'production', // HTTPS only in production
        sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax', // Lax for development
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
    };

    res.status(statusCode).cookie('token', token, options).json({
        success: true,
        user: userResponse,
    });
};

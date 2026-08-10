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
    };

    res.status(statusCode).cookie('token', token, options).json({
        success: true,
        user: userResponse,
    });
};

import express from 'express';
import User from '../models/User.js';
import { sendTokenResponse } from '../utils/jwt.js';
import { protect } from '../middleware/auth.js';

const router = express.Router();

// @route   POST /api/auth/signup
// @desc    Register a new user or pharmacist
// @access  Public
router.post('/signup', async (req, res) => {
    try {
        const { name, email, password, role, pharmacyName, licenseNumber } = req.body;
        console.log('📝 Signup attempt:', { email, role: role || 'user' });

        // Validation
        if (!name || !email || !password) {
            console.log('❌ Signup failed: Missing required fields');
            return res.status(400).json({
                success: false,
                message: 'Please provide name, email, and password',
            });
        }

        // Check if user already exists
        const existingUser = await User.findOne({ email });
        if (existingUser) {
            console.log('❌ Signup failed: User already exists -', email);
            return res.status(400).json({
                success: false,
                message: 'User already exists with this email',
            });
        }

        // Create user data object
        const userData = {
            name,
            email,
            password,
            role: role || 'user',
        };

        // Add pharmacist-specific fields if role is pharmacist
        if (role === 'pharmacist') {
            if (!pharmacyName || !licenseNumber) {
                return res.status(400).json({
                    success: false,
                    message: 'Pharmacists must provide pharmacy name and license number',
                });
            }
            userData.pharmacyName = pharmacyName;
            userData.licenseNumber = licenseNumber;
        }

        // Create user
        const user = await User.create(userData);
        console.log('✅ User created:', { id: user._id, email: user.email, role: user.role, isApproved: user.isApproved });

        // Send token response
        sendTokenResponse(user, 201, res);
    } catch (error) {
        console.error('Signup error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error during signup',
            error: error.message,
        });
    }
});

// @route   POST /api/auth/login
// @desc    Login user
// @access  Public
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        console.log('🔐 Login attempt:', email);

        // Validation
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Please provide email and password',
            });
        }

        // Check for user (include password for comparison)
        const user = await User.findOne({ email }).select('+password');

        if (!user) {
            console.log('❌ Login failed: User not found -', email);
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials',
            });
        }

        // Check if password matches
        const isMatch = await user.comparePassword(password);

        if (!isMatch) {
            console.log('❌ Login failed: Invalid password -', email);
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials',
            });
        }

        console.log('✅ Login successful:', { email: user.email, role: user.role, isApproved: user.isApproved });
        // Send token response
        sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error during login',
            error: error.message,
        });
    }
});

// @route   POST /api/auth/logout
// @desc    Logout user / clear cookie
// @access  Private
router.post('/logout', (req, res) => {
    res.cookie('token', 'none', {
        expires: new Date(Date.now() + 10 * 1000),
        httpOnly: true,
    });

    res.status(200).json({
        success: true,
        message: 'Logged out successfully',
    });
});

// @route   GET /api/auth/me
// @desc    Get current logged in user
// @access  Private
router.get('/me', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);

        res.status(200).json({
            success: true,
            user: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                isApproved: user.isApproved,
            },
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

export default router;

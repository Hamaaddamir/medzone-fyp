import express from 'express';
import User from '../models/User.js';
import { protect, authorize } from '../middleware/auth.js';

const router = express.Router();

// @route   GET /api/admin/pharmacists/pending
// @desc    Get all pending pharmacists
// @access  Private/Admin
router.get('/pharmacists/pending', protect, authorize('admin'), async (req, res) => {
    try {
        const pendingPharmacists = await User.find({
            role: 'pharmacist',
            isApproved: false,
        }).select('-password');

        res.status(200).json({
            success: true,
            count: pendingPharmacists.length,
            data: pendingPharmacists,
        });
    } catch (error) {
        console.error('Error fetching pending pharmacists:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   GET /api/admin/pharmacists
// @desc    Get all pharmacists
// @access  Private/Admin
router.get('/pharmacists', protect, authorize('admin'), async (req, res) => {
    try {
        const pharmacists = await User.find({
            role: 'pharmacist',
        }).select('-password');

        res.status(200).json({
            success: true,
            count: pharmacists.length,
            data: pharmacists,
        });
    } catch (error) {
        console.error('Error fetching pharmacists:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   PUT /api/admin/pharmacists/:id/approve
// @desc    Approve a pharmacist
// @access  Private/Admin
router.put('/pharmacists/:id/approve', protect, authorize('admin'), async (req, res) => {
    try {
        const pharmacist = await User.findById(req.params.id);

        if (!pharmacist) {
            return res.status(404).json({
                success: false,
                message: 'Pharmacist not found',
            });
        }

        if (pharmacist.role !== 'pharmacist') {
            return res.status(400).json({
                success: false,
                message: 'User is not a pharmacist',
            });
        }

        pharmacist.isApproved = true;
        await pharmacist.save();

        res.status(200).json({
            success: true,
            message: 'Pharmacist approved successfully',
            data: {
                _id: pharmacist._id,
                name: pharmacist.name,
                email: pharmacist.email,
                role: pharmacist.role,
                isApproved: pharmacist.isApproved,
            },
        });
    } catch (error) {
        console.error('Error approving pharmacist:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   PUT /api/admin/pharmacists/:id/reject
// @desc    Reject/Delete a pharmacist application
// @access  Private/Admin
router.delete('/pharmacists/:id/reject', protect, authorize('admin'), async (req, res) => {
    try {
        const pharmacist = await User.findById(req.params.id);

        if (!pharmacist) {
            return res.status(404).json({
                success: false,
                message: 'Pharmacist not found',
            });
        }

        await pharmacist.deleteOne();

        res.status(200).json({
            success: true,
            message: 'Pharmacist application rejected',
        });
    } catch (error) {
        console.error('Error rejecting pharmacist:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   GET /api/admin/users
// @desc    Get all users
// @access  Private/Admin
router.get('/users', protect, authorize('admin'), async (req, res) => {
    try {
        const users = await User.find({
            role: 'user',
        }).select('-password');

        res.status(200).json({
            success: true,
            count: users.length,
            data: users,
        });
    } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   GET /api/admin/stats
// @desc    Get dashboard statistics
// @access  Private/Admin
router.get('/stats', protect, authorize('admin'), async (req, res) => {
    try {
        const totalUsers = await User.countDocuments({ role: 'user' });
        const totalPharmacists = await User.countDocuments({ role: 'pharmacist' });
        const pendingPharmacists = await User.countDocuments({
            role: 'pharmacist',
            isApproved: false
        });
        const approvedPharmacists = await User.countDocuments({
            role: 'pharmacist',
            isApproved: true
        });
        const activeSubscriptions = await User.countDocuments({
            role: 'pharmacist',
            subscriptionStatus: 'active'
        });

        // Calculate total revenue from payment history
        const pharmacistsWithPayments = await User.find({
            role: 'pharmacist',
            'paymentHistory.0': { $exists: true }
        });

        let totalRevenue = 0;
        pharmacistsWithPayments.forEach(pharmacist => {
            pharmacist.paymentHistory.forEach(payment => {
                if (payment.status === 'completed') {
                    totalRevenue += payment.amount;
                }
            });
        });

        res.status(200).json({
            success: true,
            data: {
                totalUsers,
                totalPharmacists,
                pendingPharmacists,
                approvedPharmacists,
                activeSubscriptions,
                totalRevenue,
            },
        });
    } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   GET /api/admin/payments
// @desc    Get all payment records
// @access  Private/Admin
router.get('/payments', protect, authorize('admin'), async (req, res) => {
    try {
        const pharmacists = await User.find({
            role: 'pharmacist',
            'paymentHistory.0': { $exists: true }
        }).select('name email pharmacyName subscriptionPlan subscriptionStatus subscriptionStartDate subscriptionEndDate paymentHistory');

        // Flatten payment history for easier display
        const payments = [];
        pharmacists.forEach(pharmacist => {
            pharmacist.paymentHistory.forEach(payment => {
                payments.push({
                    pharmacistId: pharmacist._id,
                    pharmacistName: pharmacist.name,
                    pharmacistEmail: pharmacist.email,
                    pharmacyName: pharmacist.pharmacyName,
                    subscriptionPlan: pharmacist.subscriptionPlan,
                    subscriptionStatus: pharmacist.subscriptionStatus,
                    amount: payment.amount,
                    plan: payment.plan,
                    status: payment.status,
                    paymentDate: payment.paymentDate,
                    transactionId: payment.transactionId,
                });
            });
        });

        // Sort by payment date (most recent first)
        payments.sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate));

        res.status(200).json({
            success: true,
            count: payments.length,
            data: payments,
        });
    } catch (error) {
        console.error('Error fetching payments:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   PUT /api/admin/pharmacists/:id/subscription
// @desc    Update pharmacist subscription
// @access  Private/Admin
router.put('/pharmacists/:id/subscription', protect, authorize('admin'), async (req, res) => {
    try {
        const { subscriptionPlan, subscriptionStatus, amount, transactionId } = req.body;

        const pharmacist = await User.findById(req.params.id);

        if (!pharmacist) {
            return res.status(404).json({
                success: false,
                message: 'Pharmacist not found',
            });
        }

        if (pharmacist.role !== 'pharmacist') {
            return res.status(400).json({
                success: false,
                message: 'User is not a pharmacist',
            });
        }

        // Update subscription details
        if (subscriptionPlan) pharmacist.subscriptionPlan = subscriptionPlan;
        if (subscriptionStatus) pharmacist.subscriptionStatus = subscriptionStatus;

        // Set subscription dates if activating
        if (subscriptionStatus === 'active' && subscriptionPlan !== 'free') {
            pharmacist.subscriptionStartDate = new Date();
            // Set end date to 1 year from now
            const endDate = new Date();
            endDate.setFullYear(endDate.getFullYear() + 1);
            pharmacist.subscriptionEndDate = endDate;

            // Add payment record if amount is provided
            if (amount) {
                pharmacist.paymentHistory.push({
                    amount,
                    plan: subscriptionPlan,
                    status: 'completed',
                    paymentDate: new Date(),
                    transactionId: transactionId || `TXN-${Date.now()}`,
                });
            }
        }

        await pharmacist.save();

        res.status(200).json({
            success: true,
            message: 'Subscription updated successfully',
            data: {
                _id: pharmacist._id,
                name: pharmacist.name,
                subscriptionPlan: pharmacist.subscriptionPlan,
                subscriptionStatus: pharmacist.subscriptionStatus,
                subscriptionStartDate: pharmacist.subscriptionStartDate,
                subscriptionEndDate: pharmacist.subscriptionEndDate,
            },
        });
    } catch (error) {
        console.error('Error updating subscription:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

export default router;

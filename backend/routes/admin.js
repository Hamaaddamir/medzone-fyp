import express from 'express';
import User from '../models/User.js';
import Shift from '../models/Shift.js';
import { notifyUser } from '../utils/notify.js';
import { protect, authorize } from '../middleware/auth.js';
import { uploadDocuments } from '../middleware/upload.js';
import { asString } from '../utils/sanitize.js';
import {
    sendAccountWarning,
    sendAccountSuspended,
    sendAccountUnsuspended,
    sendAccountBanned,
    sendAccountUnbanned,
    sendResubmitRequest,
} from '../utils/email.js';

const router = express.Router();

// Verification document fields, mirroring the signup upload contract in
// routes/auth.js so a resubmission writes exactly the same shape.
const documentUploadFields = [
    { name: 'license', maxCount: 1 },
    { name: 'cnicFront', maxCount: 1 },
    { name: 'cnicBack', maxCount: 1 },
    { name: 'pharmacyPhoto', maxCount: 1 },
    { name: 'degree', maxCount: 1 },
];

// Shared lookup for the /pharmacy-records/:id/* actions below — scopes every
// admin action to pharmacy accounts so a user/cashier/admin can't be targeted.
const findPharmacyRecord = (id) =>
    User.findOne({ _id: id, role: { $in: ['pharmacist', 'ceo'] } });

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
        // Scoped to an UNAPPROVED pharmacist. The lookup used to be a bare
        // findById followed by deleteOne, so this endpoint would happily hard-delete
        // another admin, a customer, or an already-approved pharmacy — orphaning
        // that account's orders, medicines and shifts in the process.
        const pharmacist = await User.findOne({
            _id: req.params.id,
            role: 'pharmacist',
            isApproved: false,
        });

        if (!pharmacist) {
            return res.status(404).json({
                success: false,
                message: 'No pending pharmacist application found for this id',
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
// @desc    Get all payment records (all pharmacists with subscription + payment data)
// @access  Private/Admin
router.get('/payments', protect, authorize('admin'), async (req, res) => {
    try {
        // Return ALL pharmacists (not just those with paymentHistory) so the
        // frontend can consistently compute subscription counts and revenue.
        const pharmacists = await User.find({
            role: 'pharmacist',
        }).select('name email pharmacyName subscriptionPlan subscriptionStatus subscriptionStartDate subscriptionEndDate paymentHistory');

        // Sort by most recent subscription start date first
        pharmacists.sort((a, b) => {
            const aDate = a.subscriptionStartDate ? new Date(a.subscriptionStartDate) : new Date(0);
            const bDate = b.subscriptionStartDate ? new Date(b.subscriptionStartDate) : new Date(0);
            return bDate - aDate;
        });

        res.status(200).json({
            success: true,
            count: pharmacists.length,
            data: pharmacists,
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

// @route   GET /api/admin/pharmacy-records
// @desc    Get full credentials/documents for pharmacies (pharmacists + CEOs).
//          Defaults to approved records; ?status=pending returns signups still
//          awaiting approval (the only place pending CEOs are visible).
// @access  Private/Admin
router.get('/pharmacy-records', protect, authorize('admin'), async (req, res) => {
    try {
        const records = await User.find({
            isApproved: req.query.status === 'pending' ? false : true,
            role: { $in: ['pharmacist', 'ceo'] },
        })
            .select('-password')
            .populate('parentId', 'name email')
            .populate('warnings.issuedBy', 'name email');

        // businessScale was added after the first pharmacies signed up, so those
        // rows have no value and fell through every scale filter — they simply
        // vanished from the Small Scale tab. Fill it in on the way out rather
        // than rewriting history: a CEO account is large-scale by definition,
        // and every other pharmacy predating the field was an independent
        // single-branch signup, i.e. small.
        const data = records.map((record) => {
            if (record.businessScale) return record;
            const inferred = record.role === 'ceo' ? 'large' : 'small';
            return { ...record.toObject(), businessScale: inferred };
        });

        res.status(200).json({
            success: true,
            count: data.length,
            data,
        });
    } catch (error) {
        console.error('Error fetching pharmacy records:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
        });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/deactivate
// @desc    Toggle a pharmacist/CEO account's active status
// @access  Private/Admin
router.put('/pharmacy-records/:id/deactivate', protect, authorize('admin'), async (req, res) => {
    try {
        const user = await User.findOne({ _id: req.params.id, role: { $in: ['pharmacist', 'ceo'] } });
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }
        user.isActive = !user.isActive;
        await user.save();
        res.status(200).json({
            success: true,
            message: `Account ${user.isActive ? 'activated' : 'deactivated'}`,
            data: { _id: user._id, isActive: user.isActive },
        });
    } catch (error) {
        console.error('Error toggling pharmacy record:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/reset-password
// @desc    Admin resets a pharmacist/CEO's password
// @access  Private/Admin
router.put('/pharmacy-records/:id/reset-password', protect, authorize('admin'), async (req, res) => {
    try {
        const { newPassword } = req.body;
        if (!newPassword || newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
        }
        const user = await User.findOne({ _id: req.params.id, role: { $in: ['pharmacist', 'ceo'] } });
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }
        user.password = newPassword;
        await user.save();
        res.status(200).json({ success: true, message: 'Password reset successfully' });
    } catch (error) {
        console.error('Error resetting pharmacy record password:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ─── Enforcement: warning → suspension → permanent ban ─────────────────────
// None of these change isApproved — an unapproved account that is unbanned or
// unsuspended stays unapproved.

// @route   POST /api/admin/pharmacy-records/:id/warning
// @desc    Issue a formal warning against a pharmacy account
// @access  Private/Admin
router.post('/pharmacy-records/:id/warning', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason, severity } = req.body;
        if (!reason || !reason.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to issue a warning' });
        }
        if (severity && !['low', 'medium', 'high'].includes(severity)) {
            return res.status(400).json({ success: false, message: 'Severity must be low, medium, or high' });
        }

        const user = await findPharmacyRecord(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }

        user.warnings.push({
            reason: reason.trim(),
            severity: severity || 'low',
            issuedAt: new Date(),
            issuedBy: req.user.id,
        });
        await user.save();

        await sendAccountWarning(user.email, { reason: reason.trim(), severity: severity || 'low' });

        // Surface the warning in the recipient's notification bell as well as
        // the dashboard banner — email alone was easy to miss, which is how
        // users ended up suspended without ever seeing a warning.
        await notifyUser({
            userId: user._id,
            type: 'account_warning',
            title: `Account warning (${severity || 'low'} severity)`,
            body: reason.trim(),
            relatedId: user._id,
        });

        const updated = await findPharmacyRecord(req.params.id)
            .select('-password')
            .populate('parentId', 'name email')
            .populate('warnings.issuedBy', 'name email');

        res.status(200).json({
            success: true,
            message: `Warning issued to ${user.name}`,
            data: updated,
        });
    } catch (error) {
        console.error('Error issuing warning:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/suspend
// @desc    Suspend a pharmacy account (blocks login until lifted)
// @access  Private/Admin
router.put('/pharmacy-records/:id/suspend', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !reason.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to suspend an account' });
        }

        const user = await findPharmacyRecord(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }
        if (user.isBanned) {
            return res.status(400).json({ success: false, message: 'Account is permanently banned — unban it first' });
        }

        user.isSuspended = true;
        user.suspendedAt = new Date();
        user.suspensionReason = reason.trim();
        await user.save();

        await sendAccountSuspended(user.email, { reason: reason.trim() });

        res.status(200).json({
            success: true,
            message: `${user.name} has been suspended`,
            data: { _id: user._id, isSuspended: true, suspendedAt: user.suspendedAt, suspensionReason: user.suspensionReason },
        });
    } catch (error) {
        console.error('Error suspending pharmacy record:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/unsuspend
// @desc    Lift a suspension (does NOT change approval status)
// @access  Private/Admin
router.put('/pharmacy-records/:id/unsuspend', protect, authorize('admin'), async (req, res) => {
    try {
        const user = await findPharmacyRecord(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }

        user.isSuspended = false;
        user.suspendedAt = undefined;
        user.suspensionReason = '';
        await user.save();

        await sendAccountUnsuspended(user.email);

        res.status(200).json({
            success: true,
            message: `Suspension lifted for ${user.name}`,
            data: { _id: user._id, isSuspended: false, suspendedAt: null, suspensionReason: '' },
        });
    } catch (error) {
        console.error('Error unsuspending pharmacy record:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/ban
// @desc    Permanently ban a pharmacy account. A ban overrides a suspension.
// @access  Private/Admin
router.put('/pharmacy-records/:id/ban', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !reason.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to ban an account' });
        }

        const user = await findPharmacyRecord(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }

        user.isBanned = true;
        user.bannedAt = new Date();
        user.banReason = reason.trim();
        // A ban supersedes a suspension — clear it so the account has one state.
        user.isSuspended = false;
        user.suspendedAt = undefined;
        user.suspensionReason = '';
        await user.save();

        await sendAccountBanned(user.email, { reason: reason.trim() });

        res.status(200).json({
            success: true,
            message: `${user.name} has been permanently banned`,
            data: {
                _id: user._id,
                isBanned: true,
                bannedAt: user.bannedAt,
                banReason: user.banReason,
                isSuspended: false,
                suspendedAt: null,
                suspensionReason: '',
            },
        });
    } catch (error) {
        console.error('Error banning pharmacy record:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/unban
// @desc    Lift a permanent ban (does NOT re-approve the account)
// @access  Private/Admin
router.put('/pharmacy-records/:id/unban', protect, authorize('admin'), async (req, res) => {
    try {
        const user = await findPharmacyRecord(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }

        user.isBanned = false;
        user.bannedAt = undefined;
        user.banReason = '';
        await user.save();

        await sendAccountUnbanned(user.email);

        res.status(200).json({
            success: true,
            message: `Ban lifted for ${user.name}`,
            data: { _id: user._id, isBanned: false, bannedAt: null, banReason: '' },
        });
    } catch (error) {
        console.error('Error unbanning pharmacy record:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ─── Document resubmission ─────────────────────────────────────────────────

// @route   PUT /api/admin/pharmacy-records/:id/request-resubmit
// @desc    Ask a pending pharmacist/CEO to re-upload their documents
// @access  Private/Admin
router.put('/pharmacy-records/:id/request-resubmit', protect, authorize('admin'), async (req, res) => {
    try {
        const { notes } = req.body;

        const user = await findPharmacyRecord(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
        }

        user.resubmitRequired = true;
        user.resubmitNotes = (notes || '').trim();
        user.resubmitRequestedAt = new Date();
        await user.save();

        await sendResubmitRequest(user.email, { notes: user.resubmitNotes });

        res.status(200).json({
            success: true,
            message: `Resubmission requested from ${user.name}`,
            data: {
                _id: user._id,
                resubmitRequired: true,
                resubmitNotes: user.resubmitNotes,
                resubmitRequestedAt: user.resubmitRequestedAt,
            },
        });
    } catch (error) {
        console.error('Error requesting resubmission:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/pharmacy-records/:id/resubmit
// @desc    Re-upload verification documents. Called by the pharmacist/CEO
//          themselves, so this is `protect` only — authorisation is an explicit
//          self-or-admin check below rather than authorize('admin').
// @access  Private (account owner, or admin acting on their behalf)
router.put(
    '/pharmacy-records/:id/resubmit',
    protect,
    uploadDocuments.fields(documentUploadFields),
    async (req, res) => {
        try {
            const isSelf = req.user.id === req.params.id;
            if (!isSelf && req.user.role !== 'admin') {
                return res.status(403).json({ success: false, message: 'Not authorized to resubmit for this account' });
            }

            const user = await findPharmacyRecord(req.params.id);
            if (!user) {
                return res.status(404).json({ success: false, message: 'Pharmacy record not found' });
            }

            const { licenseNumber } = req.body;
            if (licenseNumber && licenseNumber.trim()) {
                user.licenseNumber = licenseNumber.trim();
            }

            // Merge over the existing documents so a field the user chose not to
            // re-upload keeps the file already on record.
            if (req.files) {
                for (const { name } of documentUploadFields) {
                    if (req.files[name]) {
                        user.documents[name] = `/uploads/documents/${req.files[name][0].filename}`;
                    }
                }
                // `documents` is a nested path object — mark it explicitly so the
                // write is persisted regardless of change-tracking subtleties.
                user.markModified('documents');
            }

            user.resubmitRequired = false;
            user.resubmitNotes = '';
            // Resubmitting does not approve the account — it goes back into the
            // normal pending queue for the admin to review.
            user.isApproved = false;
            await user.save();

            res.status(200).json({
                success: true,
                message: 'Documents resubmitted successfully',
                data: {
                    _id: user._id,
                    licenseNumber: user.licenseNumber,
                    documents: user.documents,
                    resubmitRequired: false,
                    isApproved: user.isApproved,
                },
            });
        } catch (error) {
            console.error('Error resubmitting documents:', error);
            res.status(500).json({ success: false, message: 'Server error' });
        }
    }
);

// @route   GET /api/admin/shifts
// @desc    View all cashier shifts across every branch/pharmacy (platform-wide)
// @access  Private/Admin
router.get('/shifts', protect, authorize('admin'), async (req, res) => {
    try {
        // Coerced to strings so a bracketed query param cannot arrive as a Mongo
        // operator object (see utils/sanitize.js).
        const date = asString(req.query.date);
        const cashierId = asString(req.query.cashierId);

        const cashiers = await User.find({ role: 'cashier' }).select('name parentId');
        const managers = await User.find({ role: 'pharmacist' }).select('name branchName pharmacyName');

        let query = {};
        if (cashierId) query.cashierId = cashierId;
        if (date) {
            const startOfDay = new Date(date);
            startOfDay.setHours(0, 0, 0, 0);
            const endOfDay = new Date(date);
            endOfDay.setHours(23, 59, 59, 999);
            query.clockIn = { $gte: startOfDay, $lte: endOfDay };
        }

        const shifts = await Shift.find(query).sort({ clockIn: -1 });

        const data = shifts.map((s) => {
            const cashier = cashiers.find((c) => c._id.toString() === s.cashierId.toString());
            const manager = managers.find((m) => m._id.toString() === cashier?.parentId?.toString());
            return {
                ...s.toObject(),
                cashierName: cashier?.name || 'Unknown',
                branchName: manager?.branchName || manager?.pharmacyName || 'Unknown',
                duration: s.clockOut
                    ? ((new Date(s.clockOut) - new Date(s.clockIn)) / (1000 * 60 * 60)).toFixed(2)
                    : null,
            };
        });

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        console.error('Error fetching shifts:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch shifts', error: error.message });
    }
});

export default router;

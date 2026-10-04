import express from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import ControlledDrugBlockLog from '../models/ControlledDrugBlockLog.js';
import Shift from '../models/Shift.js';
import RiderTransaction from '../models/RiderTransaction.js';
import RiderDeposit from '../models/RiderDeposit.js';
import RiderShift from '../models/RiderShift.js';
import RiderReview from '../models/RiderReview.js';
import PharmacySettlement from '../models/PharmacySettlement.js';
import SettlementRecord from '../models/SettlementRecord.js';
import Order from '../models/Order.js';
import { notifyUser } from '../utils/notify.js';
import { riderRatingStats } from '../utils/riderRating.js';
import { protect, authorize } from '../middleware/auth.js';
import { uploadDocuments, uploadSettlementProof } from '../middleware/upload.js';
import { asString } from '../utils/sanitize.js';
import { applyConfirmedDeposits, UNDEPOSITED_COD_MATCH, COD_CASH_SUM } from '../utils/riderCod.js';
import { revokeSession, notifyAccountChanged } from '../socket.js';
import { riderCut, medzoneCut } from '../utils/riderPay.js';
import { getSettlementWeek } from '../utils/settlementWeek.js';
import { REVENUE_STATUSES } from '../utils/orderFlow.js';
import { LIVE_ORDER_STATUSES } from '../utils/chatGuard.js';
import { resolveOrderEndpoints } from '../utils/geo.js';
import { progressFor } from '../utils/routeStore.js';
import {
    sendAccountWarning,
    sendAccountSuspended,
    sendAccountUnsuspended,
    sendAccountBanned,
    sendAccountUnbanned,
    sendResubmitRequest,
} from '../utils/email.js';

// `getSettlementWeek` takes a Date and derives a week id from it — there is no
// reverse lookup ("give me the range for this id string already in hand"), so
// this parses the id back into a representative date and re-derives the range.
//
// That representative date MUST be the Saturday of the target ISO week, not its
// Thursday. A settlement week's Saturday and its own Thursday-based ISO-week
// anchor (see settlementWeek.js's isoWeekParts) sit in the SAME Monday-Sunday
// ISO week — Saturday is day 6, its week's Thursday is 2 days earlier — but a
// Thursday reached by walking forward from the ISO week's Monday belongs to a
// DIFFERENT settlement cycle than the Saturday five days after that same Monday.
// Using the Thursday here fed getSettlementWeek a date one settlement week off,
// so every early-settlement guard in this file was checking the wrong week's
// end date. Verified: weekInfoFor(id).settlementWeekId === id for every id this
// function is ever called with (round-tripped in the Batch 4 test suite).
function weekInfoFor(weekId) {
    const [yearStr, weekStr] = String(weekId).split('-W');
    const year = Number(yearStr);
    const week = Number(weekStr);
    // ISO week 1 always contains January 4th.
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const jan4Day = jan4.getUTCDay() || 7;
    const isoWeek1Start = new Date(jan4.getTime() - (jan4Day - 1) * 86400000);
    // Monday of the target ISO week, +5 days = that week's Saturday.
    const approxDate = new Date(isoWeek1Start.getTime() + (week - 1) * 7 * 86400000 + 5 * 86400000);
    return getSettlementWeek(approxDate);
}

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

        // Without this an approved pharmacy sat on the pending-approval screen
        // until they reloaded the page themselves.
        notifyAccountChanged(pharmacist._id, { code: 'ACCOUNT_APPROVED' });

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

// @route   GET /api/admin/controlled-blocked
// @desc    Controlled-drug storefront purchase attempts blocked this calendar month
// @access  Private/Admin
router.get('/controlled-blocked', protect, authorize('admin'), async (req, res) => {
    try {
        const now = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const count = await ControlledDrugBlockLog.countDocuments({ attemptedAt: { $gte: monthStart } });
        res.json({ success: true, data: { count, since: monthStart } });
    } catch (error) {
        console.error('Error counting blocked controlled-drug attempts:', error);
        res.status(500).json({ success: false, message: 'Server error' });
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
            .populate('parentId', 'name email pharmacyName')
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

        // End the live session now. The handshake only checks account state at
        // connect and there is no token revocation, so without this the account
        // stayed usable until its next HTTP request happened to land.
        revokeSession(user._id, { reason: reason.trim(), code: 'ACCOUNT_SUSPENDED' });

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

        notifyAccountChanged(user._id, { code: 'ACCOUNT_REINSTATED' });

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

        // End the live session now — see the suspend route above.
        revokeSession(user._id, { reason: reason.trim(), code: 'ACCOUNT_BANNED' });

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

        notifyAccountChanged(user._id, { code: 'ACCOUNT_REINSTATED' });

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
// Authorisation runs BEFORE the upload middleware. With multer first, the 403
// below was returned only after five 5 MB files had already been written to
// uploads/documents/ — so any authenticated account could fill the disk by
// resubmitting against someone else's id and absorbing the refusal. Compare
// routes/branchRequests.js, which has always ordered these correctly.
const authorizeResubmit = (req, res, next) => {
    const isSelf = req.user.id === req.params.id;
    if (!isSelf && req.user.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Not authorized to resubmit for this account' });
    }
    next();
};

router.put(
    '/pharmacy-records/:id/resubmit',
    protect,
    authorizeResubmit,
    uploadDocuments.fields(documentUploadFields),
    async (req, res) => {
        try {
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

        // One card per branch for the admin's grid — same shape everywhere
        // else a "branch card" is built (ceo.js's /branches), so the frontend
        // doesn't need a second data source to render them. "Active shifts
        // today" is always literally today, independent of whatever `date`
        // the table below it is filtered to — a separate, unfiltered query
        // rather than reusing `shifts`, which may be scoped to another day.
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const activeToday = await Shift.find({ isActive: true, clockIn: { $gte: startOfToday } }).select('cashierId branchId');
        const branches = managers.map((manager) => {
            const totalCashiers = cashiers.filter((c) => String(c.parentId) === String(manager._id)).length;
            const activeShiftsToday = activeToday.filter((s) => String(s.branchId) === String(manager._id)).length;
            return {
                managerId: manager._id,
                branchName: manager.branchName || manager.pharmacyName || 'Unknown',
                pharmacyName: manager.pharmacyName || '',
                totalCashiers,
                activeShiftsToday,
            };
        });

        res.json({ success: true, count: data.length, data, branches });
    } catch (error) {
        console.error('Error fetching shifts:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch shifts' });
    }
});

// ─── Rider management ──────────────────────────────────────────────────────
// Riders need their own endpoints rather than reusing the pharmacy-records ones:
// findPharmacyRecord() filters role to pharmacist/ceo, so every action above
// 404s on a rider by design.

/** Scopes every action below to rider accounts. */
const findRider = (id) => User.findOne({ _id: id, role: 'rider' });

/** The full rider record, with fraud-flag authors resolved for the admin UI. */
const riderDetail = (id) =>
    User.findOne({ _id: id, role: 'rider' })
        .select('-password')
        .populate('fraudFlags.issuedBy', 'name email')
        // Service-quality warnings live in `warnings`, cash-handling ones in
        // `fraudFlags`. The Reviews and Actions tabs read both, so both need
        // their authors resolved.
        .populate('warnings.issuedBy', 'name email');

// A rider's status is derived, not stored — the most severe state wins, matching
// how the pharmacy records page resolves its card accent.
const riderStatusFilters = {
    pending: { isApproved: false, isBanned: false, isSuspended: false },
    active: { isApproved: true, isBanned: false, isSuspended: false },
    suspended: { isSuspended: true, isBanned: false },
    banned: { isBanned: true },
    flagged: { 'fraudFlags.0': { $exists: true } },
};

// @route   GET /api/admin/riders
// @desc    List riders, filtered by derived status / zone / free-text search
// @access  Private/Admin
router.get('/riders', protect, authorize('admin'), async (req, res) => {
    try {
        // Coerced to strings so a bracketed query param cannot arrive as a Mongo
        // operator object (see utils/sanitize.js).
        const status = asString(req.query.status) || 'all';
        const zone = asString(req.query.zone);
        const search = asString(req.query.search);

        const query = { role: 'rider' };

        if (status !== 'all') {
            if (!riderStatusFilters[status]) {
                return res.status(400).json({
                    success: false,
                    message: `Unknown status '${status}'. Use all, pending, active, suspended, banned, or flagged.`,
                });
            }
            Object.assign(query, riderStatusFilters[status]);
        }

        if (zone) query.zone = zone;

        if (search && search.trim()) {
            // Escaped so a search for "a+b" is not compiled as a quantifier.
            const safe = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pattern = new RegExp(safe, 'i');
            query.$or = [{ name: pattern }, { phone: pattern }, { zone: pattern }, { email: pattern }];
        }

        const riders = await User.find(query)
            .select('-password')
            .populate('fraudFlags.issuedBy', 'name email')
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, count: riders.length, data: riders });
    } catch (error) {
        console.error('Error fetching riders:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/admin/riders/today-payments:
 *   get:
 *     summary: Daily COD reconciliation across every rider with activity
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: One row per rider with outstanding or deposited cash today }
 */
// @route   GET /api/admin/riders/today-payments  @access Private/Admin
//
// Registered ABOVE the `/riders/:id` route below: both are two-segment GETs
// under /riders, and Express tries routes in registration order — if `/:id` came
// first it would swallow this path with `id` bound to the literal string
// "today-payments".
router.get('/riders/today-payments', protect, authorize('admin'), async (req, res) => {
    try {
        const dayStart = new Date();
        dayStart.setHours(0, 0, 0, 0);

        // Riders with either outstanding COD (from any day — a debt does not stop
        // being today's problem just because it is a few days old) or a deposit
        // made today. A rider who did nothing today and owes nothing is correctly
        // absent, rather than padding the table with empty rows.
        const [owedRows, depositedTodayRows, unconfirmedRows, activeShifts] = await Promise.all([
            Order.aggregate([
                { $match: { ...UNDEPOSITED_COD_MATCH } },
                // Includes deliveryFee — the cap at assign time always did, so
                // summing totalAmount alone here understated every rider's debt.
                { $group: { _id: '$riderId', owed: COD_CASH_SUM } },
            ]),
            RiderDeposit.aggregate([
                {
                    $match: {
                        confirmed_by_admin: true,
                        deposit_date: { $gte: dayStart },
                    },
                },
                { $group: { _id: '$rider_id', deposited: { $sum: '$amount' } } },
            ]),
            RiderDeposit.aggregate([
                { $match: { confirmed_by_admin: false } },
                { $group: { _id: '$rider_id', unconfirmed: { $sum: '$amount' }, count: { $sum: 1 } } },
            ]),
            RiderShift.find({ isActive: false, depositDeadline: { $ne: null } })
                .sort({ shiftEnd: -1 })
                .select('riderId shiftEnd depositDeadline depositStatus'),
        ]);

        const owedMap = new Map(owedRows.map((r) => [String(r._id), r.owed]));
        const depositedMap = new Map(depositedTodayRows.map((r) => [String(r._id), r.deposited]));
        const unconfirmedMap = new Map(unconfirmedRows.map((r) => [String(r._id), r]));
        // Most recent closed shift per rider — that is what "shiftEnd" and
        // "depositDeadline" mean for the day's reconciliation.
        const latestShift = new Map();
        for (const shift of activeShifts) {
            const key = String(shift.riderId);
            if (!latestShift.has(key)) latestShift.set(key, shift);
        }

        const riderIds = new Set([
            ...owedMap.keys(),
            ...depositedMap.keys(),
            ...unconfirmedMap.keys(),
        ]);

        const riders = riderIds.size
            ? await User.find({ _id: { $in: [...riderIds] }, role: 'rider' }).select('name phone zone')
            : [];
        const riderById = new Map(riders.map((r) => [String(r._id), r]));

        const now = new Date();
        const rows = [...riderIds].map((id) => {
            const rider = riderById.get(id);
            const owed = owedMap.get(id) || 0;
            const deposited = depositedMap.get(id) || 0;
            const unconfirmed = unconfirmedMap.get(id);
            const shift = latestShift.get(id);
            const pastDeadline = shift?.depositDeadline && now > new Date(shift.depositDeadline);

            let status = 'confirmed';
            if (owed > 0) {
                status = pastDeadline ? 'overdue' : 'pending';
            }

            return {
                riderId: id,
                name: rider?.name || 'Unknown rider',
                phone: rider?.phone || '',
                zone: rider?.zone || '',
                codOwed: owed,
                deposited,
                unconfirmedAmount: unconfirmed?.unconfirmed || 0,
                unconfirmedCount: unconfirmed?.count || 0,
                status,
                shiftEnd: shift?.shiftEnd || null,
                depositDeadline: shift?.depositDeadline || null,
            };
        }).sort((a, b) => b.codOwed - a.codOwed);

        const totals = rows.reduce(
            (acc, r) => ({
                codOwed: acc.codOwed + r.codOwed,
                deposited: acc.deposited + r.deposited,
            }),
            { codOwed: 0, deposited: 0 }
        );

        res.status(200).json({
            success: true,
            count: rows.length,
            data: rows,
            totals: { ...totals, mismatch: totals.deposited - totals.codOwed },
        });
    } catch (error) {
        console.error('Error fetching today\'s rider payments:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   GET /api/admin/riders/:id
// @desc    Full rider profile: documents, banking, vehicle, work history, flags
// @access  Private/Admin
router.get('/riders/:id', protect, authorize('admin'), async (req, res) => {
    try {
        const rider = await riderDetail(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        // Work history. Riders have no Shift rows — that model requires cashierId
        // and branchId and is cashier-only — so shifts are reported as an empty
        // list rather than faked from delivery timestamps.
        const [transactions, deposits, reviewStats, reviews] = await Promise.all([
            RiderTransaction.find({ rider_id: rider._id }).sort({ created_at: -1 }).limit(100),
            RiderDeposit.find({ rider_id: rider._id }).sort({ deposit_date: -1 }).limit(100),
            riderRatingStats(rider._id),
            RiderReview.find({ riderId: rider._id })
                .populate('customerId', 'name')
                .populate('orderId', 'orderId')
                .sort({ createdAt: -1 })
                .limit(50),
        ]);

        res.status(200).json({
            success: true,
            data: {
                ...rider.toObject(),
                workHistory: {
                    totalDeliveries: rider.totalDeliveries,
                    totalEarnings: rider.totalEarnings,
                    transactions,
                    deposits,
                    shifts: [],
                },
                // Served here rather than making the modal call a second endpoint:
                // the Reviews tab opens from the same click that loads this record.
                reviewStats,
                reviews: reviews.map((r) => ({
                    _id: r._id,
                    rating: r.rating,
                    comment: r.comment,
                    createdAt: r.createdAt,
                    customerName: r.customerId?.name || 'A customer',
                    orderIdDisplay: r.orderId?.orderId || '',
                })),
            },
        });
    } catch (error) {
        console.error('Error fetching rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/approve
// @desc    Approve a rider application — they can log in and be dispatched
// @access  Private/Admin
router.put('/riders/:id/approve', protect, authorize('admin'), async (req, res) => {
    try {
        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }
        if (rider.isBanned) {
            return res.status(400).json({
                success: false,
                message: 'Account is permanently banned — unban it first',
            });
        }

        rider.isApproved = true;
        rider.isActive = true;
        rider.rejectionReason = '';
        // An approval settles any outstanding document request.
        rider.resubmitRequired = false;
        rider.resubmitNotes = '';
        await rider.save();

        // Without this an approved rider sat on the pending-approval screen until
        // they reloaded the page themselves.
        notifyAccountChanged(rider._id, { code: 'ACCOUNT_APPROVED' });

        await notifyUser({
            userId: rider._id,
            type: 'rider_approved',
            title: 'Your rider account is approved',
            body: 'You can now log in and start accepting deliveries.',
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `${rider.name} approved`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error approving rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/reject
// @desc    Reject a rider application, keeping the record and its documents
// @access  Private/Admin
//
// Deliberately a soft reject: the record and uploaded files are retained so the
// decision is auditable and reversible, and so a rejected applicant cannot simply
// re-register to erase the history.
router.put('/riders/:id/reject', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !asString(reason)?.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to reject an application' });
        }

        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        rider.isApproved = false;
        rider.isActive = false;
        rider.rejectionReason = reason.trim();
        rider.resubmitRequired = false;
        rider.resubmitNotes = '';
        await rider.save();

        revokeSession(rider._id, { reason: reason.trim(), code: 'ACCOUNT_REJECTED' });

        await notifyUser({
            userId: rider._id,
            type: 'rider_rejected',
            title: 'Your rider application was not approved',
            body: reason.trim(),
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `${rider.name}'s application rejected`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error rejecting rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/request-resubmit
// @desc    Ask a rider for better documents before deciding
// @access  Private/Admin
router.put('/riders/:id/request-resubmit', protect, authorize('admin'), async (req, res) => {
    try {
        const { notes } = req.body;

        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        // Reuses the same field names as the pharmacy signup flow on purpose, so
        // the admin modal and the applicant-side banner stay one pattern.
        rider.resubmitRequired = true;
        rider.resubmitNotes = (asString(notes) || '').trim();
        rider.resubmitRequestedAt = new Date();
        await rider.save();

        await sendResubmitRequest(rider.email, { notes: rider.resubmitNotes });
        await notifyUser({
            userId: rider._id,
            type: 'rider_resubmit_required',
            title: 'Please re-upload your documents',
            body: rider.resubmitNotes || 'An admin has asked for clearer documents.',
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `Resubmission requested from ${rider.name}`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error requesting rider resubmission:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/suspend
// @desc    Suspend a rider (blocks login and dispatch until lifted)
// @access  Private/Admin
router.put('/riders/:id/suspend', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !asString(reason)?.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to suspend an account' });
        }

        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }
        if (rider.isBanned) {
            return res.status(400).json({
                success: false,
                message: 'Account is permanently banned — unban it first',
            });
        }

        rider.isSuspended = true;
        rider.suspendedAt = new Date();
        rider.suspensionReason = reason.trim();
        // Also clears isActive and forces them offline so a suspended rider cannot
        // be picked up by dispatch.
        rider.isActive = false;
        rider.riderStatus = 'offline';
        await rider.save();

        // "The protect middleware evicts the live session on their next request"
        // was the whole problem: a rider sitting on their home screen makes no
        // request until a poll fires, so their socket kept taking delivery offers
        // in the meantime. Drop it now.
        revokeSession(rider._id, { reason: reason.trim(), code: 'ACCOUNT_SUSPENDED' });

        await sendAccountSuspended(rider.email, { reason: reason.trim() });
        await notifyUser({
            userId: rider._id,
            type: 'rider_status_change',
            title: 'Your rider account has been suspended',
            body: reason.trim(),
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `${rider.name} has been suspended`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error suspending rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/unsuspend
// @desc    Lift a rider suspension (does NOT re-approve the account)
// @access  Private/Admin
router.put('/riders/:id/unsuspend', protect, authorize('admin'), async (req, res) => {
    try {
        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        rider.isSuspended = false;
        rider.suspendedAt = undefined;
        rider.suspensionReason = '';
        // Only an approved rider goes back to active; an unapproved one stays
        // inactive so lifting a suspension can never smuggle in an approval.
        rider.isActive = rider.isApproved;
        await rider.save();

        notifyAccountChanged(rider._id, { code: 'ACCOUNT_REINSTATED' });

        await sendAccountUnsuspended(rider.email);
        await notifyUser({
            userId: rider._id,
            type: 'rider_status_change',
            title: 'Your suspension has been lifted',
            body: 'You can sign in and accept deliveries again.',
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `${rider.name}'s suspension lifted`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error unsuspending rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/ban
// @desc    Permanently ban a rider
// @access  Private/Admin
router.put('/riders/:id/ban', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !asString(reason)?.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to ban an account' });
        }

        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        rider.isBanned = true;
        rider.bannedAt = new Date();
        rider.banReason = reason.trim();
        // A ban supersedes a suspension, so the account has exactly one state.
        rider.isSuspended = false;
        rider.suspendedAt = undefined;
        rider.suspensionReason = '';
        rider.isActive = false;
        rider.riderStatus = 'offline';
        await rider.save();

        // End the live session now — see the suspend route above.
        revokeSession(rider._id, { reason: reason.trim(), code: 'ACCOUNT_BANNED' });

        await sendAccountBanned(rider.email, { reason: reason.trim() });
        await notifyUser({
            userId: rider._id,
            type: 'rider_status_change',
            title: 'Your rider account has been banned',
            body: reason.trim(),
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `${rider.name} has been permanently banned`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error banning rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/unban
// @desc    Lift a permanent ban (does NOT re-approve the account)
// @access  Private/Admin
router.put('/riders/:id/unban', protect, authorize('admin'), async (req, res) => {
    try {
        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        rider.isBanned = false;
        rider.bannedAt = undefined;
        rider.banReason = '';
        rider.isActive = rider.isApproved;
        await rider.save();

        notifyAccountChanged(rider._id, { code: 'ACCOUNT_REINSTATED' });

        await sendAccountUnbanned(rider.email);
        await notifyUser({
            userId: rider._id,
            type: 'rider_status_change',
            title: 'Your ban has been lifted',
            body: 'You can sign in again.',
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `${rider.name}'s ban lifted`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error unbanning rider:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/riders/:id/warning
// @desc    Record a fraud flag against a rider
// @access  Private/Admin
router.put('/riders/:id/warning', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason, severity } = req.body;
        if (!reason || !asString(reason)?.trim()) {
            return res.status(400).json({ success: false, message: 'A reason is required to issue a warning' });
        }
        // 'critical' is accepted here too, though the police-case route below is
        // the usual way to raise one.
        if (severity && !['low', 'medium', 'high', 'critical'].includes(severity)) {
            return res.status(400).json({
                success: false,
                message: 'Severity must be low, medium, high, or critical',
            });
        }

        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        rider.fraudFlags.push({
            reason: reason.trim(),
            severity: severity || 'low',
            issuedAt: new Date(),
            issuedBy: req.user.id,
        });
        await rider.save();

        await sendAccountWarning(rider.email, { reason: reason.trim(), severity: severity || 'low' });
        await notifyUser({
            userId: rider._id,
            type: 'account_warning',
            title: `Account warning (${severity || 'low'} severity)`,
            body: reason.trim(),
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `Warning issued to ${rider.name}`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error issuing rider warning:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});


// @route   PUT /api/admin/riders/:id/police-case
// @desc    Flag a rider for a police report
// @access  Private/Admin
//
// A critical-severity fraud flag, which is a deliberate consequence: it counts
// toward the automatic ban at FRAUD_FLAGS_BEFORE_BAN like any other cash flag. The
// route does not ban on its own — an admin escalating to the police may still want
// the account reachable while the matter runs, so banning stays a separate,
// explicit decision.
//
// `issuedBy` is the acting admin, not the string 'admin': the field is an ObjectId
// ref, so a literal cannot be stored there.
router.put('/riders/:id/police-case', protect, authorize('admin'), async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !asString(reason)?.trim()) {
            return res.status(400).json({
                success: false,
                message: 'A reason is required to open a police case',
            });
        }

        const rider = await findRider(req.params.id);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        rider.fraudFlags.push({
            reason: `Police case initiated — ${reason.trim()}`,
            severity: 'critical',
            issuedAt: new Date(),
            issuedBy: req.user.id,
        });
        await rider.save();

        await sendAccountWarning(rider.email, {
            reason: `A police case has been initiated regarding your account. ${reason.trim()}`,
            severity: 'critical',
        });
        await notifyUser({
            userId: rider._id,
            type: 'account_warning',
            title: 'Police case initiated',
            body: reason.trim(),
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `Police case recorded against ${rider.name}`,
            data: await riderDetail(rider._id),
        });
    } catch (error) {
        console.error('Error recording police case:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});


// ─── Rider deposits ───────────────────────────────────────────────────────

// @route   GET /api/admin/deposits
// @desc    Rider COD deposits, unconfirmed first
// @access  Private/Admin
router.get('/deposits', protect, authorize('admin'), async (req, res) => {
    try {
        const status = asString(req.query.status);
        const query = {};
        if (status === 'pending') query.confirmed_by_admin = false;
        if (status === 'confirmed') query.confirmed_by_admin = true;

        const deposits = await RiderDeposit.find(query)
            .populate('rider_id', 'name email phone zone')
            .sort({ confirmed_by_admin: 1, deposit_date: -1 })
            .limit(200);

        res.status(200).json({ success: true, count: deposits.length, data: deposits });
    } catch (error) {
        console.error('Error fetching rider deposits:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   PUT /api/admin/deposits/:id/confirm
// @desc    Confirm a rider's COD deposit against the receiving account
// @access  Private/Admin
//
// `confirmed_by_admin` is the single mutable field on the append-only
// RiderDeposit model (see models/appendOnly.js) — the amount, method and
// reference the rider declared can never be rewritten, only verified.
router.put('/deposits/:id/confirm', protect, authorize('admin'), async (req, res) => {
    try {
        const deposit = await RiderDeposit.findById(req.params.id);
        if (!deposit) {
            return res.status(404).json({ success: false, message: 'Deposit not found' });
        }
        if (deposit.confirmed_by_admin) {
            return res.status(400).json({ success: false, message: 'Deposit is already confirmed' });
        }

        deposit.confirmed_by_admin = true;
        await deposit.save();

        // Applies exactly what was confirmed against what is actually owed,
        // oldest debt first — see the doc comment on applyConfirmedDeposits for
        // the bug this replaced (confirming ANY deposit used to clear ALL debt).
        const result = await applyConfirmedDeposits(deposit.rider_id);

        await notifyUser({
            userId: deposit.rider_id,
            type: 'rider_status_change',
            title: 'Deposit confirmed',
            body: result.outstandingAfter === 0
                ? `Your Rs ${deposit.amount} deposit has been confirmed. Your account is clear.`
                : `Your Rs ${deposit.amount} deposit has been confirmed. Rs ${result.outstandingAfter} is still outstanding.`,
            relatedId: deposit._id,
        });

        res.status(200).json({
            success: true,
            message: 'Deposit confirmed',
            data: deposit,
            reconciliation: result,
        });
    } catch (error) {
        console.error('Error confirming rider deposit:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ─── Rider payments & weekly settlement ────────────────────────────────────

/**
 * @swagger
 * /api/admin/riders/confirm-deposit/{riderId}:
 *   put:
 *     summary: Confirm every unconfirmed deposit currently on file for a rider
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Confirmed and reconciled }
 */
// @route   PUT /api/admin/riders/confirm-deposit/:riderId  @access Private/Admin
//
// Confirms EVERY unconfirmed deposit for this rider, not just the latest one —
// the brief's "latest row" would silently leave earlier pending deposits
// unconfirmed when a rider has more than one on file.
router.put('/riders/confirm-deposit/:riderId', protect, authorize('admin'), async (req, res) => {
    try {
        const rider = await findRider(req.params.riderId);
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        const pending = await RiderDeposit.find({ rider_id: rider._id, confirmed_by_admin: false });
        if (pending.length === 0) {
            return res.status(400).json({ success: false, message: 'No unconfirmed deposits for this rider' });
        }

        await RiderDeposit.updateMany(
            { _id: { $in: pending.map((d) => d._id) } },
            { $set: { confirmed_by_admin: true } }
        );

        const result = await applyConfirmedDeposits(rider._id);
        const confirmedTotal = pending.reduce((sum, d) => sum + d.amount, 0);

        await notifyUser({
            userId: rider._id,
            type: 'rider_status_change',
            title: 'Deposits confirmed',
            body: result.outstandingAfter === 0
                ? `Rs ${confirmedTotal} across ${pending.length} deposit(s) confirmed. Your account is clear.`
                : `Rs ${confirmedTotal} across ${pending.length} deposit(s) confirmed. Rs ${result.outstandingAfter} is still outstanding.`,
            relatedId: rider._id,
        });

        res.status(200).json({
            success: true,
            message: `Confirmed ${pending.length} deposit(s) totalling Rs ${confirmedTotal}`,
            reconciliation: result,
        });
    } catch (error) {
        console.error('Error confirming rider deposits:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/admin/settlements:
 *   get:
 *     summary: One settlement week's rider payouts and pharmacy sales
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Week range, riders, pharmacies }
 */
// @route   GET /api/admin/settlements?week=2026-W35  @access Private/Admin
router.get('/settlements', protect, authorize('admin'), async (req, res) => {
    try {
        // Only weeks that actually have activity are offered — a dropdown of every
        // ISO week since the app launched would be mostly empty. Unioned with
        // Order's own delivery weeks (not just RiderTransaction's) so a week with
        // pharmacy delivery sales but no rider COD activity still appears.
        const [riderWeeks, pharmacyWeeks] = await Promise.all([
            RiderTransaction.distinct('settlement_week_id'),
            Order.distinct('settlement_week_id', { orderType: 'online', orderStatus: { $in: REVENUE_STATUSES } }),
        ]);
        const availableWeeks = [...new Set([...riderWeeks, ...pharmacyWeeks])].sort().reverse();
        const week = asString(req.query.week) || availableWeeks[0];

        if (!week) {
            return res.status(200).json({
                success: true,
                week: null,
                availableWeeks: [],
                riders: [],
                pharmacies: [],
            });
        }

        const weekInfo = weekInfoFor(week);

        // Settlement proof for every entity this week, fetched once and shared by
        // both the rider and pharmacy sections below.
        const settlementRecords = await SettlementRecord.find({ settlement_week_id: week })
            .populate('settledBy', 'name');
        const proofByEntity = new Map(
            settlementRecords.map((r) => [`${r.entityType}:${r.entityId}`, r])
        );

        // ── Riders: earnings from the ledger, exactly as GET /rider/payments
        // computes one rider's own statement, generalised to every rider.
        const riderRows = await RiderTransaction.aggregate([
            { $match: { settlement_week_id: week } },
            {
                $group: {
                    _id: { rider: '$rider_id', type: '$type' },
                    total: { $sum: '$amount' },
                    count: { $sum: 1 },
                },
            },
        ]);

        const byRider = new Map();
        for (const row of riderRows) {
            const key = String(row._id.rider);
            if (!byRider.has(key)) byRider.set(key, { deliveries: 0, grossFees: 0, settlementPaid: 0 });
            const entry = byRider.get(key);
            if (row._id.type === 'delivery_fee') {
                entry.deliveries += row.count;
                entry.grossFees += row.total;
            }
            if (row._id.type === 'settlement_paid') entry.settlementPaid += row.total;
        }

        const riderIds = [...byRider.keys()];
        const riderUsers = riderIds.length
            ? await User.find({ _id: { $in: riderIds } }).select('name zone')
            : [];
        const riderNameById = new Map(riderUsers.map((r) => [String(r._id), r]));

        const riders = riderIds.map((id) => {
            const entry = byRider.get(id);
            // riderCut/medzoneCut, never a second independent × 0.9 / × 0.10 — the
            // two must always sum back to exactly the gross fee.
            const netPayout = riderCut(entry.grossFees);
            const commission = medzoneCut(entry.grossFees);
            const settled = entry.settlementPaid >= netPayout && netPayout > 0;
            const proof = proofByEntity.get(`rider:${id}`);
            return {
                riderId: id,
                name: riderNameById.get(id)?.name || 'Unknown rider',
                zone: riderNameById.get(id)?.zone || '',
                deliveries: entry.deliveries,
                earnings: entry.grossFees,
                commission,
                netPayout,
                settled,
                status: settled ? 'settled' : 'pending',
                proof: proof ? {
                    transactionRef: proof.transactionRef,
                    screenshotUrl: proof.screenshotUrl,
                    notes: proof.notes,
                    settledByName: proof.settledBy?.name || 'Unknown admin',
                    settledAt: proof.settledAt,
                } : null,
                driftAmount: proof ? Math.max(0, netPayout - proof.amount) : 0,
            };
        }).sort((a, b) => b.earnings - a.earnings);

        // ── Pharmacies: derived from Order directly, not from PharmacySettlement
        // 'sale' rows — see the doc comment on models/PharmacySettlement.js. What
        // was PAID still comes from that ledger's 'settlement_paid' rows.
        // `orderType: 'online'` is the actual "delivery" value (the enum has no
        // literal 'delivery') and is what keeps two things out of this total: a
        // walk-in POS sale (orderStatus is set to 'Delivered' at creation, same
        // pharmacistId shape as a real delivery — see routes/cashier.js — but the
        // pharmacy already collected that cash directly at the counter) and a
        // pickup order (customer collects in person; almost always paid at the
        // counter too, same reasoning).
        const [pharmacyRows, paidRows] = await Promise.all([
            Order.aggregate([
                {
                    $match: {
                        settlement_week_id: week,
                        orderType: 'online',
                        orderStatus: { $in: REVENUE_STATUSES },
                    },
                },
                {
                    $group: {
                        _id: '$pharmacistId',
                        orders: { $sum: 1 },
                        totalSales: { $sum: '$totalAmount' },
                    },
                },
            ]),
            PharmacySettlement.aggregate([
                { $match: { settlement_week_id: week, type: 'settlement_paid' } },
                { $group: { _id: '$pharmacy_id', paid: { $sum: '$amount' } } },
            ]),
        ]);

        const paidByPharmacy = new Map(paidRows.map((r) => [String(r._id), r.paid]));
        const pharmacyIds = pharmacyRows.map((r) => String(r._id));
        const pharmacyUsers = pharmacyIds.length
            ? await User.find({ _id: { $in: pharmacyIds } }).select('pharmacyName name')
            : [];
        const pharmacyNameById = new Map(pharmacyUsers.map((p) => [String(p._id), p]));

        const pharmacies = pharmacyRows.map((row) => {
            const id = String(row._id);
            const paid = paidByPharmacy.get(id) || 0;
            const settled = paid >= row.totalSales && row.totalSales > 0;
            const proof = proofByEntity.get(`pharmacy:${id}`);
            return {
                pharmacyId: id,
                name: pharmacyNameById.get(id)?.pharmacyName || pharmacyNameById.get(id)?.name || 'Unknown pharmacy',
                orders: row.orders,
                totalSales: row.totalSales,
                settled,
                status: settled ? 'settled' : 'pending',
                proof: proof ? {
                    transactionRef: proof.transactionRef,
                    screenshotUrl: proof.screenshotUrl,
                    notes: proof.notes,
                    settledByName: proof.settledBy?.name || 'Unknown admin',
                    settledAt: proof.settledAt,
                } : null,
                // The proof row's own amount is frozen at the moment it was paid; the
                // live total above can grow afterward if a late-tagged order lands in
                // this week (see the week-lock decision in the plan) — surfaced here
                // rather than silently absorbed or silently un-settling the row.
                driftAmount: proof ? Math.max(0, row.totalSales - proof.amount) : 0,
            };
        }).sort((a, b) => b.totalSales - a.totalSales);

        res.status(200).json({
            success: true,
            week,
            weekInfo,
            availableWeeks,
            riders,
            pharmacies,
        });
    } catch (error) {
        console.error('Error fetching settlement data:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * Whether a settlement week is safe to pay out.
 *
 * A `settlement_paid` row is a permanent, unique-in-effect statement that a
 * week is done — settling again is refused (checked at each call site). Settling
 * before the cycle's own end date would therefore permanently lock out whatever
 * the rider or pharmacy earns on the remaining days of that week. `force` exists
 * for a genuine early payout an admin has decided to make anyway.
 */
function refuseIfWeekNotOver(week, force) {
    if (force) return null;
    const { weekEnd } = weekInfoFor(week);
    // weekEnd is a date-only string; treat it as ending at the close of that day.
    const endOfWeek = new Date(`${weekEnd}T23:59:59+05:00`);
    if (new Date() < endOfWeek) {
        return `Settlement week ${week} does not end until ${weekEnd}. Pass force=true to settle early anyway.`;
    }
    return null;
}

/**
 * @swagger
 * /api/admin/settlements/settle-rider/{riderId}:
 *   put:
 *     summary: Pay a rider their net payout for one settlement week
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Settled }
 *       400: { description: Already settled, nothing owed, or the week is not over }
 */
// @route   PUT /api/admin/settlements/settle-rider/:riderId?week=&force=  @access Private/Admin
// Body (multipart/form-data): transactionRef (required), screenshot (required
// file), notes (optional) — proof that the payout was actually sent.
router.put(
    '/settlements/settle-rider/:riderId',
    protect,
    authorize('admin'),
    uploadSettlementProof.single('screenshot'),
    async (req, res) => {
        try {
            const week = asString(req.query.week);
            if (!week) return res.status(400).json({ success: false, message: 'week is required' });

            const transactionRef = asString(req.body.transactionRef)?.trim();
            if (!transactionRef) {
                return res.status(400).json({ success: false, message: 'A transaction reference is required' });
            }
            if (!req.file) {
                return res.status(400).json({ success: false, message: 'A payment screenshot is required' });
            }

            const proof = {
                transactionRef,
                screenshotUrl: `/uploads/settlements/${req.file.filename}`,
                notes: asString(req.body.notes)?.trim() || '',
                settledBy: req.user.id,
            };

            const result = await settleOneRider(req.params.riderId, week, req.query.force === 'true', proof);
            if (!result.ok) return res.status(400).json({ success: false, message: result.message });

            res.status(200).json({ success: true, message: 'Rider settled', data: result });
        } catch (error) {
            console.error('Error settling rider:', error);
            res.status(500).json({ success: false, message: 'Server error' });
        }
    }
);

/**
 * @swagger
 * /api/admin/settlements/settle-pharmacy/{pharmacyId}:
 *   put:
 *     summary: Pay a pharmacy its sales total for one settlement week
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Settled }
 */
// @route   PUT /api/admin/settlements/settle-pharmacy/:pharmacyId?week=&force=  @access Private/Admin
// Body (multipart/form-data): transactionRef (required), screenshot (required
// file), notes (optional) — proof that the payout was actually sent.
router.put(
    '/settlements/settle-pharmacy/:pharmacyId',
    protect,
    authorize('admin'),
    uploadSettlementProof.single('screenshot'),
    async (req, res) => {
        try {
            const week = asString(req.query.week);
            if (!week) return res.status(400).json({ success: false, message: 'week is required' });

            const transactionRef = asString(req.body.transactionRef)?.trim();
            if (!transactionRef) {
                return res.status(400).json({ success: false, message: 'A transaction reference is required' });
            }
            if (!req.file) {
                return res.status(400).json({ success: false, message: 'A payment screenshot is required' });
            }

            const proof = {
                transactionRef,
                screenshotUrl: `/uploads/settlements/${req.file.filename}`,
                notes: asString(req.body.notes)?.trim() || '',
                settledBy: req.user.id,
            };

            const result = await settleOnePharmacy(req.params.pharmacyId, week, req.query.force === 'true', proof);
            if (!result.ok) return res.status(400).json({ success: false, message: result.message });

            res.status(200).json({ success: true, message: 'Pharmacy settled', data: result });
        } catch (error) {
            console.error('Error settling pharmacy:', error);
            res.status(500).json({ success: false, message: 'Server error' });
        }
    }
);

// The single-row logic behind both the one-at-a-time and settle-all routes, so
// there is exactly one place that decides what "settled" means for a rider.
// `proof` is optional — omitted entirely by settle-all, which has no per-entity
// screenshot to attach; when present it also writes the SettlementRecord.
async function settleOneRider(riderId, week, force, proof) {
    const weekBlocked = refuseIfWeekNotOver(week, force);
    if (weekBlocked) return { ok: false, message: weekBlocked };

    const alreadyPaid = await RiderTransaction.exists({
        rider_id: riderId, settlement_week_id: week, type: 'settlement_paid',
    });
    if (alreadyPaid) return { ok: false, message: 'This rider is already settled for this week', riderId, skipped: true };

    const [feeAgg] = await RiderTransaction.aggregate([
        { $match: { rider_id: new mongoose.Types.ObjectId(String(riderId)), settlement_week_id: week, type: 'delivery_fee' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const grossFees = feeAgg?.total || 0;
    const netPayout = riderCut(grossFees);
    if (netPayout <= 0) return { ok: false, message: 'Nothing owed to this rider for this week', riderId, skipped: true };

    // The `alreadyPaid` check above is a read, so two callers can both pass it —
    // settle-one racing settle-all is the realistic case. The unique partial
    // index on RiderTransaction is what actually prevents the second payout;
    // this turns its error into the same "already settled" answer the read gives.
    try {
        await RiderTransaction.create({
            rider_id: riderId,
            type: 'settlement_paid',
            amount: netPayout,
            settlement_week_id: week,
        });
    } catch (error) {
        if (error?.code === 11000) {
            return { ok: false, message: 'This rider is already settled for this week', riderId, skipped: true };
        }
        throw error;
    }

    let record = null;
    if (proof) {
        record = await SettlementRecord.create({
            entityType: 'rider',
            entityId: riderId,
            amount: netPayout,
            settlement_week_id: week,
            transactionRef: proof.transactionRef,
            screenshotUrl: proof.screenshotUrl,
            notes: proof.notes || '',
            settledBy: proof.settledBy,
        });
    }

    await notifyUser({
        userId: riderId,
        type: 'rider_status_change',
        title: 'Weekly settlement paid',
        body: `Rs ${netPayout} for settlement week ${week} has been paid out.`,
        relatedId: riderId,
    });

    return { ok: true, riderId, week, netPayout, record };
}

async function settleOnePharmacy(pharmacyId, week, force, proof) {
    const weekBlocked = refuseIfWeekNotOver(week, force);
    if (weekBlocked) return { ok: false, message: weekBlocked };

    const alreadyPaid = await PharmacySettlement.exists({
        pharmacy_id: pharmacyId, settlement_week_id: week, type: 'settlement_paid',
    });
    if (alreadyPaid) return { ok: false, message: 'This pharmacy is already settled for this week', pharmacyId, skipped: true };

    // orderType: 'online' — see the identical filter (and its reasoning) on
    // GET /settlements above; walk-in and pickup orders never reach here.
    const [salesAgg] = await Order.aggregate([
        {
            $match: {
                pharmacistId: new mongoose.Types.ObjectId(String(pharmacyId)),
                settlement_week_id: week,
                orderType: 'online',
                orderStatus: { $in: REVENUE_STATUSES },
            },
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
    ]);
    const totalSales = salesAgg?.total || 0;
    if (totalSales <= 0) return { ok: false, message: 'Nothing owed to this pharmacy for this week', pharmacyId, skipped: true };

    // See settleOneRider: the read-then-write guard races, the unique partial
    // index is the real constraint.
    try {
        await PharmacySettlement.create({
            pharmacy_id: pharmacyId,
            type: 'settlement_paid',
            amount: totalSales,
            settlement_week_id: week,
        });
    } catch (error) {
        if (error?.code === 11000) {
            return { ok: false, message: 'This pharmacy is already settled for this week', pharmacyId, skipped: true };
        }
        throw error;
    }

    let record = null;
    if (proof) {
        record = await SettlementRecord.create({
            entityType: 'pharmacy',
            entityId: pharmacyId,
            amount: totalSales,
            settlement_week_id: week,
            transactionRef: proof.transactionRef,
            screenshotUrl: proof.screenshotUrl,
            notes: proof.notes || '',
            settledBy: proof.settledBy,
        });
    }

    await notifyUser({
        userId: pharmacyId,
        type: 'general',
        title: 'Weekly settlement paid',
        body: `Rs ${totalSales} for settlement week ${week} has been paid out.`,
        relatedId: pharmacyId,
    });

    return { ok: true, pharmacyId, week, totalSales, record };
}

/**
 * @swagger
 * /api/admin/settlements/settle-all-riders:
 *   put:
 *     summary: Settle every rider with money owed for a week
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Per-rider outcomes }
 */
// @route   PUT /api/admin/settlements/settle-all-riders?week=&force=  @access Private/Admin
router.put('/settlements/settle-all-riders', protect, authorize('admin'), async (req, res) => {
    try {
        const week = asString(req.query.week);
        if (!week) return res.status(400).json({ success: false, message: 'week is required' });
        const force = req.query.force === 'true';

        const riderIds = await RiderTransaction.distinct('rider_id', { settlement_week_id: week, type: 'delivery_fee' });
        const results = [];
        for (const riderId of riderIds) {
            results.push(await settleOneRider(riderId, week, force));
        }

        res.status(200).json({
            success: true,
            message: `Settled ${results.filter((r) => r.ok).length} of ${results.length} riders`,
            data: results,
        });
    } catch (error) {
        console.error('Error settling all riders:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/admin/settlements/settle-all-pharmacies:
 *   put:
 *     summary: Settle every pharmacy with sales owed for a week
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Per-pharmacy outcomes }
 */
// @route   PUT /api/admin/settlements/settle-all-pharmacies?week=&force=  @access Private/Admin
router.put('/settlements/settle-all-pharmacies', protect, authorize('admin'), async (req, res) => {
    try {
        const week = asString(req.query.week);
        if (!week) return res.status(400).json({ success: false, message: 'week is required' });
        const force = req.query.force === 'true';

        const pharmacyIds = await Order.distinct('pharmacistId', {
            settlement_week_id: week,
            orderType: 'online',
            orderStatus: { $in: REVENUE_STATUSES },
        });
        const results = [];
        for (const pharmacyId of pharmacyIds) {
            results.push(await settleOnePharmacy(pharmacyId, week, force));
        }

        res.status(200).json({
            success: true,
            message: `Settled ${results.filter((r) => r.ok).length} of ${results.length} pharmacies`,
            data: results,
        });
    } catch (error) {
        console.error('Error settling all pharmacies:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/admin/settlements/pharmacy/{pharmacyId}/orders:
 *   get:
 *     summary: The individual delivery orders behind one pharmacy's weekly total
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Order list }
 */
// @route   GET /api/admin/settlements/pharmacy/:pharmacyId/orders?week=  @access Private/Admin
router.get('/settlements/pharmacy/:pharmacyId/orders', protect, authorize('admin'), async (req, res) => {
    try {
        const week = asString(req.query.week);
        if (!week) return res.status(400).json({ success: false, message: 'week is required' });

        // Same filter as the aggregate total on GET /settlements and
        // settleOnePharmacy — this drill-down must always add up to that number.
        const orders = await Order.find({
            pharmacistId: req.params.pharmacyId,
            settlement_week_id: week,
            orderType: 'online',
            orderStatus: { $in: REVENUE_STATUSES },
        })
            .select('orderId createdAt customerName totalAmount paymentMethod')
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        console.error('Error fetching pharmacy settlement orders:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/admin/settlements/history:
 *   get:
 *     summary: Past settlement payouts with their proof, newest first
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Settlement history }
 */
// @route   GET /api/admin/settlements/history?week=&entityType=  @access Private/Admin
router.get('/settlements/history', protect, authorize('admin'), async (req, res) => {
    try {
        const query = {};
        const week = asString(req.query.week);
        if (week) query.settlement_week_id = week;
        const entityType = asString(req.query.entityType);
        if (entityType === 'rider' || entityType === 'pharmacy') query.entityType = entityType;

        const records = await SettlementRecord.find(query)
            .populate('entityId', 'name pharmacyName')
            .populate('settledBy', 'name')
            .sort({ settledAt: -1 })
            .limit(200);

        res.status(200).json({
            success: true,
            count: records.length,
            data: records.map((r) => ({
                _id: r._id,
                entityType: r.entityType,
                entityName: r.entityId?.pharmacyName || r.entityId?.name || 'Unknown',
                amount: r.amount,
                settlement_week_id: r.settlement_week_id,
                transactionRef: r.transactionRef,
                screenshotUrl: r.screenshotUrl,
                notes: r.notes,
                settledByName: r.settledBy?.name || 'Unknown admin',
                settledAt: r.settledAt,
            })),
        });
    } catch (error) {
        console.error('Error fetching settlement history:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/admin/fleet:
 *   get:
 *     summary: Active deliveries with resolved endpoints and last known position
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: One entry per live delivery }
 */
// @route   GET /api/admin/fleet  @access Private/Admin
router.get('/fleet', protect, authorize('admin'), async (req, res) => {
    try {
        const orders = await Order.find({ orderStatus: { $in: LIVE_ORDER_STATUSES }, riderId: { $ne: null } })
            .populate('riderId', 'name phone zone rating')
            .populate('pharmacistId', 'pharmacyName name latitude longitude address zone');

        const fleet = await Promise.all(orders.map(async (order) => {
            const { from, to } = await resolveOrderEndpoints(order);
            const progress = progressFor(order._id);
            return {
                orderId: String(order._id),
                orderIdDisplay: order.orderId,
                orderStatus: order.orderStatus,
                rider: order.riderId,
                pharmacy: { name: order.pharmacistId?.pharmacyName || order.pharmacistId?.name, point: from },
                customerPoint: to,
                progress,
            };
        }));

        res.status(200).json({ success: true, count: fleet.length, data: fleet });
    } catch (error) {
        console.error('Error fetching fleet data:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

export default router;

import express from 'express';
import User from '../models/User.js';
import Medicine from '../models/Medicine.js';
import Review from '../models/Review.js';
import { customerExpiryCutoff } from '../utils/expiryChecker.js';

const router = express.Router();

// @route   GET /api/pharmacies
// @desc    Get all approved pharmacies (registered & selling medicines)
// @access  Public
router.get('/', async (req, res) => {
    try {
        const pharmacies = await User.find({
            role: 'pharmacist',
            isApproved: true,
        })
            // No `email`. This endpoint is unauthenticated, so returning every
            // approved pharmacist's login address handed anyone a ready-made
            // account list to spray against POST /api/auth/login. licenseNumber
            // and phone stay: both are deliberately shown in the UI as public
            // trust signals (see pages/medzone/pharmacies.jsx).
            .select('name pharmacyName licenseNumber address phone latitude longitude openingTime closingTime profilePhoto coverPhoto role isApproved createdAt')
            .sort({ createdAt: -1 });

        // Calculate average rating and review count for each pharmacy
        const pharmacyIds = pharmacies.map(p => p._id);
        const ratingStats = await Review.aggregate([
            {
                $match: { pharmacyId: { $in: pharmacyIds } },
            },
            {
                $group: {
                    _id: '$pharmacyId',
                    averageRating: { $avg: '$rating' },
                    reviewCount: { $sum: 1 },
                },
            },
        ]);

        const statsMap = {};
        ratingStats.forEach(stat => {
            statsMap[stat._id.toString()] = {
                averageRating: Math.round(stat.averageRating * 10) / 10,
                reviewCount: stat.reviewCount,
            };
        });

        const data = pharmacies.map(p => {
            const pharmacy = p.toObject();
            const stats = statsMap[p._id.toString()] || { averageRating: 0, reviewCount: 0 };
            pharmacy.averageRating = stats.averageRating;
            pharmacy.reviewCount = stats.reviewCount;
            return pharmacy;
        });

        res.json({
            success: true,
            count: data.length,
            data,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch pharmacies' });
    }
});

// @route   GET /api/pharmacies/:id
// @desc    Get a single pharmacy's public profile. Unlike the list endpoint this
//          also returns branchName, which the pickup checkout card needs to name
//          the specific branch a customer will collect from.
// @access  Public
router.get('/:id', async (req, res) => {
    try {
        const pharmacy = await User.findOne({
            _id: req.params.id,
            role: 'pharmacist',
            isApproved: true,
            // licenseNumber matches the list endpoint — PharmacyDetail renders it
            // and was showing a dash because this projection omitted it.
        }).select('name pharmacyName branchName licenseNumber address phone latitude longitude openingTime closingTime profilePhoto coverPhoto');

        if (!pharmacy) {
            return res.status(404).json({ success: false, message: 'Pharmacy not found' });
        }

        res.json({ success: true, data: pharmacy });
    } catch (error) {
        // A malformed ObjectId throws a CastError — that's a bad id, not a server
        // fault, so answer 404 rather than 500 on this public endpoint.
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Pharmacy not found' });
        }
        res.status(500).json({ success: false, message: 'Failed to fetch pharmacy' });
    }
});

// @route   GET /api/pharmacies/:id/medicines
// @desc    Get all medicines for a specific pharmacy
// @access  Public
router.get('/:id/medicines', async (req, res) => {
    try {
        const pharmacy = await User.findOne({
            _id: req.params.id,
            role: 'pharmacist',
            isApproved: true,
        }).select('name pharmacyName licenseNumber');

        if (!pharmacy) {
            return res.status(404).json({ success: false, message: 'Pharmacy not found' });
        }

        const medicines = await Medicine.find({
            pharmacistId: req.params.id,
            expiryDate: { $gte: customerExpiryCutoff() },
            // The pharmacy detail page is customer-facing too. Bulk-imported
            // medicines remain private until this pharmacist confirms them in
            // their review queue; this must be enforced here, not in React.
            needsReview: { $ne: true },
        }).sort({ createdAt: -1 });

        res.json({
            success: true,
            pharmacy,
            count: medicines.length,
            data: medicines,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch pharmacy medicines' });
    }
});

export default router;

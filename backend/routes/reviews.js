import express from 'express';
import Review from '../models/Review.js';
import User from '../models/User.js';
import { protect, authorize } from '../middleware/auth.js';

const router = express.Router();

// @route   POST /api/reviews
// @desc    Create a review (User only)
// @access  Private
router.post('/', protect, authorize('user'), async (req, res) => {
    try {
        const { pharmacyId, rating, comment } = req.body;

        // Validate rating is 1-5
        if (!rating || rating < 1 || rating > 5) {
            return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5' });
        }

        // Validate comment not empty
        if (!comment || !comment.trim()) {
            return res.status(400).json({ success: false, message: 'Comment is required' });
        }

        // Validate pharmacy exists and is an approved pharmacist
        const pharmacy = await User.findOne({ _id: pharmacyId, role: 'pharmacist', isApproved: true });
        if (!pharmacy) {
            return res.status(404).json({ success: false, message: 'Pharmacy not found' });
        }

        // Prevent duplicate review from the same customer for the same pharmacy
        const existing = await Review.findOne({ pharmacyId, customerId: req.user.id });
        if (existing) {
            return res.status(400).json({ success: false, message: 'You have already reviewed this pharmacy' });
        }

        const review = await Review.create({
            customerId: req.user.id,
            pharmacyId,
            rating,
            comment: comment.trim(),
        });

        res.status(201).json({ success: true, data: review });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to create review', error: error.message });
    }
});

// @route   GET /api/reviews/top-pharmacies
// @desc    Top 10 pharmacies by rating this month (last 30 days)
// @access  Public
router.get('/top-pharmacies', async (req, res) => {
    try {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        const topPharmacies = await Review.aggregate([
            {
                $match: {
                    createdAt: { $gte: thirtyDaysAgo },
                },
            },
            {
                $group: {
                    _id: '$pharmacyId',
                    averageRating: { $avg: '$rating' },
                    reviewCount: { $sum: 1 },
                },
            },
            {
                $sort: { averageRating: -1, reviewCount: -1 },
            },
            {
                $limit: 10,
            },
            {
                $lookup: {
                    from: 'users',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'pharmacy',
                },
            },
            {
                $unwind: '$pharmacy',
            },
            {
                $project: {
                    _id: 0,
                    pharmacyId: '$_id',
                    pharmacyName: '$pharmacy.pharmacyName',
                    address: '$pharmacy.address',
                    averageRating: { $round: ['$averageRating', 1] },
                    reviewCount: 1,
                },
            },
        ]);

        res.json({ success: true, data: topPharmacies });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch top pharmacies', error: error.message });
    }
});

// @route   GET /api/reviews/my
// @desc    Get reviews for logged-in pharmacist
// @access  Private (pharmacist)
router.get('/my', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const reviews = await Review.find({ pharmacyId: req.user.id })
            .populate('customerId', 'name')
            .sort({ createdAt: -1 });

        const totalRating = reviews.reduce((sum, r) => sum + r.rating, 0);
        const averageRating = reviews.length > 0 ? totalRating / reviews.length : 0;

        res.json({
            success: true,
            count: reviews.length,
            averageRating: Math.round(averageRating * 10) / 10,
            data: reviews,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch reviews', error: error.message });
    }
});

// @route   GET /api/reviews/pharmacy/:pharmacyId
// @desc    Get reviews for a pharmacy
// @access  Public
router.get('/pharmacy/:pharmacyId', async (req, res) => {
    try {
        const reviews = await Review.find({ pharmacyId: req.params.pharmacyId })
            .populate('customerId', 'name')
            .sort({ createdAt: -1 });

        res.json({ success: true, count: reviews.length, data: reviews });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch reviews', error: error.message });
    }
});

// @route   GET /api/reviews
// @desc    Get all reviews (Admin only)
// @access  Private (admin)
router.get('/', protect, authorize('admin'), async (req, res) => {
    try {
        const reviews = await Review.find()
            .populate('customerId', 'name')
            .populate('pharmacyId', 'pharmacyName')
            .sort({ createdAt: -1 });

        res.json({ success: true, count: reviews.length, data: reviews });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch reviews', error: error.message });
    }
});

// @route   DELETE /api/reviews/:id
// @desc    Delete a review (Admin only)
// @access  Private (admin)
router.delete('/:id', protect, authorize('admin'), async (req, res) => {
    try {
        const review = await Review.findById(req.params.id);
        if (!review) {
            return res.status(404).json({ success: false, message: 'Review not found' });
        }

        await review.deleteOne();
        res.json({ success: true, message: 'Review deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to delete review', error: error.message });
    }
});

export default router;
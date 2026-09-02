import express from 'express';
import Review from '../models/Review.js';
import RiderReview from '../models/RiderReview.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { protect, authorize } from '../middleware/auth.js';
import { asString } from '../utils/sanitize.js';
import { REVENUE_STATUSES } from '../utils/orderFlow.js';
import { notifyUser } from '../utils/notify.js';
import {
    recomputeRiderRating,
    riderRatingStats,
    enforceRatingPolicy,
} from '../utils/riderRating.js';

const router = express.Router();

// @route   POST /api/reviews
// @desc    Create a review (User only)
// @access  Private
router.post('/', protect, authorize('user'), async (req, res) => {
    try {
        const { pharmacyId, rating, comment } = req.body;

        // Whole numbers only, matching the rider route below. The schema's
        // min/max let a 4.7 through because nothing checked for an integer.
        const numericRating = Number(rating);
        if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
            return res.status(400).json({ success: false, message: 'Rating must be a whole number between 1 and 5' });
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

        // The reviewer must actually have bought from this pharmacy — the same
        // verification the rider route below has always done, and which this one
        // was missing. Without it any account could rate any pharmacy: signup is
        // self-service and GET /api/pharmacies hands out the full target list, so
        // ratings were manipulable at scale by anyone willing to register.
        const purchased = await Order.exists({
            pharmacistId: pharmacyId,
            customerId: req.user.id,
            orderStatus: { $in: REVENUE_STATUSES },
        });
        if (!purchased) {
            return res.status(403).json({
                success: false,
                message: 'You can review a pharmacy once you have received an order from them',
            });
        }

        // Prevent duplicate review from the same customer for the same pharmacy
        const existing = await Review.findOne({ pharmacyId, customerId: req.user.id });
        if (existing) {
            return res.status(400).json({ success: false, message: 'You have already reviewed this pharmacy' });
        }

        const review = await Review.create({
            customerId: req.user.id,
            pharmacyId,
            rating: numericRating,
            comment: comment.trim(),
        });

        res.status(201).json({ success: true, data: review });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to create review' });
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
        res.status(500).json({ success: false, message: 'Failed to fetch top pharmacies' });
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
        res.status(500).json({ success: false, message: 'Failed to fetch reviews' });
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
        res.status(500).json({ success: false, message: 'Failed to fetch reviews' });
    }
});

// ─── Rider reviews ──────────────────────────────────────────────────────────
// A separate model and separate routes from the pharmacy reviews above. A pharmacy
// is reviewed once per customer for life; a rider is reviewed once per DELIVERY.
//
// Registered ahead of the generic `/:id` routes below. Express would not confuse
// `/rider/<id>` with `/:id` anyway — that pattern matches a single path segment —
// but keeping the specific routes first means a future `/:id` GET cannot shadow
// them by accident.

/**
 * Whether the requester may read a given rider's reviews.
 *
 * Deliberately not public, unlike the pharmacy list: these rows carry customer
 * names against named deliveries, so publishing them would leak who ordered what
 * and when. Only the rider being reviewed and an admin need them.
 */
const mayReadRiderReviews = (req, riderId) =>
    req.user.role === 'admin'
    || (req.user.role === 'rider' && String(req.user.id) === String(riderId));

// @route   POST /api/reviews/rider
// @desc    Rate the rider who delivered one of your orders
// @access  Private (user)
router.post('/rider', protect, authorize('user'), async (req, res) => {
    try {
        const { orderId, rating, comment } = req.body;

        const numericRating = Number(rating);
        if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
            return res.status(400).json({ success: false, message: 'Rating must be a whole number between 1 and 5' });
        }

        const text = asString(comment)?.trim() || '';
        if (text.length > 500) {
            return res.status(400).json({ success: false, message: 'Comment cannot be more than 500 characters' });
        }

        if (!orderId || !asString(orderId)) {
            return res.status(400).json({ success: false, message: 'orderId is required' });
        }

        // The whole verification the pharmacy route lacks: this order must be the
        // requester's, must actually have been delivered, and must have had a
        // rider. Without it a customer could rate any rider any number of times.
        const order = await Order.findOne({
            _id: asString(orderId),
            customerId: req.user.id,
        }).select('_id riderId orderStatus');

        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (!order.riderId) {
            return res.status(400).json({ success: false, message: 'This order was not delivered by a rider' });
        }
        if (order.orderStatus !== 'Delivered') {
            return res.status(400).json({
                success: false,
                message: 'You can rate your rider once the order has been delivered',
            });
        }

        // Pre-checked so the customer gets a readable message; the unique index on
        // orderId is what actually guarantees it under a double-submit.
        const existing = await RiderReview.findOne({ orderId: order._id });
        if (existing) {
            return res.status(400).json({ success: false, message: 'You have already rated this delivery' });
        }

        let review;
        try {
            review = await RiderReview.create({
                riderId: order.riderId,
                orderId: order._id,
                customerId: req.user.id,
                rating: numericRating,
                comment: text,
            });
        } catch (error) {
            if (error?.code === 11000) {
                return res.status(400).json({ success: false, message: 'You have already rated this delivery' });
            }
            throw error;
        }

        // Recompute the cache, then let the automated policy look at the new
        // average. enforceRatingPolicy is guarded internally, so calling it on
        // every review is safe — it does nothing until there is enough evidence.
        const { rating: newRating, totalReviews } = await recomputeRiderRating(order.riderId);
        await enforceRatingPolicy(order.riderId);

        await notifyUser({
            userId: order.riderId,
            type: 'rider_review_received',
            title: `New ${numericRating}-star rating`,
            body: text
                ? `"${text.slice(0, 80)}"`
                : 'A customer rated your delivery.',
            relatedId: order._id,
        });

        res.status(201).json({
            success: true,
            message: 'Thank you for your feedback!',
            data: { _id: review._id, rating: review.rating, comment: review.comment },
            riderRating: newRating,
            riderTotalReviews: totalReviews,
        });
    } catch (error) {
        console.error('Error creating rider review:', error);
        res.status(500).json({ success: false, message: 'Failed to submit your review' });
    }
});

// @route   GET /api/reviews/rider/:riderId/stats
// @desc    Average, total, star distribution and a 30-day trend
// @access  Private (the rider themselves, or an admin)
//
// Registered before /rider/:riderId so the literal 'stats' segment is not eaten
// as a rider id.
router.get('/rider/:riderId/stats', protect, async (req, res) => {
    try {
        if (!mayReadRiderReviews(req, req.params.riderId)) {
            return res.status(403).json({ success: false, message: 'Not authorized to view these reviews' });
        }
        const days = Math.min(90, Math.max(1, Number(req.query.trendDays) || 30));
        res.json({ success: true, ...(await riderRatingStats(req.params.riderId, days)) });
    } catch (error) {
        console.error('Error fetching rider review stats:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch rating stats' });
    }
});

// @route   GET /api/reviews/rider/:riderId
// @desc    All reviews for a rider, newest first
// @access  Private (the rider themselves, or an admin)
router.get('/rider/:riderId', protect, async (req, res) => {
    try {
        if (!mayReadRiderReviews(req, req.params.riderId)) {
            return res.status(403).json({ success: false, message: 'Not authorized to view these reviews' });
        }

        const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
        const reviews = await RiderReview.find({ riderId: req.params.riderId })
            .populate('customerId', 'name')
            .populate('orderId', 'orderId')
            .sort({ createdAt: -1 })
            .limit(limit);

        res.json({
            success: true,
            count: reviews.length,
            data: reviews.map((r) => ({
                _id: r._id,
                rating: r.rating,
                comment: r.comment,
                createdAt: r.createdAt,
                customerName: r.customerId?.name || 'A customer',
                orderIdDisplay: r.orderId?.orderId || '',
            })),
        });
    } catch (error) {
        console.error('Error fetching rider reviews:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch reviews' });
    }
});

// @route   DELETE /api/reviews/rider/:id
// @desc    Remove a rider review and recompute their rating
// @access  Private (admin)
//
// The release valve for the automated enforcement chain: a single malicious
// one-star review can pull a rider under the warning threshold, and recomputing
// from the remaining rows restores the exact average — which is the reason
// User.rating is a derived cache rather than a running total.
router.delete('/rider/:id', protect, authorize('admin'), async (req, res) => {
    try {
        const review = await RiderReview.findById(req.params.id);
        if (!review) {
            return res.status(404).json({ success: false, message: 'Review not found' });
        }

        const { riderId } = review;
        await review.deleteOne();
        const stats = await recomputeRiderRating(riderId);

        res.json({ success: true, message: 'Review deleted', data: stats });
    } catch (error) {
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Review not found' });
        }
        console.error('Error deleting rider review:', error);
        res.status(500).json({ success: false, message: 'Failed to delete review' });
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
        res.status(500).json({ success: false, message: 'Failed to fetch reviews' });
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
        res.status(500).json({ success: false, message: 'Failed to delete review' });
    }
});

export default router;
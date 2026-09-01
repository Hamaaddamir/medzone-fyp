import mongoose from 'mongoose';

/**
 * A customer's rating of one completed delivery.
 *
 * Separate from models/Review.js rather than an extension of it: that model
 * requires `pharmacyId` and requires a non-empty `comment`, and is unique per
 * (pharmacy, customer) — one lifetime review per shop. A delivery is rated per
 * TRIP, stars alone are enough, and there is no pharmacy involved.
 */
const riderReviewSchema = new mongoose.Schema(
    {
        riderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'Please provide a rider'],
        },
        orderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Order',
            required: [true, 'Please provide an order'],
        },
        customerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'Please provide a customer'],
        },
        rating: {
            type: Number,
            required: [true, 'Please provide a rating'],
            min: [1, 'Rating must be at least 1'],
            max: [5, 'Rating cannot be more than 5'],
        },
        // Optional, unlike the pharmacy model's. The delivery popup offers stars
        // with the comment box as an extra, so requiring text here would reject
        // the most common submission.
        comment: {
            type: String,
            default: '',
            trim: true,
            maxlength: [500, 'Comment cannot be more than 500 characters'],
        },
    },
    {
        timestamps: true,
    }
);

// The rider's profile and the admin modal both read "this rider's reviews,
// newest first".
riderReviewSchema.index({ riderId: 1, createdAt: -1 });

// "Once per order" in the only form that actually holds. The route also
// pre-checks so the customer gets a readable message instead of an E11000, but
// this is what makes a double-submit or a race impossible.
riderReviewSchema.index({ orderId: 1 }, { unique: true });

const RiderReview = mongoose.model('RiderReview', riderReviewSchema);

export default RiderReview;

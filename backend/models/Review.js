import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema(
    {
        customerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'Please provide a customer'],
        },
        pharmacyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'Please provide a pharmacy'],
        },
        rating: {
            type: Number,
            required: [true, 'Please provide a rating'],
            min: [1, 'Rating must be at least 1'],
            max: [5, 'Rating cannot be more than 5'],
        },
        comment: {
            type: String,
            required: [true, 'Please provide a comment'],
            trim: true,
            maxlength: [500, 'Comment cannot be more than 500 characters'],
        },
        createdAt: {
            type: Date,
            default: Date.now,
        },
    },
    {
        timestamps: true,
    }
);

// Prevent duplicate reviews from the same customer for the same pharmacy
reviewSchema.index({ pharmacyId: 1, customerId: 1 }, { unique: true });

const Review = mongoose.model('Review', reviewSchema);

export default Review;
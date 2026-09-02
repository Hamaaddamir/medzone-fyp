import mongoose from 'mongoose';

const paymentOrderSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        pharmacyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        items: [
            {
                name: {
                    type: String,
                    required: true,
                },
                quantity: {
                    type: Number,
                    required: true,
                    min: 1,
                },
                price: {
                    type: Number,
                    required: true,
                    min: 0,
                },
            },
        ],
        totalAmount: {
            type: Number,
            required: true,
            min: 0,
        },
        paymentStatus: {
            type: String,
            enum: ['pending', 'paid', 'failed', 'refunded'],
            default: 'pending',
        },
        stripeSessionId: {
            type: String,
            default: '',
        },
    },
    {
        timestamps: true,
    }
);

// Index for fast lookup by user and payment status
paymentOrderSchema.index({ userId: 1 });
paymentOrderSchema.index({ paymentStatus: 1 });

// Resolved by session id on every Stripe webhook.
paymentOrderSchema.index({ stripeSessionId: 1 });

const PaymentOrder = mongoose.model('PaymentOrder', paymentOrderSchema);

export default PaymentOrder;
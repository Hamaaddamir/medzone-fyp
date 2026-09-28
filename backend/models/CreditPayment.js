import mongoose from 'mongoose';

/**
 * Money received against a customer's outstanding credit balance.
 *
 * Append-only: nothing in the app edits or deletes a payment. A khata whose
 * past entries can be changed is worth nothing in an argument with a customer,
 * which is the main thing a khata is for.
 */
const creditPaymentSchema = new mongoose.Schema({
    customerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Customer',
        required: true,
    },
    amount: {
        type: Number,
        required: [true, 'Payment amount is required'],
        min: [0.01, 'Payment amount must be greater than zero'],
    },
    paymentMethod: {
        type: String,
        enum: ['cash', 'bank_transfer', 'jazzcash', 'easypaisa'],
        required: true,
    },
    // Their transaction id for a digital payment. Optional because cash has no
    // reference, which is most of them.
    referenceNumber: { type: String, default: '', trim: true, maxlength: 100 },

    collectedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    notes: { type: String, default: '', trim: true, maxlength: 500 },

    // True when the payment was larger than what was owed. The balance is
    // capped at 0 rather than going negative, so WITHOUT this flag the extra
    // money would simply vanish from the record — the ledger would show a
    // Rs 5,000 payment against a Rs 1,000 debt and no trace of the Rs 4,000
    // difference. Flagged here so the ledger can say so out loud.
    isOverpayment: { type: Boolean, default: false },

    // Scoped for the same reason every other model is: one pharmacy must never
    // read another's ledger.
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
}, { timestamps: true });

// The ledger view: this customer's payments, chronological.
creditPaymentSchema.index({ customerId: 1, createdAt: 1 });
creditPaymentSchema.index({ pharmacistId: 1, createdAt: -1 });

const CreditPayment = mongoose.model('CreditPayment', creditPaymentSchema);

export default CreditPayment;

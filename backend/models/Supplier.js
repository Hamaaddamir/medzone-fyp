import mongoose from 'mongoose';

/**
 * A distributor the pharmacy buys stock from (Getz, Abbott, a local wholesaler).
 *
 * Scoped per pharmacy via `pharmacistId`, exactly like Medicine — two branches
 * of the same chain each keep their own supplier list and their own running
 * balance, because credit terms are negotiated per branch.
 */
const supplierSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, 'Supplier name is required'],
        trim: true,
    },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    address: { type: String, default: '', trim: true },

    // What they let us owe before they stop shipping. 0 means "no limit agreed"
    // rather than "no credit" — nothing in this batch enforces it, it is
    // recorded so the purchases screen can show how much room is left.
    creditLimit: { type: Number, default: 0, min: 0 },

    // POSITIVE means WE OWE THEM. Incremented on every goods receipt by the
    // landed value actually received (see routes/purchases.js /receive), so it
    // only ever moves when stock genuinely arrives — never when a PO is merely
    // raised, since an unreceived order is not a liability.
    currentBalance: { type: Number, default: 0 },

    // Net days on their invoice.
    paymentTerms: { type: Number, default: 30, min: 0 },

    // Soft delete. A supplier with purchase history must never be removed —
    // doing so would orphan the cost trail on every MedicineBatch bought from
    // them — so they are deactivated and hidden from the "create PO" dropdown.
    isActive: { type: Boolean, default: true },

    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
}, { timestamps: true });

// Every read is "this pharmacy's suppliers", usually active ones first.
supplierSchema.index({ pharmacistId: 1, isActive: 1 });

const Supplier = mongoose.model('Supplier', supplierSchema);

export default Supplier;

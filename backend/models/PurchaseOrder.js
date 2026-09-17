import mongoose from 'mongoose';

/**
 * A purchase order raised against a supplier.
 *
 * Raising one moves NO stock. Stock (and the supplier liability) only changes
 * when goods physically arrive, through routes/purchases.js
 * PUT /purchase-orders/:id/receive — the goods receipt.
 *
 * Lines live in the separate PurchaseOrderItem collection, not in an array
 * here, because a receipt updates them one at a time.
 */

// ─── poNumber sequence ────────────────────────────────────────────────────────
// Internal to this model and deliberately not exported: nothing else should be
// allocating PO numbers.
//
// The brief asks for a human-readable per-day sequence (PO-20260913-001), which
// needs a real counter. It is NOT a countDocuments() — models/Order.js already
// learned that the hard way (see the comment on its own id generation): two
// documents created in the same millisecond read the same count, produced the
// same id, and the second one died on the unique index AFTER its side effects
// had run. findOneAndUpdate with $inc and upsert is a single atomic operation,
// so concurrent callers are handed 1, 2, 3 — never the same number twice.
const counterSchema = new mongoose.Schema({
    _id: String,
    seq: { type: Number, default: 0 },
});
const PoCounter = mongoose.models.PoCounter || mongoose.model('PoCounter', counterSchema);

const purchaseOrderSchema = new mongoose.Schema({
    supplierId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Supplier',
        required: true,
    },
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },

    // Assigned in the pre-validate hook below, hence not `required` here —
    // `unique` still makes uniqueness a database guarantee rather than an
    // application hope.
    poNumber: {
        type: String,
        unique: true,
        trim: true,
    },

    status: {
        type: String,
        enum: ['draft', 'sent', 'partial', 'received', 'cancelled'],
        default: 'draft',
    },

    orderDate: { type: Date, default: Date.now },
    expectedDeliveryDate: { type: Date, default: null },
    // Stamped only when the LAST outstanding line is fully received, so it
    // reads as "the date this order was completed", not "the date something
    // first turned up".
    receivedDate: { type: Date, default: null },

    totalCost: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '', trim: true },
}, { timestamps: true });

purchaseOrderSchema.pre('validate', async function (next) {
    if (this.poNumber) return next();
    try {
        const d = this.orderDate || new Date();
        const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        // Inherits the caller's transaction when there is one, so an aborted
        // PO creation rolls its number back instead of burning it.
        const counter = await PoCounter.findOneAndUpdate(
            { _id: `PO-${stamp}` },
            { $inc: { seq: 1 } },
            { new: true, upsert: true, session: this.$session() }
        );
        this.poNumber = `PO-${stamp}-${String(counter.seq).padStart(3, '0')}`;
        next();
    } catch (err) {
        next(err);
    }
});

// The purchases list is always "this pharmacy's POs, newest first".
purchaseOrderSchema.index({ pharmacistId: 1, createdAt: -1 });
// Supplier detail view: every PO raised against one supplier.
purchaseOrderSchema.index({ supplierId: 1, createdAt: -1 });

const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema);

export default PurchaseOrder;

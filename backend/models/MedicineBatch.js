import mongoose from 'mongoose';

/**
 * THE one model for tracking a specific physical lot of stock.
 *
 * Built once, here, and deliberately serves two consumers:
 *
 *   1. Cost accounting (this batch) — `landedCostPerUnit` records what the
 *      pharmacy actually paid for these particular units after the supplier's
 *      trade discount and that delivery's freight share, which is the only
 *      honest basis for margin. Two lots of the same medicine bought three
 *      months apart genuinely cost different amounts, and a single
 *      purchase-cost field on Medicine cannot express that.
 *
 *   2. FEFO expiry-based selling (Batch D, built later on top of this same
 *      model) — First-Expiry-First-Out needs to know which lot to draw down
 *      next, which is what `expiryDate` + `quantityRemaining` are for.
 *
 * Batch D must extend this model rather than introduce a second one. Two
 * competing records of "what stock do we physically have" would drift the
 * moment one write path updated only one of them.
 *
 * Note on scope: `quantityRemaining` is initialised to `quantityReceived` on
 * receipt and NOTHING decrements it in this batch. Selling still deducts from
 * Medicine.stockInStrips/stockLoose (routes/cashier.js), which remains the
 * authority on sellable quantity until Batch D wires consumption through here.
 * Until then, treat quantityRemaining as "received and not yet reconciled",
 * not as a live shelf count.
 */
const medicineBatchSchema = new mongoose.Schema({
    medicineId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Medicine',
        required: true,
    },
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },

    // Traceability back to what was ordered, from whom, at what quoted price.
    // Nullable so a future manual stock-adjustment path can create a lot that
    // never came through a purchase order.
    purchaseOrderItemId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'PurchaseOrderItem',
        default: null,
    },

    batchNumber: { type: String, default: '', trim: true },
    expiryDate: {
        type: Date,
        required: [true, 'Batch expiry date is required'],
    },

    quantityReceived: {
        type: Number,
        required: true,
        min: [1, 'A batch must contain at least one unit'],
        validate: { validator: Number.isInteger, message: 'Quantity received must be a whole number' },
    },
    quantityRemaining: {
        type: Number,
        required: true,
        min: 0,
        validate: { validator: Number.isInteger, message: 'Quantity remaining must be a whole number' },
    },

    // ((unitCost * (1 - discountPercent/100)) + (freightCost / quantityReceived))
    // Computed at receive time, never at order time — see the note on
    // PurchaseOrderItem.landedCostPerUnit.
    landedCostPerUnit: { type: Number, default: 0, min: 0 },

    receivedAt: { type: Date, default: Date.now },
}, { timestamps: true });

// THE FEFO index. Nothing queries by expiry order until Batch D, but it is
// created now because that is the access pattern this model exists to serve:
// "for this medicine, which lot expires soonest and still has stock?" — an
// unindexed sort on expiryDate would scan every lot ever received for the
// medicine on every single sale.
medicineBatchSchema.index({ medicineId: 1, expiryDate: 1 });

// Batch listings and cost reports are always scoped to one pharmacy.
medicineBatchSchema.index({ pharmacistId: 1, receivedAt: -1 });

const MedicineBatch = mongoose.model('MedicineBatch', medicineBatchSchema);

export default MedicineBatch;

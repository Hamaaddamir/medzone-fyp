import mongoose from 'mongoose';

/**
 * A manual correction to stock that did not come from a sale or a goods
 * receipt — damage, expiry write-off, theft, a supplier return, or a plain
 * recount.
 *
 * An audit record first and foremost: every row keeps the before AND after
 * counts for BOTH tiers, so the shelf history can be reconstructed later
 * without replaying every other write. Nothing in the app ever edits or
 * deletes one of these.
 *
 * Two tiers only — strip and loose (Batch A). There is deliberately no "pack"
 * option: a box is just N strips.
 */
const stockAdjustmentSchema = new mongoose.Schema({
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

    type: {
        type: String,
        enum: ['damage', 'expired', 'returned_to_supplier', 'theft', 'correction', 'other'],
        required: true,
    },

    // Signed: positive adds stock, negative removes it. Deliberately NOT split
    // into a magnitude plus a direction flag — one signed number cannot get
    // out of step with itself, and the arithmetic below is then just addition.
    quantityAdjusted: {
        type: Number,
        required: true,
        validate: {
            validator: (v) => Number.isInteger(v) && v !== 0,
            message: 'Adjustment must be a non-zero whole number',
        },
    },

    // Which of Batch A's two real stock fields this row moved.
    unitType: {
        type: String,
        enum: ['strip', 'loose'],
        required: true,
    },

    reason: {
        type: String,
        default: '',
        trim: true,
        maxlength: 500,
    },

    // Both tiers snapshotted either side of the change, even though a given
    // row only moves one of them. A row that shows loose unchanged at 7 is
    // evidence, where a missing field is just a gap.
    previousStripStock: { type: Number, default: 0, min: 0 },
    newStripStock: { type: Number, default: 0, min: 0 },
    previousLooseStock: { type: Number, default: 0, min: 0 },
    newLooseStock: { type: Number, default: 0, min: 0 },

    // How much of a stock-down adjustment the batch ledger could actually
    // absorb. Non-zero means some of the stock removed predates purchase-order
    // tracking and had no lot behind it — recorded rather than hidden, for the
    // same reason Batch B2 surfaces unknownCostRevenue instead of assuming.
    batchShortfall: { type: Number, default: 0, min: 0 },

    adjustedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
}, { timestamps: true });

// The adjustments table is always "this pharmacy's, newest first".
stockAdjustmentSchema.index({ pharmacistId: 1, createdAt: -1 });
// Per-medicine history, for a future "why did this count change?" view.
stockAdjustmentSchema.index({ medicineId: 1, createdAt: -1 });

const StockAdjustment = mongoose.model('StockAdjustment', stockAdjustmentSchema);

export default StockAdjustment;

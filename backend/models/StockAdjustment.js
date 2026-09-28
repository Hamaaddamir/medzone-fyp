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
 * Batch F2 — the unit is now whichever pack level the manager picked (Strip,
 * Box, Bottle, the base unit itself...), not a fixed strip/loose choice. The
 * quantity entered is snapshotted alongside the unit's own conversion factor,
 * exactly the way PurchaseOrderItem now snapshots what a PO line was raised
 * in, so this row keeps reading the way it was written even if a medicine's
 * pack levels are reconfigured later.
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

    // Signed, in BASE UNITS: positive adds stock, negative removes it.
    // Deliberately NOT split into a magnitude plus a direction flag — one
    // signed number cannot get out of step with itself, and the arithmetic
    // below is then just addition. This is what actually moves
    // Medicine.stockInBase; `unitQuantity` below is what the manager typed.
    quantityAdjusted: {
        type: Number,
        required: true,
        validate: {
            validator: (v) => Number.isInteger(v) && v !== 0,
            message: 'Adjustment must be a non-zero whole number',
        },
    },

    // The unit the manager actually counted in, and its conversion factor at
    // the time — e.g. "1 Box" at factorFromBase 60 is quantityAdjusted -60.
    unitName: { type: String, required: true, trim: true },
    factorFromBase: { type: Number, default: 1, min: 1 },
    unitQuantity: { type: Number, required: true, min: 1 },

    reason: {
        type: String,
        default: '',
        trim: true,
        maxlength: 500,
    },

    // Base-unit stock either side of the change — the authoritative figures.
    previousStockInBase: { type: Number, default: 0, min: 0 },
    newStockInBase: { type: Number, default: 0, min: 0 },

    // Derived strip/loose mirror at the same two points, kept only because
    // the existing adjustments table reads it — see Medicines.jsx's display,
    // which formatStock() (utils/baseUnits.js) is replacing on this same
    // batch. Not a second source of truth: both pairs are computed from the
    // same before/after stockInBase.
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

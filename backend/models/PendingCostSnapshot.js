import mongoose from 'mongoose';

/**
 * A cost snapshot that could not be written at the moment of sale.
 *
 * The POS deliberately never blocks a sale over cost bookkeeping — a customer
 * is standing at the counter, and profit reporting is not worth refusing their
 * money for. So when routes/cashier.js /sale fails to record which lot a line
 * drew from, the sale still completes with that line flagged `costKnown: false`
 * and the work is parked here instead of being lost.
 *
 * utils/costSnapshotRetry.js drains this queue on startup and every five
 * minutes, so a snapshot lost to a transient database blip heals itself within
 * minutes and the pharmacist's end-of-day profit report is complete. After five
 * failed attempts the row is left alone: it stops being retried, and the
 * revenue it covers keeps showing honestly under `unknownCostRevenue` on the
 * dashboard rather than quietly becoming 100% margin.
 */
const pendingCostSnapshotSchema = new mongoose.Schema({
    orderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
        required: true,
    },
    medicineId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Medicine',
        required: true,
    },

    // Null when the failure happened BEFORE a lot could even be chosen (the
    // read itself failed), rather than while writing a chosen one. The retry
    // worker treats null as "resolve it now" and runs the normal consumption
    // logic; a real id means the choice was already made and only the write
    // failed, so the frozen cost below is replayed exactly as it stood.
    medicineBatchId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MedicineBatch',
        default: null,
    },
    quantityConsumed: {
        type: Number,
        required: true,
        min: 0,
    },
    costAtSale: {
        type: Number,
        default: 0,
        min: 0,
    },

    failedAt: {
        type: Date,
        default: Date.now,
    },
    retryCount: {
        type: Number,
        default: 0,
        min: 0,
    },
    // Kept for diagnosis only — never shown to a user.
    lastError: {
        type: String,
        default: '',
    },
}, { timestamps: true });

// The drain query is exactly this: everything still under the attempt ceiling,
// oldest failure first.
pendingCostSnapshotSchema.index({ retryCount: 1, failedAt: 1 });

const PendingCostSnapshot = mongoose.model('PendingCostSnapshot', pendingCostSnapshotSchema);

export default PendingCostSnapshot;

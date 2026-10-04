import mongoose from 'mongoose';

/**
 * One row per controlled medicine in a storefront order attempt that the server
 * refused. Controlled substances cannot be sold online (Schedule G, Drug Rules),
 * so every such attempt is blocked before an order or payment exists — this is
 * the only trace that it was tried, and what the admin dashboard counts.
 *
 * Deliberately minimal: no per-customer reporting is built on it.
 */
const controlledDrugBlockLogSchema = new mongoose.Schema({
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
    // Snapshot, so the record still reads correctly if the medicine is renamed.
    medicineName: { type: String, required: true, trim: true },
    attemptedAt: { type: Date, default: Date.now },
    channel: { type: String, enum: ['online'], default: 'online' },
}, { timestamps: false });

controlledDrugBlockLogSchema.index({ attemptedAt: -1 });

export default mongoose.model('ControlledDrugBlockLog', controlledDrugBlockLogSchema);

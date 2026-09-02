import mongoose from 'mongoose';
import { applyAppendOnly } from './appendOnly.js';

/**
 * Proof that a weekly settlement was actually paid — append-only.
 *
 * `RiderTransaction`/`PharmacySettlement`'s own 'settlement_paid' rows remain the
 * source of truth for HOW MUCH was paid and the idempotency guard against paying
 * twice (see settleOneRider/settleOnePharmacy in routes/admin.js) — this model
 * doesn't replace either. It exists purely to carry the WHO/HOW/PROOF an admin
 * needs to answer "show me the reference and screenshot for this settlement,"
 * which neither ledger has room for: both are fixed-shape, append-only rows with
 * no `allowedUpdatePaths`, so there was nowhere to bolt a reference number or a
 * screenshot on afterward. One row is created here in the same call that writes
 * the existing ledger row, never on its own.
 */
const settlementRecordSchema = new mongoose.Schema({
    entityType: {
        type: String,
        enum: ['rider', 'pharmacy'],
        required: true,
        immutable: true,
    },
    entityId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        immutable: true,
    },
    amount: {
        type: Number,
        required: true,
        immutable: true,
    },
    settlement_week_id: {
        type: String,
        required: true,
        immutable: true,
    },
    transactionRef: {
        type: String,
        required: true,
        immutable: true,
    },
    screenshotUrl: {
        type: String,
        required: true,
        immutable: true,
    },
    notes: {
        type: String,
        default: '',
        immutable: true,
    },
    settledBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        immutable: true,
    },
    settledAt: {
        type: Date,
        default: Date.now,
        immutable: true,
    },
});

settlementRecordSchema.index({ entityType: 1, entityId: 1, settlement_week_id: 1 }, { unique: true });

// The admin's per-week settlement listing, which reads across all entities.
settlementRecordSchema.index({ settlement_week_id: 1 });

applyAppendOnly(settlementRecordSchema, 'Settlement record');

const SettlementRecord = mongoose.model('SettlementRecord', settlementRecordSchema);

export default SettlementRecord;

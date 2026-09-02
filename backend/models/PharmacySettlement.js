import mongoose from 'mongoose';
import { applyAppendOnly } from './appendOnly.js';

/**
 * What MedZone owes each pharmacy — append-only.
 *
 * Only 'settlement_paid' is actually written (routes/admin.js weekly settlement).
 * There is deliberately no 'sale' writer: `Order` already carries an immutable
 * `settlement_week_id` (stamped once at creation) plus `pharmacistId` and
 * `totalAmount`, so what a pharmacy is OWED for a week is derived by aggregating
 * Order directly rather than duplicated into a second ledger that would need to
 * agree with it forever. What was PAID is the only fact this model needs to hold,
 * and outstanding balance for a cycle is (aggregated Order total) − sum(this
 * model's 'settlement_paid' rows for that pharmacy/week).
 *
 * Rows are never edited or deleted (see models/appendOnly.js).
 */
const pharmacySettlementSchema = new mongoose.Schema({
    pharmacy_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    order_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
    },
    type: {
        type: String,
        enum: ['sale', 'settlement_paid'],
        required: true,
    },
    amount: {
        type: Number,
        required: true,
    },
    // Which Saturday→Thursday cycle this row settles in, e.g. '2026-W35'.
    settlement_week_id: {
        type: String,
        required: true,
        immutable: true,
    },
    created_at: {
        type: Date,
        default: Date.now,
        immutable: true,
    },
});

pharmacySettlementSchema.index({ pharmacy_id: 1, settlement_week_id: 1 });
pharmacySettlementSchema.index({ pharmacy_id: 1, type: 1 });

// One payout per pharmacy per week — same reasoning as RiderTransaction: the
// read-then-write guard in routes/admin.js races between settle-one and
// settle-all, and an append-only duplicate cannot be deleted.
pharmacySettlementSchema.index(
    { pharmacy_id: 1, settlement_week_id: 1, type: 1 },
    { unique: true, partialFilterExpression: { type: 'settlement_paid' } }
);

applyAppendOnly(pharmacySettlementSchema, 'Pharmacy settlement');

const PharmacySettlement = mongoose.model('PharmacySettlement', pharmacySettlementSchema);

export default PharmacySettlement;

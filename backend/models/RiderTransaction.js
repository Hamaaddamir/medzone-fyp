import mongoose from 'mongoose';
import { applyAppendOnly } from './appendOnly.js';

/**
 * Rider money ledger — append-only.
 *
 * Every movement of money involving a rider is one row here: the fee they earn
 * for a delivery, the COD cash they took from a customer, the commission they
 * owe, and the settlement that clears it. A rider's balance is always derived by
 * summing rows, never stored, so the two cards on GET /api/rider/me can be
 * recomputed from scratch at any time and reconciled against a dispute.
 *
 * Rows are never edited or deleted (see models/appendOnly.js) — correcting a
 * mistake means adding an offsetting row, which leaves the original visible.
 */
const riderTransactionSchema = new mongoose.Schema({
    rider_id: {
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
        // 'commission_owed' is written by nothing yet — it belongs to the
        // settlement flow in a later batch, and is listed now so those rows do
        // not need a schema migration to land.
        //
        // 'returned' is an amount-0 row: the audit record that a refused delivery
        // closed owing nothing. Written rather than omitted so a rider disputing
        // "where did that order go?" has a ledger entry to point at, instead of a
        // silence that looks identical to a lost order.
        enum: ['delivery_fee', 'commission_owed', 'cod_collected', 'settlement_paid', 'returned'],
        required: true,
    },
    amount: {
        type: Number,
        required: true,
    },
    // Which Saturday→Thursday cycle this row settles in, e.g. '2026-W35'.
    // See utils/settlementWeek.js.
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

// Drives the per-week statements and the two rider cards.
riderTransactionSchema.index({ rider_id: 1, settlement_week_id: 1 });
riderTransactionSchema.index({ rider_id: 1, type: 1 });

// One payout per rider per week, enforced by the database rather than by the
// read-then-write check in routes/admin.js. That check is a TOCTOU: settling one
// rider while a settle-all run is in flight had both callers pass `exists()` and
// both insert, paying the rider twice — and because these rows are append-only,
// the duplicate could not be removed afterwards.
//
// Partial, so it constrains only the payout rows: a rider legitimately has many
// delivery_fee and cod_collected rows in the same week.
riderTransactionSchema.index(
    { rider_id: 1, settlement_week_id: 1, type: 1 },
    { unique: true, partialFilterExpression: { type: 'settlement_paid' } }
);

applyAppendOnly(riderTransactionSchema, 'Rider transaction');

const RiderTransaction = mongoose.model('RiderTransaction', riderTransactionSchema);

export default RiderTransaction;

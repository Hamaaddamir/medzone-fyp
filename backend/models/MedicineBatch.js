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

    // ─── Batch F2 — counted in BASE UNITS ────────────────────────────────────
    // Before F2, a receipt arrived as whole strips and this counted strips.
    // routes/purchases.js /receive now converts the pharmacist's entered
    // quantity (in whatever unit the PO line was raised in — a Box, a Strip,
    // a Bottle) into base units via that line's own factorFromBase before
    // writing here, so this field means the same thing regardless of which
    // unit a given delivery happened to be counted in.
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

    // Cost of ONE BASE UNIT, landed. ((unitCost * (1 - discountPercent/100)) +
    // (freightCost / quantityReceived)) is computed in the PO line's own unit
    // (a Box costs more than a Tablet) and then divided by that unit's
    // factorFromBase before landing here — Batch B2's profit analytics reads
    // this field expecting a per-base-unit figure, matching quantityConsumed
    // in Order.items[].batchConsumption, which is also base units.
    landedCostPerUnit: { type: Number, default: 0, min: 0 },

    // Batch G2 — a lot opened by bulk import with no purchase cost in the
    // file at all (landedCostPerUnit sits at its schema default, 0) is not
    // the same fact as a lot that genuinely cost nothing. Every OTHER lot in
    // this collection is created by routes/purchases.js /receive, which
    // always carries a real unitCost, so this defaults to true and is
    // false-only for a bulk-import lot until a purchase order sets its cost.
    // utils/batchConsumption.js carries this through to the consumption
    // entry it returns; utils/saleConsumption.js folds it into the order
    // line's own costKnown so a sale from this lot reports its COGS as
    // genuinely unknown rather than a silent Rs 0 "cost".
    costKnown: { type: Boolean, default: true },

    receivedAt: { type: Date, default: Date.now },
}, { timestamps: true });

// THE FEFO index. Nothing queries by expiry order until Batch D, but it is
// created now because that is the access pattern this model exists to serve:
// "for this medicine, which lot expires soonest and still has stock?" — an
// unindexed sort on expiryDate would scan every lot ever received for the
// medicine on every single sale.
// True on every row from the moment it is created, from Batch F2 onward —
// routes/purchases.js /receive stamps it at creation because a freshly
// received batch is ALREADY in base units and must never be multiplied by
// scripts/migrateToBaseUnits.js. False only ever appears on a strip-era row
// F1's migration found already sitting in the database and converted in
// place; that script's own guard refuses to run again once F2 has landed, so
// a `false` row cannot be created after this point.
medicineBatchSchema.add({ baseUnitsConverted: { type: Boolean, default: true } });

medicineBatchSchema.index({ medicineId: 1, expiryDate: 1 });

// Batch listings and cost reports are always scoped to one pharmacy.
medicineBatchSchema.index({ pharmacistId: 1, receivedAt: -1 });

const MedicineBatch = mongoose.model('MedicineBatch', medicineBatchSchema);

export default MedicineBatch;

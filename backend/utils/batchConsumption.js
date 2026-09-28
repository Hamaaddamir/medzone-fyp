import MedicineBatch from '../models/MedicineBatch.js';

/**
 * Works out which physical lots a sale draws from, and at what cost.
 *
 * ORDERING: FEFO — First-Expire-First-Out. Lots are consumed earliest-expiry
 * first, cascading into the next-earliest when one does not cover the whole
 * line. This is the correct rule for a pharmacy: stock that expires soonest
 * must leave the shelf soonest, or it expires in stock and is written off.
 * Note this is NOT the same as oldest-received-first — a lot bought later can
 * easily be short-dated, and FIFO would leave it to rot. The
 * { medicineId: 1, expiryDate: 1 } index on MedicineBatch exists for this sort.
 *
 * WHY THE COST IS SNAPSHOTTED RATHER THAN JOINED AT REPORT TIME:
 * `MedicineBatch.landedCostPerUnit` describes a lot, and which lot a sale
 * consumes is a decision made at the moment of sale — one the cashier can even
 * override. A report that re-derived cost by joining live batch data would
 * silently restate every historical sale under whatever rule is current.
 * Freezing `costAtSale` per consumed lot makes past profit figures immutable.
 *
 * LEGACY STOCK: a medicine with no MedicineBatch records at all returns an
 * empty consumption list and a shortfall equal to the full quantity. That is
 * not an error and must never block a sale — see the note in routes/cashier.js
 * /sale, where the aggregate Medicine.stockInStrips/stockLoose fields remain
 * the authority for such medicines.
 *
 * @param {object}   args
 * @param {string}   args.medicineId
 * @param {string}   args.pharmacistId  Owning pharmacy — lots are never shared.
 * @param {number}   args.quantity      Units to consume, in the same unit as
 *                                      MedicineBatch.quantityRemaining (strips).
 * @param {object}  [args.session]      Mongo session, when a caller has one.
 * @returns {Promise<{consumption: Array, covered: number, shortfall: number}>}
 *   consumption: [{ medicineBatchId, quantityConsumed, costAtSale }] where
 *                costAtSale is the PER-UNIT landed cost, frozen now.
 *   covered:     units actually backed by a lot.
 *   shortfall:   units with no lot behind them — stock that predates purchase
 *                order tracking. The caller must report these as cost-unknown
 *                rather than assigning them a cost of zero and calling the
 *                difference profit.
 */
export async function resolveBatchesForSale({ medicineId, pharmacistId, quantity, session }) {
    const wanted = Math.max(0, Math.floor(Number(quantity) || 0));
    if (wanted === 0) return { consumption: [], covered: 0, shortfall: 0 };

    const query = MedicineBatch.find({
        medicineId,
        pharmacistId,
        quantityRemaining: { $gt: 0 },
        // FEFO: earliest expiry first.
    }).sort({ expiryDate: 1 });
    if (session) query.session(session);
    const batches = await query;

    const consumption = [];
    let remaining = wanted;
    for (const batch of batches) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, batch.quantityRemaining);
        if (take <= 0) continue;
        consumption.push({
            medicineBatchId: batch._id,
            quantityConsumed: take,
            // Frozen here, never read live again. See the note above.
            costAtSale: batch.landedCostPerUnit || 0,
            // Carried for the caller's benefit (the controlled-drug register
            // records the lot number, the till shows it to the cashier;
            // saleConsumption.js folds this into the order line's overall
            // costKnown). NOT persisted on Order.items[].batchConsumption —
            // that subdocument declares only the three fields above it, so
            // Mongoose strips these.
            batchNumber: batch.batchNumber || '',
            expiryDate: batch.expiryDate,
            costKnown: batch.costKnown !== false,
        });
        remaining -= take;
    }

    return { consumption, covered: wanted - remaining, shortfall: remaining };
}

/**
 * Resolve a lot the cashier picked by hand, instead of the FEFO default.
 *
 * An override is all-or-nothing on purpose. If the chosen lot cannot cover the
 * whole line this REFUSES rather than topping up from the next lot: silently
 * falling back to FEFO for the remainder would make the override meaningless
 * (the cashier asked for that lot specifically, usually because it is the one
 * physically in their hand) and would quietly split the sale across lots they
 * never agreed to.
 *
 * @returns {Promise<{ok: boolean, consumption?: Array, batch?: object,
 *                    reason?: string, available?: number, batchNumber?: string}>}
 */
export async function resolveSpecificBatch({ medicineId, pharmacistId, quantity, batchId, session }) {
    const wanted = Math.max(0, Math.floor(Number(quantity) || 0));
    const query = MedicineBatch.findOne({ _id: batchId, medicineId, pharmacistId });
    if (session) query.session(session);
    const batch = await query;

    // Scoped by medicineId AND pharmacistId, so a client cannot name another
    // pharmacy's lot — or another medicine's — and have it accepted.
    if (!batch) return { ok: false, reason: 'NOT_FOUND' };
    if (batch.quantityRemaining < wanted) {
        return {
            ok: false,
            reason: 'INSUFFICIENT',
            available: batch.quantityRemaining,
            batchNumber: batch.batchNumber || '',
        };
    }

    return {
        ok: true,
        batch,
        consumption: [{
            medicineBatchId: batch._id,
            quantityConsumed: wanted,
            costAtSale: batch.landedCostPerUnit || 0,
            batchNumber: batch.batchNumber || '',
            expiryDate: batch.expiryDate,
            costKnown: batch.costKnown !== false,
        }],
    };
}

/**
 * Draw the resolved quantities down off their lots.
 *
 * Split out from resolveBatchesForSale so a caller can decide what to do
 * between working out the cost and committing to it — the POS records the
 * snapshot even when this fails, the background retry worker does both inside
 * a transaction. The `quantityRemaining: { $gte: ... }` guard makes each
 * decrement conditional in the same operation that applies it, so two
 * concurrent sales cannot both draw the last units off one lot.
 *
 * @returns {Promise<number>} how many of the entries were actually applied.
 */
export async function commitBatchConsumption(consumption, session) {
    let applied = 0;
    for (const entry of consumption) {
        const res = await MedicineBatch.updateOne(
            { _id: entry.medicineBatchId, quantityRemaining: { $gte: entry.quantityConsumed } },
            { $inc: { quantityRemaining: -entry.quantityConsumed } },
            session ? { session } : {}
        );
        if (res.modifiedCount > 0) applied += 1;
    }
    return applied;
}

/**
 * Total cost of a resolved consumption list — quantity x its own frozen
 * per-unit cost, summed. Rounded to the paisa so a stored COGS figure and the
 * one a report recomputes cannot drift apart in the last digit.
 */
export function cogsOf(consumption) {
    const total = (consumption || []).reduce(
        (sum, e) => sum + (Number(e.quantityConsumed) || 0) * (Number(e.costAtSale) || 0),
        0
    );
    return Math.round(total * 100) / 100;
}

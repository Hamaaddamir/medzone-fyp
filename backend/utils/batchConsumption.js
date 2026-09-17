import MedicineBatch from '../models/MedicineBatch.js';

/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  BATCH D REPLACES THIS FILE'S resolveBatchesForSale() FUNCTION.          ║
 * ║                                                                          ║
 * ║  File:     backend/utils/batchConsumption.js                             ║
 * ║  Function: resolveBatchesForSale()                                       ║
 * ║  Change:   the `.sort()` on the MedicineBatch query — swap               ║
 * ║            { receivedAt: 1 } for { expiryDate: 1 } to make it FEFO.      ║
 * ║                                                                          ║
 * ║  Nothing else needs to change. The function is deliberately NOT inlined  ║
 * ║  into routes/cashier.js so that Batch D can replace the ordering rule    ║
 * ║  without touching the sale endpoint's verified stock-deduction path.     ║
 * ║  MedicineBatch already carries the { medicineId: 1, expiryDate: 1 }      ║
 * ║  index that the FEFO sort will need.                                     ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 *
 * Works out which physical lots a sale draws from, and at what cost.
 *
 * WHY THE COST IS SNAPSHOTTED RATHER THAN JOINED AT REPORT TIME:
 * `MedicineBatch.landedCostPerUnit` describes a lot, and which lot a sale
 * consumes is a decision made at the moment of sale. Once Batch D changes that
 * decision rule to FEFO, a report that re-derived cost by joining live batch
 * data would silently restate every historical sale to reflect a consumption
 * order that was never used. Freezing `costAtSale` per consumed lot makes past
 * profit figures immutable — which is the whole point of the feature.
 *
 * INTERIM ORDERING: arrival order (oldest receipt first). This is FIFO, not
 * FEFO — a lot received earlier but expiring later is consumed first, which is
 * wrong for a pharmacy and is exactly what Batch D fixes. It is sorted rather
 * than left to natural order purely so the behaviour is deterministic and
 * testable in the meantime.
 */

/**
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
    }).sort({ receivedAt: 1 }); // ← Batch D: change to { expiryDate: 1 }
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
        });
        remaining -= take;
    }

    return { consumption, covered: wanted - remaining, shortfall: remaining };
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

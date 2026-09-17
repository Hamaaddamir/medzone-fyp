import mongoose from 'mongoose';
import Order from '../models/Order.js';
import PendingCostSnapshot from '../models/PendingCostSnapshot.js';
import { resolveBatchesForSale, commitBatchConsumption, cogsOf } from './batchConsumption.js';

/**
 * Drains the PendingCostSnapshot queue — cost snapshots that routes/cashier.js
 * /sale could not write at the moment of sale.
 *
 * The POS never blocks a sale over cost bookkeeping, so a transient database
 * problem leaves a line flagged `costKnown: false` and parks the work. This
 * sweep repairs it, so the pharmacist's end-of-day profit report is complete
 * even though the till never made anyone wait.
 *
 * WHY THIS IS TRANSACTIONAL WHEN THE SALE PATH IS NOT: the two writes here —
 * drawing quantity off a lot, and recording that draw on the order line — must
 * not half-apply. If the decrement landed and the order write did not, the next
 * pass would decrement the same lot a second time and understate remaining
 * stock. At the till that trade-off went the other way, because a customer was
 * waiting; here nothing is, so correctness wins outright. The deployment is a
 * replica set, so this matches the goods-receipt pattern in routes/purchases.js.
 *
 * Mirrors utils/expiryChecker.js and utils/depositChecker.js: a module-level
 * re-entry guard, per-row try/catch so one bad record cannot abort the sweep,
 * and a .catch() on every scheduled run so a failure can never kill the process.
 */

// Give up after this many attempts. The row is then left in place rather than
// deleted: it stops consuming retries, and the revenue it covers keeps showing
// honestly under `unknownCostRevenue` on the profit dashboard instead of
// quietly becoming 100% margin.
const MAX_RETRIES = 5;
const RETRY_INTERVAL_MS = 5 * 60 * 1000;

let running = false;
let timer = null;

/**
 * Repair one parked snapshot. Returns true when the queue row can be deleted.
 */
async function repairOne(pending) {
    const order = await Order.findById(pending.orderId);
    if (!order) return true; // the order is gone; nothing left to repair

    const line = (order.items || []).find(
        (i) => String(i.medicineId) === String(pending.medicineId)
    );
    if (!line) return true; // line no longer on the order

    // Already repaired — by an earlier pass, or by a retry whose transaction
    // committed just as its bookkeeping failed. Nothing to do but tidy up.
    if (line.costKnown) return true;

    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            let consumption;
            let shortfall;

            if (pending.medicineBatchId) {
                // A lot was already chosen at sale time; replay that exact
                // decision with its frozen cost rather than re-resolving,
                // which could now pick a different lot.
                consumption = [{
                    medicineBatchId: pending.medicineBatchId,
                    quantityConsumed: pending.quantityConsumed,
                    costAtSale: pending.costAtSale,
                }];
                shortfall = 0;
            } else {
                const resolved = await resolveBatchesForSale({
                    medicineId: pending.medicineId,
                    pharmacistId: order.pharmacistId,
                    quantity: pending.quantityConsumed,
                    session,
                });
                consumption = resolved.consumption;
                shortfall = resolved.shortfall;
            }

            const applied = await commitBatchConsumption(consumption, session);
            if (applied !== consumption.length) {
                // A lot no longer holds what this sale claimed — someone else
                // drew it down first. Abort rather than record a cost against
                // stock that was not there.
                throw new Error('lot no longer holds the claimed quantity');
            }

            line.batchConsumption = consumption;
            line.cogs = cogsOf(consumption);
            // Same rule as the sale path: partial coverage is not knowledge.
            line.costKnown = pending.quantityConsumed > 0 && shortfall === 0;
            await order.save({ session });
        });
        return true;
    } finally {
        await session.endSession();
    }
}

/**
 * One full pass over the queue. Exported so it can be invoked directly.
 */
export async function retryPendingCostSnapshots() {
    if (running) return { processed: 0, repaired: 0, skipped: true };
    running = true;
    let processed = 0;
    let repaired = 0;
    try {
        const pendings = await PendingCostSnapshot.find({ retryCount: { $lt: MAX_RETRIES } })
            .sort({ failedAt: 1 })
            .limit(500);

        for (const pending of pendings) {
            processed += 1;
            try {
                const done = await repairOne(pending);
                if (done) {
                    await PendingCostSnapshot.deleteOne({ _id: pending._id });
                    repaired += 1;
                } else {
                    await PendingCostSnapshot.updateOne(
                        { _id: pending._id },
                        { $inc: { retryCount: 1 }, $set: { failedAt: new Date() } }
                    );
                }
            } catch (err) {
                // One bad row must not abort the sweep.
                await PendingCostSnapshot.updateOne(
                    { _id: pending._id },
                    {
                        $inc: { retryCount: 1 },
                        $set: { failedAt: new Date(), lastError: String(err?.message || err).slice(0, 300) },
                    }
                ).catch(() => { /* nothing further to do for this row this pass */ });
            }
        }
    } finally {
        running = false;
    }
    return { processed, repaired, skipped: false };
}

/**
 * Run once now, then every five minutes. Called from server.js once the
 * database connection is up, alongside the other reconciliation sweeps.
 */
export function startCostSnapshotRetry() {
    if (timer) return;
    retryPendingCostSnapshots().catch(() => { /* never kill the process */ });
    timer = setInterval(() => {
        retryPendingCostSnapshots().catch(() => { /* never kill the process */ });
    }, RETRY_INTERVAL_MS);
    // Node keeps the process alive for a pending timer; this sweep should not
    // be the reason a shutdown hangs.
    if (typeof timer.unref === 'function') timer.unref();
}

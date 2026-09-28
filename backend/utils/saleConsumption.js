/**
 * Batch F3 — the ONE place stock actually leaves the shelf for a sale.
 *
 * Before this batch there were THREE separate, hand-rolled deduction paths:
 * the POS sale (routes/cashier.js, base units + FEFO since Batch F2), the
 * online/pickup checkout (routes/order.js, still strip/loose and no lot
 * consumption at all), and the Stripe card checkout (routes/payments.js,
 * a bare `stockQuantity` decrement with no strip/loose split, let alone a
 * base unit or a lot). Three customers buying the same last box of stock
 * through three different buy points could all have "succeeded" against
 * three different views of how much was actually on the shelf.
 *
 * This file is what all three now call. There is exactly one algorithm for
 * "does this line have enough stock, and which physical lots does it draw
 * from" — resolveLineUnits() + deductAndConsume() below, extracted from what
 * Batch F2 built for the POS sale endpoint, unchanged in behaviour. If a
 * fourth buy point is ever added, it calls this too rather than growing a
 * fourth version.
 */
import Medicine from '../models/Medicine.js';
import MedicineBatch from '../models/MedicineBatch.js';
import { effectivePackLevels, buildBaseUnitMongoUpdate, formatStock } from './baseUnits.js';
import {
    resolveBatchesForSale,
    resolveSpecificBatch,
    commitBatchConsumption,
    cogsOf,
} from './batchConsumption.js';

/** Thrown by resolveLineUnits/deductAndConsume; callers translate to their own HTTP shape. */
export class StockRefused extends Error {
    constructor(code, message, extra = {}) {
        super(message);
        this.code = code;
        Object.assign(this, extra);
    }
}

/**
 * Resolve a cart line's `units: [{unitName, quantity}]` against a medicine's
 * own selling levels (real packLevels, or the F1 fallback shape for a
 * medicine like Suprax that has none).
 *
 * @returns {{baseQty: number, lineTotalPrice: number}}
 *   baseQty         total base units this line deducts and draws off lots.
 *   lineTotalPrice  sum of each unit's OWN price times its own quantity —
 *                   never derived upward from the base unit's price, since a
 *                   Box isn't guaranteed to be exactly N times the Tablet price.
 * @throws {StockRefused} code 'INVALID_UNIT' if a unit name isn't sellable.
 */
export function resolveLineUnits(medicine, units) {
    const levels = effectivePackLevels(medicine);
    let baseQty = 0;
    let lineTotalPrice = 0;
    for (const u of units) {
        const quantity = Number(u.quantity) || 0;
        if (quantity <= 0) continue;
        const level = levels.find((l) => l.unitName === u.unitName && l.isSellingUnit !== false);
        if (!level) {
            throw new StockRefused(
                'INVALID_UNIT',
                `"${u.unitName}" is not a sellable unit for ${medicine.name}`,
                { medicineId: medicine._id }
            );
        }
        baseQty += quantity * level.factorFromBase;
        lineTotalPrice += quantity * level.price;
    }
    return { baseQty, lineTotalPrice: Math.round(lineTotalPrice * 100) / 100 };
}

/**
 * A legacy flat `quantity` line (loose units, the meaning it always had
 * before packLevels existed) resolved the same way resolveLineUnits() would
 * for `[{ unitName: <base unit>, quantity }]` — kept for any caller that
 * still sends the old shape rather than a `units` array. effectivePackLevels
 * always returns the base level first (factorFromBase 1), so levels[0] IS
 * the base unit, never a guess.
 */
export function resolveLegacyQuantity(medicine, quantity) {
    const q = Number(quantity) || 0;
    const base = effectivePackLevels(medicine)[0];
    return { baseQty: q, lineTotalPrice: Math.round(q * (base?.price || 0) * 100) / 100 };
}

/**
 * Deduct one line's aggregate stock and draw it off physical lots — the
 * exact two-step sequence Batch F2 built for the POS: an atomic base-unit
 * deduction (dual-writing the legacy strip/loose mirror in the same
 * operation), then FEFO consumption (or a manual batch override) for
 * whatever the aggregate step allowed through.
 *
 * MUST run inside the caller's own Mongo transaction (`session`) — a caller
 * outside a transaction that fails between this call and its own write would
 * leave stock deducted with nothing to show for it.
 *
 * @param {object}   args
 * @param {string}   args.medicineId
 * @param {string}  [args.pharmacistId]  Narrows the aggregate filter — pass
 *                     this when the caller already knows and has verified
 *                     the owning pharmacy (the POS, which knows the
 *                     cashier's manager). Omit it when the caller is
 *                     scoping purely by medicineId (an online order, which
 *                     has no pharmacy context of its own yet) — the
 *                     medicine's OWN pharmacistId is then used for the FEFO
 *                     lot lookup once the update returns it.
 * @param {number}   args.baseQty          from resolveLineUnits().
 * @param {string}  [args.batchOverrideId] a specific lot chosen by hand.
 * @param {import('mongoose').ClientSession} args.session
 * @returns {Promise<{
 *   updated: object, batchConsumption: Array, cogs: number,
 *   costKnown: boolean, fefoOverridden: boolean, batchNumber: string,
 * }>}
 * @throws {StockRefused} 'INSUFFICIENT_STOCK' | 'BATCH_OVERRIDE_REJECTED' | 'BATCH_CONFLICT'
 */
export async function deductAndConsume({ medicineId, pharmacistId, baseQty, batchOverrideId, session }) {
    const { filterExpr, updatePipeline } = buildBaseUnitMongoUpdate(baseQty);
    const filter = { _id: medicineId, $expr: filterExpr };
    if (pharmacistId) filter.pharmacistId = pharmacistId;

    const updated = await Medicine.findOneAndUpdate(filter, updatePipeline, { new: true, session });
    if (!updated) {
        const current = await Medicine.findById(medicineId)
            .select('name stockInBase packLevels')
            .session(session);
        throw new StockRefused(
            'INSUFFICIENT_STOCK',
            `Insufficient stock for ${current?.name || 'this medicine'}. Available: ${formatStock(current?.stockInBase, current?.packLevels)}.`,
            { medicineId }
        );
    }

    // The medicine's own pharmacy, authoritative either way — for the POS
    // this equals the `pharmacistId` filter above; for an online order it is
    // the only source of it, since the customer never supplied one.
    const owningPharmacistId = updated.pharmacistId;

    let consumption = [];
    let shortfall = baseQty;
    let fefoOverridden = false;

    if (baseQty > 0 && batchOverrideId) {
        // Manual override: all-or-nothing. Refusing here rather than topping
        // up from the next lot is the whole point — see resolveSpecificBatch.
        const picked = await resolveSpecificBatch({
            medicineId: updated._id, pharmacistId: owningPharmacistId,
            quantity: baseQty, batchId: batchOverrideId, session,
        });
        if (!picked.ok) {
            throw new StockRefused(
                'BATCH_OVERRIDE_REJECTED',
                picked.reason === 'INSUFFICIENT'
                    ? `Batch #${picked.batchNumber || 'selected'} only has ${picked.available} units remaining. Choose a different batch or reduce the quantity.`
                    : `The selected batch for ${updated.name} no longer exists. Choose a different batch.`,
                { medicineId }
            );
        }
        consumption = picked.consumption;
        shortfall = 0;
        fefoOverridden = true;
    } else if (baseQty > 0) {
        const resolved = await resolveBatchesForSale({
            medicineId: updated._id, pharmacistId: owningPharmacistId, quantity: baseQty, session,
        });
        consumption = resolved.consumption;
        shortfall = resolved.shortfall;
    } else {
        shortfall = 0;
    }

    // An empty consumption list is NOT an error and must never block the
    // sale — a medicine added before purchase orders existed has no lots at
    // all, and the aggregate deduction above remains the authority for it.
    const applied = await commitBatchConsumption(consumption, session);
    if (applied !== consumption.length) {
        // A lot moved under us between resolve and commit. Under FEFO the lot
        // ledger is the stock record, so this fails the sale rather than
        // degrading quietly.
        throw new StockRefused(
            'BATCH_CONFLICT',
            `Stock for ${updated.name} changed while this was being completed. Please try again.`,
            { medicineId }
        );
    }

    return {
        updated,
        batchConsumption: consumption,
        cogs: cogsOf(consumption),
        // Known only when every base unit sold is backed by a lot AND every
        // lot it drew from actually has a recorded cost (Batch G2 — a bulk
        // import can open a lot with no purchase cost at all; that is not
        // the same as a lot that legitimately cost nothing).
        costKnown: baseQty > 0 && shortfall === 0 && consumption.every((entry) => entry.costKnown !== false),
        fefoOverridden,
        batchNumber: consumption[0]?.batchNumber || '',
    };
}

/**
 * The reverse of deductAndConsume — used when an order that already deducted
 * stock and drew down lots is cancelled or rejected before it completes
 * (routes/order.js and routes/payments.js, via utils/orderFlow.js's
 * restoreOrderStock). Credits the aggregate stock back up AND credits each
 * consumed lot's quantityRemaining back — restoring only the aggregate, as
 * this used to, would leave every lot permanently short of what is genuinely
 * back on the shelf, the same drift Batch F2 fixed for a stock adjustment.
 *
 * Not run inside a transaction by its callers (an order cancellation happens
 * well after the original sale committed, as its own independent write), so
 * `session` is optional here — pass one when a caller has one of its own.
 */
export async function restoreConsumption({ medicineId, baseQty, batchConsumption, session }) {
    const opts = session ? { session } : {};
    if (baseQty > 0) {
        await Medicine.findByIdAndUpdate(medicineId, [
            { $set: { stockInBase: { $add: [{ $ifNull: ['$stockInBase', 0] }, baseQty] } } },
            {
                $set: {
                    stockInStrips: { $floor: { $divide: ['$stockInBase', { $ifNull: ['$unitsPerStrip', 1] }] } },
                    stockLoose: { $mod: ['$stockInBase', { $ifNull: ['$unitsPerStrip', 1] }] },
                    stockQuantity: '$stockInBase',
                },
            },
        ], opts);
    }
    for (const entry of batchConsumption || []) {
        if (!entry?.medicineBatchId || !(entry.quantityConsumed > 0)) continue;
        await MedicineBatch.updateOne(
            { _id: entry.medicineBatchId },
            { $inc: { quantityRemaining: entry.quantityConsumed } },
            opts
        );
    }
}

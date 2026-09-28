import express from 'express';
import mongoose from 'mongoose';

import StockAdjustment from '../models/StockAdjustment.js';
import Medicine from '../models/Medicine.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { asString } from '../utils/sanitize.js';
import { resolveBatchesForSale, commitBatchConsumption } from '../utils/batchConsumption.js';
import { normalizeLegacyStock } from '../utils/medicinePricing.js';
import {
    effectivePackLevels, findSellingLevel, syncBaseStockFromLegacy, deriveLegacyFromBase, formatStock,
} from '../utils/baseUnits.js';

const router = express.Router();

// Same gate as routes/medicine.js and routes/purchases.js: a signed-in,
// admin-approved pharmacy manager. requireSubscription guards the write only.
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

const ADJUSTMENT_TYPES = ['damage', 'expired', 'returned_to_supplier', 'theft', 'correction', 'other'];

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/**
 * @swagger
 * /api/stock-adjustments:
 *   get:
 *     summary: List stock adjustments for this pharmacy
 *     tags: [Stock Adjustments]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Adjustments, newest first }
 */
router.get('/', async (req, res) => {
    try {
        const filter = { pharmacistId: req.user.id };
        const medicineId = asString(req.query.medicineId);
        if (medicineId && isObjectId(medicineId)) filter.medicineId = medicineId;

        const adjustments = await StockAdjustment.find(filter)
            .populate('medicineId', 'name strength unitsPerStrip baseUnit packLevels')
            .populate('adjustedBy', 'name')
            .sort({ createdAt: -1 })
            .limit(500)
            .lean();

        res.json({ success: true, count: adjustments.length, data: adjustments });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch stock adjustments' });
    }
});

/**
 * @swagger
 * /api/stock-adjustments:
 *   post:
 *     summary: Adjust stock up or down, with an audit record
 *     description: >
 *       A stock-down adjustment also draws the quantity off the medicine's
 *       lots, so batch-level stock stays consistent with the aggregate fields.
 *       A stock-up adjustment touches the aggregate only.
 *     tags: [Stock Adjustments]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Adjustment applied }
 *       400: { description: Validation error }
 *       404: { description: Medicine not found }
 */
router.post('/', requireSubscription, async (req, res) => {
    const session = await mongoose.startSession();
    try {
        const { medicineId, type, unitName, direction } = req.body;

        if (!isObjectId(medicineId)) {
            return res.status(400).json({ success: false, message: 'A medicine must be selected' });
        }
        if (!ADJUSTMENT_TYPES.includes(asString(type))) {
            return res.status(400).json({ success: false, message: 'Choose a valid adjustment type' });
        }
        if (!['add', 'remove'].includes(asString(direction))) {
            return res.status(400).json({ success: false, message: 'Choose whether this adjustment adds or removes stock' });
        }

        const unitQuantity = Number(req.body.unitQuantity ?? req.body.quantity);
        if (!Number.isInteger(unitQuantity) || unitQuantity <= 0) {
            return res.status(400).json({ success: false, message: 'Quantity must be a whole number greater than zero' });
        }

        // Ownership is part of the lookup, not a check afterwards — a manager
        // must not be able to adjust another pharmacy's stock by guessing an id.
        const medicine = await Medicine.findOne({ _id: medicineId, pharmacistId: req.user.id });
        if (!medicine) return res.status(404).json({ success: false, message: 'Medicine not found' });

        // ─── Batch F2 — resolve the chosen unit against this medicine's own
        // selling levels (effectivePackLevels synthesises base+Strip for a
        // medicine F1 could not migrate, so this works even for Suprax).
        const level = findSellingLevel(medicine, unitName);
        if (!level) {
            const levels = effectivePackLevels(medicine);
            return res.status(400).json({
                success: false,
                message: `Choose one of this medicine's own units (${levels.map((l) => l.unitName).join(', ')})`,
            });
        }
        const factorFromBase = level.factorFromBase;
        const baseQty = unitQuantity * factorFromBase;
        if (baseQty > 100000) {
            return res.status(400).json({ success: false, message: 'Quantity is out of range' });
        }
        const quantityAdjusted = direction === 'remove' ? -baseQty : baseQty;

        let batchShortfall = 0;
        let adjustment;
        let previewMessage;

        // One transaction across Medicine, MedicineBatch and StockAdjustment.
        // Same reasoning as the goods receipt in routes/purchases.js: a manager
        // operation with nobody waiting at a counter, writing several
        // collections, where a half-applied result would leave the lot ledger
        // disagreeing with the shelf count. (The POS sale path deliberately
        // does NOT do this — there a customer is waiting.)
        await session.withTransaction(async () => {
            // Same bootstrap cascade the sale path runs: repair a pre-strip-era
            // record, then derive stockInBase from strips/loose for anything
            // that hasn't been through the base-unit form yet. Idempotent.
            await normalizeLegacyStock(Medicine, [medicine._id], session);
            await syncBaseStockFromLegacy(Medicine, [medicine._id], session);

            const fresh = await Medicine.findById(medicine._id).session(session);
            const previousStockInBase = fresh.stockInBase || 0;
            const newStockInBase = previousStockInBase + quantityAdjusted;

            // Stock cannot go negative. Caught here rather than by the
            // schema's min:0 so the manager gets a message naming what they
            // actually have.
            if (newStockInBase < 0) {
                throw Object.assign(new Error('INSUFFICIENT_STOCK'), {
                    status: 400,
                    body: {
                        success: false,
                        message: `Not enough stock to remove that much. Available: ${formatStock(previousStockInBase, fresh.packLevels)}.`,
                        code: 'INSUFFICIENT_STOCK',
                    },
                });
            }

            // ─── Batch ledger, stock-down only ───────────────────────────────
            // MedicineBatch.quantityRemaining is counted in base units now
            // (Batch F2), so ANY negative adjustment draws off a lot in that
            // same unit — not just a strip-sized one, the way it was limited
            // to before base units made a loose-equivalent removal
            // lot-trackable too. The SAME function a sale uses, deliberately
            // not a second ordering rule: it draws earliest-expiry first,
            // exactly as Batch D built it.
            if (quantityAdjusted < 0) {
                const wanted = Math.abs(quantityAdjusted);
                const { consumption, shortfall } = await resolveBatchesForSale({
                    medicineId: medicine._id,
                    pharmacistId: req.user.id,
                    quantity: wanted,
                    session,
                });
                await commitBatchConsumption(consumption, session);
                // Not an error. Stock that predates purchase-order tracking has
                // no lot behind it, so the lots simply cannot cover all of it —
                // the aggregate still moves by the full amount below, and the
                // uncovered remainder is recorded rather than swallowed.
                batchShortfall = shortfall;
            }

            // ─── Aggregate stock ─────────────────────────────────────────────
            // stockInBase is now the authority; stockInStrips/stockLoose/
            // stockQuantity are derived from it in the same write, since the
            // storefront, the CEO dashboards and every low-stock alert still
            // read those directly. A positive adjustment stops here — batch-
            // level tracking requires a Purchase Order receive (Batch B1).
            const legacyNew = deriveLegacyFromBase(newStockInBase, medicine.unitsPerStrip);
            await Medicine.updateOne(
                { _id: medicine._id, pharmacistId: req.user.id },
                {
                    $set: {
                        stockInBase: newStockInBase,
                        stockInStrips: legacyNew.stockInStrips,
                        stockLoose: legacyNew.stockLoose,
                        stockQuantity: legacyNew.stockQuantity,
                    },
                },
                { session }
            );

            const legacyPrev = deriveLegacyFromBase(previousStockInBase, medicine.unitsPerStrip);
            const [created] = await StockAdjustment.create([{
                medicineId: medicine._id,
                pharmacistId: req.user.id,
                type,
                quantityAdjusted,
                unitName: level.unitName,
                factorFromBase,
                unitQuantity,
                reason: asString(req.body.reason)?.trim() || '',
                previousStockInBase,
                newStockInBase,
                previousStripStock: legacyPrev.stockInStrips,
                newStripStock: legacyNew.stockInStrips,
                previousLooseStock: legacyPrev.stockLoose,
                newLooseStock: legacyNew.stockLoose,
                batchShortfall,
                adjustedBy: req.user.id,
            }], { session });
            adjustment = created;
            previewMessage = `Stock adjusted: ${formatStock(previousStockInBase, fresh.packLevels)} to ${formatStock(newStockInBase, fresh.packLevels)}.`;
        });

        res.status(201).json({ success: true, data: adjustment, message: previewMessage });
    } catch (error) {
        if (error?.status && error?.body) {
            return res.status(error.status).json(error.body);
        }
        res.status(500).json({ success: false, message: 'Failed to record the stock adjustment' });
    } finally {
        await session.endSession();
    }
});

export default router;

import express from 'express';
import mongoose from 'mongoose';

import StockAdjustment from '../models/StockAdjustment.js';
import Medicine from '../models/Medicine.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { asString } from '../utils/sanitize.js';
import { resolveBatchesForSale, commitBatchConsumption } from '../utils/batchConsumption.js';

const router = express.Router();

// Same gate as routes/medicine.js and routes/purchases.js: a signed-in,
// admin-approved pharmacy manager. requireSubscription guards the write only.
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

const ADJUSTMENT_TYPES = ['damage', 'expired', 'returned_to_supplier', 'theft', 'correction', 'other'];
const UNIT_TYPES = ['strip', 'loose'];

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
            .populate('medicineId', 'name strength unitsPerStrip')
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
        const { medicineId, type, unitType } = req.body;

        if (!isObjectId(medicineId)) {
            return res.status(400).json({ success: false, message: 'A medicine must be selected' });
        }
        if (!ADJUSTMENT_TYPES.includes(asString(type))) {
            return res.status(400).json({ success: false, message: 'Choose a valid adjustment type' });
        }
        if (!UNIT_TYPES.includes(asString(unitType))) {
            return res.status(400).json({ success: false, message: 'Choose whether this adjustment is in strips or loose units' });
        }

        const quantityAdjusted = Number(req.body.quantityAdjusted);
        if (!Number.isInteger(quantityAdjusted) || quantityAdjusted === 0) {
            return res.status(400).json({ success: false, message: 'Quantity must be a non-zero whole number' });
        }
        if (Math.abs(quantityAdjusted) > 100000) {
            return res.status(400).json({ success: false, message: 'Quantity is out of range' });
        }

        // Ownership is part of the lookup, not a check afterwards — a manager
        // must not be able to adjust another pharmacy's stock by guessing an id.
        const medicine = await Medicine.findOne({ _id: medicineId, pharmacistId: req.user.id });
        if (!medicine) return res.status(404).json({ success: false, message: 'Medicine not found' });

        const previousStripStock = medicine.stockInStrips || 0;
        const previousLooseStock = medicine.stockLoose || 0;
        const unitsPerStrip = medicine.unitsPerStrip || 1;

        const isStrip = unitType === 'strip';
        const newStripStock = isStrip ? previousStripStock + quantityAdjusted : previousStripStock;
        const newLooseStock = isStrip ? previousLooseStock : previousLooseStock + quantityAdjusted;

        // Stock cannot go negative. Caught here rather than by the schema's
        // min:0 so the manager gets a message naming what they actually have.
        if (newStripStock < 0 || newLooseStock < 0) {
            return res.status(400).json({
                success: false,
                message: `Not enough stock to remove that much. Available: ${previousStripStock} strips, ${previousLooseStock} loose.`,
                code: 'INSUFFICIENT_STOCK',
            });
        }

        let batchShortfall = 0;
        let adjustment;

        // One transaction across Medicine, MedicineBatch and StockAdjustment.
        // Same reasoning as the goods receipt in routes/purchases.js: a manager
        // operation with nobody waiting at a counter, writing several
        // collections, where a half-applied result would leave the lot ledger
        // disagreeing with the shelf count. (The POS sale path deliberately
        // does NOT do this — there a customer is waiting.)
        await session.withTransaction(async () => {
            // ─── Batch ledger, stock-down only ───────────────────────────────
            // Only strips draw off lots. MedicineBatch.quantityRemaining counts
            // STRIPS — a purchase receipt arrives as sealed strips — so a loose
            // adjustment has no whole-strip equivalent to deduct. That mirrors
            // the sale path exactly: routes/cashier.js draws batches from
            // stripQty alone, because loose units were already paid for by the
            // strip that was broken to create them.
            if (quantityAdjusted < 0 && isStrip) {
                const wanted = Math.abs(quantityAdjusted);
                // The SAME function a sale uses, deliberately not a second
                // ordering rule. Today it draws in arrival order; when Batch D
                // changes that one sort to expiryDate, adjustments become FEFO
                // along with sales, for free and without touching this file.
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
            // stockQuantity is Batch A's synced mirror
            // (stockInStrips * unitsPerStrip + stockLoose). The storefront, the
            // CEO dashboards and every low-stock alert still read it directly,
            // so it moves in the same write or they all go stale.
            //
            // A positive adjustment stops here:
            // positive adjustment updates aggregate only; batch-level tracking
            // requires a Purchase Order receive (Batch B1)
            await Medicine.updateOne(
                { _id: medicine._id, pharmacistId: req.user.id },
                {
                    $set: {
                        stockInStrips: newStripStock,
                        stockLoose: newLooseStock,
                        stockQuantity: newStripStock * unitsPerStrip + newLooseStock,
                    },
                },
                { session }
            );

            const [created] = await StockAdjustment.create([{
                medicineId: medicine._id,
                pharmacistId: req.user.id,
                type,
                quantityAdjusted,
                unitType,
                reason: asString(req.body.reason)?.trim() || '',
                previousStripStock,
                newStripStock,
                previousLooseStock,
                newLooseStock,
                batchShortfall,
                adjustedBy: req.user.id,
            }], { session });
            adjustment = created;
        });

        res.status(201).json({
            success: true,
            data: adjustment,
            message: `Stock adjusted: ${previousStripStock} to ${newStripStock} strips, ${previousLooseStock} to ${newLooseStock} loose.`,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to record the stock adjustment' });
    } finally {
        await session.endSession();
    }
});

export default router;

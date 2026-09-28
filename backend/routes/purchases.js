import express from 'express';
import mongoose from 'mongoose';

import Supplier from '../models/Supplier.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import PurchaseOrderItem from '../models/PurchaseOrderItem.js';
import MedicineBatch from '../models/MedicineBatch.js';
import Medicine from '../models/Medicine.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { asString } from '../utils/sanitize.js';
import { effectivePackLevels, syncBaseStockFromLegacy } from '../utils/baseUnits.js';

const router = express.Router();

// Same gate as routes/medicine.js: every route below belongs to a signed-in,
// admin-approved pharmacy manager. requireSubscription is applied per-route on
// writes only, matching medicine.js — reading your own purchase history stays
// available on a lapsed subscription so a manager can still settle what they
// owe.
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

// ─── Helpers ──────────────────────────────────────────────────────────────────

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/** Whole number >= min, rejecting '3abc', 3.5, NaN, Infinity and negatives. */
const toInt = (value, min = 0) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min) return null;
    return n;
};

/** Finite money value >= 0. */
const toMoney = (value, fallback = 0) => {
    if (value === undefined || value === null || value === '') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    return n;
};

const toDate = (value) => {
    if (!value) return null;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
};

/**
 * The true cost of one received unit.
 *
 *   (unitCost after trade discount) + (this delivery's freight spread over it)
 *
 * The freight divisor is the quantity received IN THIS RECEIPT, per spec. Worth
 * knowing when reading cost reports: on a partial receipt that means the whole
 * line's freight is charged against only the units that actually turned up, so
 * the first partial delivery of a line looks dearer per unit than the full
 * order would have been. That is a deliberate spec choice, not a bug — freight
 * genuinely was paid to move that smaller consignment.
 */
const calcLandedCost = (unitCost, discountPercent, freightCost, quantityReceived) => {
    if (quantityReceived <= 0) return 0; // guarded by the caller; never divide by zero
    return (unitCost * (1 - discountPercent / 100)) + (freightCost / quantityReceived);
};

// ─── SUPPLIERS ────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/purchases/suppliers:
 *   get:
 *     summary: List the manager's suppliers
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Suppliers for this pharmacy }
 */
router.get('/suppliers', async (req, res) => {
    try {
        const suppliers = await Supplier.find({ pharmacistId: req.user.id }).sort({ name: 1 });
        res.json({ success: true, count: suppliers.length, data: suppliers });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch suppliers' });
    }
});

/**
 * @swagger
 * /api/purchases/suppliers:
 *   post:
 *     summary: Create a supplier
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Supplier created }
 *       400: { description: Validation error }
 */
router.post('/suppliers', requireSubscription, async (req, res) => {
    try {
        const name = asString(req.body.name)?.trim();
        if (!name) {
            return res.status(400).json({ success: false, message: 'Supplier name is required' });
        }

        const creditLimit = toMoney(req.body.creditLimit, 0);
        const paymentTerms = toInt(req.body.paymentTerms ?? 30, 0);
        if (creditLimit === null || paymentTerms === null) {
            return res.status(400).json({ success: false, message: 'Credit limit and payment terms must be zero or more' });
        }

        const supplier = await Supplier.create({
            name,
            phone: asString(req.body.phone)?.trim() || '',
            email: asString(req.body.email)?.trim() || '',
            address: asString(req.body.address)?.trim() || '',
            creditLimit,
            paymentTerms,
            // currentBalance is NOT accepted from the client. It is a derived
            // ledger figure that only a goods receipt is allowed to move;
            // letting it be set here would make the amount owed editable.
            pharmacistId: req.user.id,
        });

        res.status(201).json({ success: true, data: supplier, message: 'Supplier added successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to add supplier' });
    }
});

/**
 * @swagger
 * /api/purchases/suppliers/{id}:
 *   put:
 *     summary: Update a supplier
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Supplier updated }
 *       404: { description: Supplier not found }
 */
router.put('/suppliers/:id', requireSubscription, async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Supplier not found' });
        }

        const updates = {};
        if (req.body.name !== undefined) {
            const name = asString(req.body.name)?.trim();
            if (!name) return res.status(400).json({ success: false, message: 'Supplier name is required' });
            updates.name = name;
        }
        for (const field of ['phone', 'email', 'address']) {
            if (req.body[field] !== undefined) updates[field] = asString(req.body[field])?.trim() || '';
        }
        if (req.body.creditLimit !== undefined) {
            const creditLimit = toMoney(req.body.creditLimit, 0);
            if (creditLimit === null) return res.status(400).json({ success: false, message: 'Credit limit must be zero or more' });
            updates.creditLimit = creditLimit;
        }
        if (req.body.paymentTerms !== undefined) {
            const paymentTerms = toInt(req.body.paymentTerms, 0);
            if (paymentTerms === null) return res.status(400).json({ success: false, message: 'Payment terms must be a whole number of days' });
            updates.paymentTerms = paymentTerms;
        }
        if (req.body.isActive !== undefined) updates.isActive = !!req.body.isActive;
        // currentBalance deliberately absent — see POST above.

        // Ownership is part of the FILTER, not a check after the fact: a
        // manager must not be able to edit another pharmacy's supplier by
        // guessing an id.
        const supplier = await Supplier.findOneAndUpdate(
            { _id: req.params.id, pharmacistId: req.user.id },
            updates,
            { new: true, runValidators: true }
        );
        if (!supplier) return res.status(404).json({ success: false, message: 'Supplier not found' });

        res.json({ success: true, data: supplier, message: 'Supplier updated successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update supplier' });
    }
});

// ─── PURCHASE ORDERS ──────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/purchases/purchase-orders:
 *   get:
 *     summary: List purchase orders with supplier and line items
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Purchase orders for this pharmacy }
 */
router.get('/purchase-orders', async (req, res) => {
    try {
        const filter = { pharmacistId: req.user.id };
        const supplierId = asString(req.query.supplierId);
        if (supplierId && isObjectId(supplierId)) filter.supplierId = supplierId;

        const orders = await PurchaseOrder.find(filter)
            .populate('supplierId', 'name phone')
            .sort({ createdAt: -1 })
            .lean();

        // One query for every line across every PO, then grouped in memory —
        // not a per-order query inside a loop, which would be N+1.
        const items = await PurchaseOrderItem.find({
            purchaseOrderId: { $in: orders.map((o) => o._id) },
        }).lean();

        const itemsByOrder = new Map();
        for (const item of items) {
            const key = String(item.purchaseOrderId);
            if (!itemsByOrder.has(key)) itemsByOrder.set(key, []);
            itemsByOrder.get(key).push(item);
        }

        res.json({
            success: true,
            count: orders.length,
            data: orders.map((o) => ({ ...o, items: itemsByOrder.get(String(o._id)) || [] })),
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch purchase orders' });
    }
});

/**
 * @swagger
 * /api/purchases/purchase-orders/{id}:
 *   get:
 *     summary: One purchase order with its lines and the batches received against them
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Purchase order detail }
 *       404: { description: Purchase order not found }
 */
router.get('/purchase-orders/:id', async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Purchase order not found' });
        }

        const order = await PurchaseOrder.findOne({ _id: req.params.id, pharmacistId: req.user.id })
            .populate('supplierId', 'name phone email address paymentTerms currentBalance')
            .lean();
        if (!order) return res.status(404).json({ success: false, message: 'Purchase order not found' });

        const items = await PurchaseOrderItem.find({ purchaseOrderId: order._id })
            .populate('medicineId', 'name strength unitsPerStrip')
            .lean();

        const batches = await MedicineBatch.find({
            purchaseOrderItemId: { $in: items.map((i) => i._id) },
        }).sort({ receivedAt: 1 }).lean();

        const batchesByItem = new Map();
        for (const batch of batches) {
            const key = String(batch.purchaseOrderItemId);
            if (!batchesByItem.has(key)) batchesByItem.set(key, []);
            batchesByItem.get(key).push(batch);
        }

        res.json({
            success: true,
            data: {
                ...order,
                items: items.map((i) => ({ ...i, batches: batchesByItem.get(String(i._id)) || [] })),
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch purchase order' });
    }
});

/**
 * @swagger
 * /api/purchases/purchase-orders:
 *   post:
 *     summary: Raise a purchase order
 *     description: >
 *       Creates the order and its lines. Moves NO stock and creates NO
 *       MedicineBatch — an ordered item is not an owned item. Stock and the
 *       supplier balance change only on receive.
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Purchase order created }
 *       400: { description: Validation error }
 *       404: { description: Supplier not found }
 */
router.post('/purchase-orders', requireSubscription, async (req, res) => {
    const session = await mongoose.startSession();
    try {
        const { supplierId, items } = req.body;

        if (!isObjectId(supplierId)) {
            return res.status(400).json({ success: false, message: 'A supplier must be selected' });
        }
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'A purchase order needs at least one item' });
        }
        if (items.length > 200) {
            return res.status(400).json({ success: false, message: 'A purchase order can hold at most 200 lines' });
        }

        const supplier = await Supplier.findOne({ _id: supplierId, pharmacistId: req.user.id });
        if (!supplier) return res.status(404).json({ success: false, message: 'Supplier not found' });

        const status = ['draft', 'sent'].includes(asString(req.body.status)) ? req.body.status : 'draft';
        const expectedDeliveryDate = toDate(req.body.expectedDeliveryDate);

        // Validate and normalise every line BEFORE opening the transaction, so
        // a bad request is a plain 400 rather than an aborted transaction.
        const normalized = [];
        for (const raw of items) {
            const medicineName = asString(raw.medicineName)?.trim();
            if (!medicineName) {
                return res.status(400).json({ success: false, message: 'Every line needs a medicine name' });
            }
            const quantityOrdered = toInt(raw.quantityOrdered, 1);
            if (quantityOrdered === null) {
                return res.status(400).json({ success: false, message: `${medicineName}: quantity ordered must be a whole number of at least 1` });
            }
            const unitCost = toMoney(raw.unitCost, null);
            if (unitCost === null) {
                return res.status(400).json({ success: false, message: `${medicineName}: unit cost must be zero or more` });
            }
            const discountPercent = toMoney(raw.discountPercent, 0);
            if (discountPercent === null || discountPercent > 100) {
                return res.status(400).json({ success: false, message: `${medicineName}: discount must be between 0 and 100 percent` });
            }
            const freightCost = toMoney(raw.freightCost, 0);
            if (freightCost === null) {
                return res.status(400).json({ success: false, message: `${medicineName}: freight cost must be zero or more` });
            }

            // A line may name a medicine that isn't stocked yet, but if it DOES
            // claim one, that medicine must genuinely belong to this pharmacy.
            //
            // ─── Batch F2 — which unit this line is raised in ────────────────
            // Snapshotted onto the line now, at the same moment the medicine
            // link is validated: see PurchaseOrderItem.unit/factorFromBase.
            let medicineId = null;
            let unit = asString(raw.unit)?.trim() || 'Strip';
            let factorFromBase = toInt(raw.factorFromBase, 1) || 1;
            // Set only when this line introduces a unit its medicine has
            // never been ordered in before — queued here, written to
            // Medicine.packLevels inside the transaction below, once every
            // line has passed validation.
            let newPackLevel = null;
            if (raw.medicineId) {
                if (!isObjectId(raw.medicineId)) {
                    return res.status(400).json({ success: false, message: `${medicineName}: invalid medicine reference` });
                }
                const owned = await Medicine.findOne({ _id: raw.medicineId, pharmacistId: req.user.id })
                    .select('packLevels baseUnit dosageForm packSize unitsPerStrip price stripPrice loosePrice');
                if (!owned) {
                    return res.status(404).json({ success: false, message: `${medicineName}: medicine not found in your inventory` });
                }
                medicineId = raw.medicineId;

                // Linked to real inventory. A unit already on this medicine's
                // own packLevels is used exactly as stored — factorFromBase
                // and its selling price are NOT retaken from this request, so
                // a supplier-cost screen can never silently overwrite what
                // customers are charged.
                const levels = effectivePackLevels(owned);
                const existingLevel = levels.find((l) => l.unitName === unit);
                if (existingLevel) {
                    unit = existingLevel.unitName;
                    factorFromBase = existingLevel.factorFromBase;
                } else if (asString(raw.unit)) {
                    // A genuinely new unit for this medicine — "+ Add a new
                    // unit" on the PO screen. The pharmacist has the supplier
                    // invoice's conversion factor in hand right now, which is
                    // exactly why this is asked here rather than at Add
                    // Medicine time. The SELLING price is asked separately
                    // (sellPrice) — a PO only ever tells us what the pharmacy
                    // pays, never what it charges its own customers.
                    factorFromBase = toInt(raw.factorFromBase, null);
                    if (factorFromBase === null || factorFromBase < 1) {
                        return res.status(400).json({
                            success: false,
                            message: `${medicineName}: enter how many ${owned.baseUnit || 'base units'} make up one ${unit}`,
                        });
                    }
                    const sellPrice = toMoney(raw.sellPrice, null);
                    if (sellPrice === null || sellPrice <= 0) {
                        return res.status(400).json({
                            success: false,
                            message: `${medicineName}: enter what you charge customers for one ${unit}`,
                        });
                    }
                    newPackLevel = {
                        unitName: unit,
                        factorFromBase,
                        price: sellPrice,
                        isPurchaseUnit: true,
                        isSellingUnit: true,
                    };
                } else {
                    // No unit named at all: default to the level marked for
                    // purchasing, or the medicine's own base level.
                    const level = levels.find((l) => l.isPurchaseUnit) || levels[0];
                    unit = level.unitName;
                    factorFromBase = level.factorFromBase;
                }
            }
            // Unlinked (not yet in inventory): the manager names the unit and
            // its factor by hand — there is no catalogue data yet to check it
            // against. Defaults to 'Strip'/1, i.e. "the unit and the base unit
            // are the same", which is exactly true until this line is linked
            // to a real medicine on receipt and the medicine's own catalogue
            // data takes over.

            normalized.push({
                medicineId,
                medicineName,
                genericName: asString(raw.genericName)?.trim() || '',
                quantityOrdered,
                unitCost,
                discountPercent,
                freightCost,
                unit,
                factorFromBase,
                newPackLevel,
            });
        }

        // Quoted value at order time: discounted unit cost x quantity, plus the
        // line's freight. Not the landed cost — that isn't knowable yet (see
        // PurchaseOrderItem.landedCostPerUnit).
        const totalCost = normalized.reduce(
            (sum, i) => sum + (i.unitCost * (1 - i.discountPercent / 100) * i.quantityOrdered) + i.freightCost,
            0
        );

        let created;
        // The order and its lines are one document in the user's mind; a PO
        // that saved without its lines would be unusable and invisible to fix.
        await session.withTransaction(async () => {
            const [order] = await PurchaseOrder.create([{
                supplierId,
                pharmacistId: req.user.id,
                status,
                orderDate: new Date(),
                expectedDeliveryDate,
                totalCost,
                notes: asString(req.body.notes)?.trim() || '',
            }], { session });

            // `ordered: true` is mandatory, not stylistic: Mongoose refuses
            // create() with a session and more than one document without it
            // ("Cannot call `create()` with a session and multiple documents
            // unless `ordered: true` is set"), because an unordered insert can
            // partially succeed, which is exactly what a transaction must not
            // do. A one-line order slips through without it, so this only shows
            // up on a PO with two or more lines — i.e. almost every real one.
            await PurchaseOrderItem.create(
                normalized.map((i) => ({ ...i, purchaseOrderId: order._id })),
                { session, ordered: true }
            );

            // ─── Write the new unit back onto the medicine's own packLevels ──
            // Only for a line that introduced one (newPackLevel set above).
            // Loaded and saved as a real document rather than an updateOne —
            // Medicine's anchor-rule validation (exactly one level at
            // factorFromBase 1, strictly increasing, no repeated names) is a
            // pre('validate') document hook and does not run on a query-level
            // update, so this is the only way it's actually enforced here.
            // Grouped by medicine first: two lines on the same PO introducing
            // the same new unit for the same medicine must not push it twice.
            const newLevelsByMedicine = new Map();
            for (const item of normalized) {
                if (!item.newPackLevel) continue;
                const key = String(item.medicineId);
                if (!newLevelsByMedicine.has(key)) newLevelsByMedicine.set(key, []);
                const existing = newLevelsByMedicine.get(key);
                if (!existing.some((l) => l.unitName === item.newPackLevel.unitName)) {
                    existing.push(item.newPackLevel);
                }
            }
            for (const [medicineId, levelsToAdd] of newLevelsByMedicine) {
                const med = await Medicine.findOne({ _id: medicineId, pharmacistId: req.user.id }).session(session);
                if (!med) continue; // validated above; only unreachable if deleted mid-request
                for (const level of levelsToAdd) {
                    if (med.packLevels.some((l) => l.unitName === level.unitName)) continue;
                    med.packLevels.push(level);
                }
                med.packLevels.sort((a, b) => a.factorFromBase - b.factorFromBase);
                await med.save({ session });
            }

            created = order;
        });

        res.status(201).json({ success: true, data: created, message: `Purchase order ${created.poNumber} created` });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to create purchase order' });
    } finally {
        await session.endSession();
    }
});

/**
 * @swagger
 * /api/purchases/purchase-orders/{id}/receive:
 *   put:
 *     summary: Goods Receipt Note — record what physically arrived
 *     description: >
 *       For each line received: stamps the landed cost, creates a MedicineBatch
 *       for the lot, increases the medicine's stock, and increases what the
 *       pharmacy owes the supplier. All of it inside one transaction, so a
 *       failure on any line leaves the entire receipt unrecorded rather than
 *       half-applied.
 *     tags: [Purchases]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Goods received }
 *       400: { description: Validation error }
 *       404: { description: Purchase order not found }
 *       409: { description: Purchase order is not in a receivable state }
 */
router.put('/purchase-orders/:id/receive', requireSubscription, async (req, res) => {
    const session = await mongoose.startSession();
    try {
        if (!isObjectId(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Purchase order not found' });
        }
        const { items } = req.body;
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Nothing to receive' });
        }

        const order = await PurchaseOrder.findOne({ _id: req.params.id, pharmacistId: req.user.id });
        if (!order) return res.status(404).json({ success: false, message: 'Purchase order not found' });
        if (!['sent', 'partial'].includes(order.status)) {
            return res.status(409).json({
                success: false,
                message: order.status === 'draft'
                    ? 'Send this purchase order to the supplier before receiving against it.'
                    : `This purchase order is already ${order.status} and cannot receive more stock.`,
            });
        }

        const orderItems = await PurchaseOrderItem.find({ purchaseOrderId: order._id });
        const itemsById = new Map(orderItems.map((i) => [String(i._id), i]));

        // ─── Validate the whole receipt before writing any of it ─────────────
        // Everything that can be rejected is rejected here, outside the
        // transaction: an aborted transaction is far more expensive than a
        // plain 400, and the error messages are clearer when they aren't
        // unwinding writes.
        const planned = [];
        const seen = new Set();
        for (const raw of items) {
            const itemId = asString(raw.itemId);
            if (!itemId || !itemsById.has(itemId)) {
                return res.status(400).json({ success: false, message: 'This receipt references a line that is not on this purchase order' });
            }
            if (seen.has(itemId)) {
                return res.status(400).json({ success: false, message: 'The same line appears twice in this receipt' });
            }
            seen.add(itemId);

            const poItem = itemsById.get(itemId);
            const quantityReceived = toInt(raw.quantityReceived, 0);
            if (quantityReceived === null) {
                return res.status(400).json({ success: false, message: `${poItem.medicineName}: received quantity must be a whole number, zero or more` });
            }
            // Zero means "nothing arrived for this line today" — a normal entry
            // on a partial delivery. Skipped entirely: no lot, no stock
            // movement, no cost, and crucially no division by zero in the
            // landed-cost formula.
            if (quantityReceived === 0) continue;

            const outstanding = poItem.quantityOrdered - poItem.quantityReceived;
            if (quantityReceived > outstanding) {
                return res.status(400).json({
                    success: false,
                    message: `${poItem.medicineName}: only ${outstanding} of ${poItem.quantityOrdered} left to receive, but ${quantityReceived} was entered.`,
                });
            }

            // A line ordered for something not yet stocked must be pointed at a
            // real Medicine before its stock can land. The receive form asks
            // for that link and sends it here, where it is persisted onto the
            // line as part of the same transaction.
            //
            // Deliberately never auto-created: a Medicine needs a selling
            // price, a storefront category and a prescription flag, all of
            // which are manager decisions and all of which are visible to
            // customers if guessed wrong.
            let medicineId = poItem.medicineId;
            if (!medicineId) {
                const supplied = asString(raw.medicineId);
                if (supplied && isObjectId(supplied)) medicineId = supplied;
            }
            if (!medicineId) {
                return res.status(400).json({
                    success: false,
                    message: `${poItem.medicineName} is not linked to a medicine in your inventory. Choose the medicine it should stock into, or add it under Medicines first.`,
                    code: 'UNLINKED_ITEM',
                    itemId,
                });
            }

            const expiryDate = toDate(raw.expiryDate);
            if (!expiryDate) {
                return res.status(400).json({ success: false, message: `${poItem.medicineName}: a valid expiry date is required for the batch received` });
            }
            const batchNumber = asString(raw.batchNumber)?.trim() || '';
            if (!batchNumber) {
                return res.status(400).json({ success: false, message: `${poItem.medicineName}: a batch number is required for the stock received` });
            }

            // ─── Batch F2 — this line's own unit converts to base units ──────
            // quantityReceived above stays in the PO line's own unit (a Box, a
            // Strip — whatever the invoice said and PurchaseOrderItem.unit
            // snapshotted). What actually lands on MedicineBatch and on
            // Medicine.stockInBase is that quantity times the line's own
            // factorFromBase. The landed-cost formula stays in the PO's unit
            // terms (a Box genuinely costs unitCost per Box) and is divided
            // down to a per-base-unit figure only at the very end, since that
            // is the unit MedicineBatch.landedCostPerUnit and Batch B2's
            // profit analytics both expect.
            const factorFromBase = Math.max(1, Number(poItem.factorFromBase) || 1);
            const landedCostPerPoUnit = calcLandedCost(
                poItem.unitCost,
                poItem.discountPercent,
                poItem.freightCost,
                quantityReceived
            );

            planned.push({
                poItem,
                medicineId,
                // True only when this receipt is the thing that linked the
                // line, so the update below writes medicineId just once.
                linkingNow: !poItem.medicineId,
                quantityReceived,
                receivedBaseUnits: quantityReceived * factorFromBase,
                batchNumber,
                expiryDate,
                landedCostPerPoUnit,
                landedCostPerBaseUnit: landedCostPerPoUnit / factorFromBase,
            });
        }

        if (planned.length === 0) {
            return res.status(400).json({ success: false, message: 'Enter a received quantity for at least one line' });
        }

        // Every line must point at a medicine this pharmacy still owns. Checked
        // here rather than trusting the id stored on the PO line, because a
        // medicine can be deleted between raising an order and receiving it.
        const medicineIds = [...new Set(planned.map((p) => String(p.medicineId)))];
        const medicines = await Medicine.find({ _id: { $in: medicineIds }, pharmacistId: req.user.id })
            .select('_id name unitsPerStrip stockInBase stockInStrips stockLoose stockQuantity');
        const medById = new Map(medicines.map((m) => [m._id.toString(), m]));
        const missing = planned.find((p) => !medById.has(String(p.medicineId)));
        if (missing) {
            return res.status(404).json({
                success: false,
                message: `${missing.poItem.medicineName} no longer exists in your inventory, so stock cannot be received against it.`,
            });
        }

        let summary;
        // ─── One transaction across all five collections ─────────────────────
        // Deliberately a real transaction, not the compensating-rollback
        // pattern routes/cashier.js /sale uses. That endpoint touches a single
        // collection with reversible $inc arithmetic, so undoing it is exact.
        // A goods receipt spans PurchaseOrderItem, MedicineBatch, Medicine,
        // Supplier and PurchaseOrder, and CREATES documents — a compensating
        // undo would have to delete lots it had already made visible, and any
        // reader in between (including Batch D's FEFO lookups) would see a
        // half-received delivery. The deployment is an Atlas replica set, so
        // multi-document transactions are available.
        await session.withTransaction(async () => {
            let balanceDelta = 0;

            // Backfills stockInBase for any medicine in this receipt whose
            // legacy strip/loose fields have drifted from it — chiefly one F1
            // could not derive a base unit for (Suprax). See baseUnits.js.
            // Cheap and idempotent; a medicine already in sync costs one
            // no-op query.
            await syncBaseStockFromLegacy(Medicine, medicineIds, session);

            for (const p of planned) {
                const {
                    poItem, medicineId, linkingNow, quantityReceived, receivedBaseUnits,
                    batchNumber, expiryDate, landedCostPerPoUnit, landedCostPerBaseUnit,
                } = p;

                // (c) The lot itself — the permanent cost and expiry record,
                // in base units. `baseUnitsConverted: true` because this row
                // is created in base units directly — see the note on the
                // field in MedicineBatch.js and the guard this adds to
                // scripts/migrateToBaseUnits.js.
                await MedicineBatch.create([{
                    medicineId,
                    pharmacistId: req.user.id,
                    purchaseOrderItemId: poItem._id,
                    batchNumber,
                    expiryDate,
                    quantityReceived: receivedBaseUnits,
                    quantityRemaining: receivedBaseUnits,
                    landedCostPerUnit: landedCostPerBaseUnit,
                    baseUnitsConverted: true,
                    receivedAt: new Date(),
                }], { session });

                // (a) + (b) The line: running received total, status, landed
                // cost — all still in the PO line's OWN unit (Box/Strip/
                // whatever it was raised in), matching quantityOrdered.
                const newReceived = poItem.quantityReceived + quantityReceived;
                await PurchaseOrderItem.updateOne(
                    { _id: poItem._id },
                    {
                        $set: {
                            quantityReceived: newReceived,
                            status: newReceived >= poItem.quantityOrdered ? 'received' : 'partial',
                            landedCostPerUnit: landedCostPerPoUnit,
                            ...(linkingNow ? { medicineId } : {}),
                        },
                    },
                    { session }
                );

                // (d) Stock — in BASE UNITS now. stockInBase is the arrival
                // (already converted above); stockInStrips/stockLoose/
                // stockQuantity are then DERIVED from it in a second $set
                // stage, so every existing reader (the storefront, CEO
                // dashboards, low-stock alerts) keeps seeing a correct number
                // without waiting for F3's cutover. expiryDate/batchNumber
                // stay conservative earliest-wins, unchanged from before.
                //
                // Aggregation-pipeline stages run in order, so the second
                // stage's `$stockInBase` reads the value the first stage just
                // wrote — unlike a single $set, where sibling fields cannot
                // see each other's new values.
                await Medicine.updateOne(
                    { _id: medicineId, pharmacistId: req.user.id },
                    [
                        {
                            $set: {
                                stockInBase: { $add: [{ $ifNull: ['$stockInBase', 0] }, receivedBaseUnits] },
                                batchNumber: {
                                    $cond: [
                                        { $lt: [expiryDate, { $ifNull: ['$expiryDate', expiryDate] }] },
                                        batchNumber,
                                        { $ifNull: ['$batchNumber', batchNumber] },
                                    ],
                                },
                                expiryDate: { $min: [{ $ifNull: ['$expiryDate', expiryDate] }, expiryDate] },
                            },
                        },
                        {
                            $set: {
                                stockInStrips: { $floor: { $divide: ['$stockInBase', { $ifNull: ['$unitsPerStrip', 1] }] } },
                                stockLoose: { $mod: ['$stockInBase', { $ifNull: ['$unitsPerStrip', 1] }] },
                                stockQuantity: '$stockInBase',
                            },
                        },
                    ],
                    { session }
                );

                balanceDelta += quantityReceived * landedCostPerPoUnit;
            }

            // (e) What we now owe. One write for the whole receipt rather than
            // one per line.
            await Supplier.updateOne(
                { _id: order.supplierId, pharmacistId: req.user.id },
                { $inc: { currentBalance: balanceDelta } },
                { session }
            );

            // The order's own status, derived from the lines as they now stand.
            const receivedById = new Map(planned.map((p) => [String(p.poItem._id), p.quantityReceived]));
            const allComplete = orderItems.every((i) => {
                const total = i.quantityReceived + (receivedById.get(String(i._id)) || 0);
                return total >= i.quantityOrdered;
            });

            await PurchaseOrder.updateOne(
                { _id: order._id },
                {
                    $set: {
                        status: allComplete ? 'received' : 'partial',
                        // Only when the last outstanding line lands, so it
                        // means "completed on", not "first delivery on".
                        ...(allComplete ? { receivedDate: new Date() } : {}),
                    },
                },
                { session }
            );

            summary = {
                linesReceived: planned.length,
                unitsReceived: planned.reduce((sum, p) => sum + p.quantityReceived, 0),
                supplierBalanceIncrease: balanceDelta,
                status: allComplete ? 'received' : 'partial',
            };
        });

        res.json({
            success: true,
            data: summary,
            message: summary.status === 'received'
                ? `Purchase order ${order.poNumber} fully received.`
                : `Partial receipt recorded against ${order.poNumber}.`,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to record the goods receipt' });
    } finally {
        await session.endSession();
    }
});

export default router;

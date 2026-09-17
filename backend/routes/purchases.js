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
            let medicineId = null;
            if (raw.medicineId) {
                if (!isObjectId(raw.medicineId)) {
                    return res.status(400).json({ success: false, message: `${medicineName}: invalid medicine reference` });
                }
                const owned = await Medicine.exists({ _id: raw.medicineId, pharmacistId: req.user.id });
                if (!owned) {
                    return res.status(404).json({ success: false, message: `${medicineName}: medicine not found in your inventory` });
                }
                medicineId = raw.medicineId;
            }

            normalized.push({
                medicineId,
                medicineName,
                genericName: asString(raw.genericName)?.trim() || '',
                quantityOrdered,
                unitCost,
                discountPercent,
                freightCost,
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

            planned.push({
                poItem,
                medicineId,
                // True only when this receipt is the thing that linked the
                // line, so the update below writes medicineId just once.
                linkingNow: !poItem.medicineId,
                quantityReceived,
                batchNumber,
                expiryDate,
                landedCostPerUnit: calcLandedCost(
                    poItem.unitCost,
                    poItem.discountPercent,
                    poItem.freightCost,
                    quantityReceived
                ),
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
            .select('_id name unitsPerStrip');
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

            for (const p of planned) {
                const { poItem, medicineId, linkingNow, quantityReceived, batchNumber, expiryDate, landedCostPerUnit } = p;

                // (c) The lot itself — the permanent cost and expiry record.
                await MedicineBatch.create([{
                    medicineId,
                    pharmacistId: req.user.id,
                    purchaseOrderItemId: poItem._id,
                    batchNumber,
                    expiryDate,
                    quantityReceived,
                    quantityRemaining: quantityReceived,
                    landedCostPerUnit,
                    receivedAt: new Date(),
                }], { session });

                // (a) + (b) The line: running received total, status, landed cost.
                const newReceived = poItem.quantityReceived + quantityReceived;
                await PurchaseOrderItem.updateOne(
                    { _id: poItem._id },
                    {
                        $set: {
                            quantityReceived: newReceived,
                            status: newReceived >= poItem.quantityOrdered ? 'received' : 'partial',
                            landedCostPerUnit,
                            ...(linkingNow ? { medicineId } : {}),
                        },
                    },
                    { session }
                );

                // (d) Stock. Purchase receipts arrive as whole strips — a
                // distributor ships sealed packs, never loose tablets — so
                // quantityReceived increments stockInStrips.
                //
                // An aggregation-pipeline update so three related fields move
                // consistently in one atomic write:
                //   - stockInStrips: the actual arrival
                //   - stockQuantity: Batch A's synced mirror
                //     (stockInStrips * unitsPerStrip + stockLoose). The
                //     storefront, the CEO dashboards and every low-stock alert
                //     still read this field directly; incrementing strips
                //     without it would leave all of them showing pre-delivery
                //     stock.
                //   - expiryDate/batchNumber: conservative earliest-wins, per
                //     the decision taken with the user. $min never lets the
                //     medicine-level date move LATER, so receiving a fresh lot
                //     can never make customerExpiryCutoff() (which filters
                //     every public storefront query) more optimistic than the
                //     oldest stock genuinely on the shelf. batchNumber follows
                //     only when this lot actually becomes the earliest.
                //
                // Note every expression reads the document's ORIGINAL values —
                // fields written in the same $set stage are not visible to each
                // other — hence stockQuantity re-derives from the pre-update
                // stockInStrips plus this receipt rather than reading the new
                // value back.
                await Medicine.updateOne(
                    { _id: medicineId, pharmacistId: req.user.id },
                    [{
                        $set: {
                            stockInStrips: { $add: [{ $ifNull: ['$stockInStrips', 0] }, quantityReceived] },
                            stockQuantity: {
                                $add: [
                                    {
                                        $multiply: [
                                            { $add: [{ $ifNull: ['$stockInStrips', 0] }, quantityReceived] },
                                            { $ifNull: ['$unitsPerStrip', 1] },
                                        ],
                                    },
                                    { $ifNull: ['$stockLoose', 0] },
                                ],
                            },
                            batchNumber: {
                                $cond: [
                                    { $lt: [expiryDate, { $ifNull: ['$expiryDate', expiryDate] }] },
                                    batchNumber,
                                    { $ifNull: ['$batchNumber', batchNumber] },
                                ],
                            },
                            expiryDate: { $min: [{ $ifNull: ['$expiryDate', expiryDate] }, expiryDate] },
                        },
                    }],
                    { session }
                );

                balanceDelta += quantityReceived * landedCostPerUnit;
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

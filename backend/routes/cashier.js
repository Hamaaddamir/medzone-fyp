import express from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Shift from '../models/Shift.js';
import PendingCostSnapshot from '../models/PendingCostSnapshot.js';
import MedicineBatch from '../models/MedicineBatch.js';
import ControlledDrugLog, { normalizeCnic } from '../models/ControlledDrugLog.js';
import Customer from '../models/Customer.js';
import CreditOverrideLog from '../models/CreditOverrideLog.js';
import { asString } from '../utils/sanitize.js';
import { normalizeLegacyStock } from '../utils/medicinePricing.js';
import { protect, cashierOnly } from '../middleware/auth.js';
import { emitTo } from '../socket.js';
import { notifyUser, notifyBranch } from '../utils/notify.js';
import { startDispatch } from '../utils/dispatch.js';
import { isValidStripLooseQty } from '../utils/stripLooseConversion.js';
import { syncBaseStockFromLegacy, effectivePackLevels } from '../utils/baseUnits.js';
import MissedSale from '../models/MissedSale.js';
import { resolveLineUnits, deductAndConsume, StockRefused } from '../utils/saleConsumption.js';

const router = express.Router();

// A cashier holding an assigned delivery/pickup order must finish it before
// ringing up anything else — this is what makes it impossible to end up with
// a walk-in "duplicate" of a delivery order that was really just re-added to
// the till cart and rung up separately.
// A cashier packs one assigned order at a time. 'Preparing' is the only state
// that counts as "in my hands" — Assigned has not been started, and Ready has
// been handed to the manager.
//
// This used to gate the POS till instead, which had the workflow backwards: the
// cashier needs the till DURING preparation (receipts, lookups), and marking an
// order Ready is what ends their part in it. Locking the till from the moment
// they pressed "Start Preparing" left them unable to do the very job the lock
// was waiting on. The constraint belongs on starting a SECOND order, not on
// selling.
const CASHIER_IN_HAND_STATUSES = ['Preparing'];

// Group by medicine id and sum quantity, so two cart lines for the same
// medicine (or an order's items in any order) compare correctly regardless
// of how many rows they were split across.
const summarizeItems = (items) => {
    const totals = new Map();
    for (const item of items || []) {
        const id = String(item.medicineId?._id || item.medicineId || '');
        if (!id) continue;
        const qty = Number(item.quantity) || 0;
        totals.set(id, (totals.get(id) || 0) + qty);
    }
    return totals;
};

// True only if both sides name exactly the same medicines in exactly the
// same summed quantities — extra items, missing items, and any quantity
// mismatch all fail this.
const itemsExactlyMatch = (cartItems, orderItems) => {
    const cart = summarizeItems(cartItems);
    const order = summarizeItems(orderItems);
    if (cart.size !== order.size) return false;
    for (const [id, qty] of cart) {
        if (order.get(id) !== qty) return false;
    }
    return true;
};

/**
 * Move a Preparing order to Ready and tell everyone who needs to know.
 *
 * Shared by the explicit "Mark as Ready" button and by completing the sale at
 * the till, so there is exactly one definition of what "ready" means — the
 * status the pickup flow uses, the manager's notification, and the customer's
 * collect-now push all stay in step rather than drifting between two callers.
 *
 * @param {object} order   a Preparing order, already scoped to this cashier
 * @param {object} cashier req.user
 * @returns {Promise<object>} the saved order
 */
const markOrderReady = async (order, cashier) => {
    // A pickup order is never dispatched — it waits at the counter instead.
    const isPickup = order.orderType === 'pickup';
    order.orderStatus = isPickup ? 'ready_for_pickup' : 'Ready';
    await order.save();

    // Batch H1: a delivery order is offered to nearby riders as soon as it is
    // Ready. A failed broadcast must not undo the cashier's hand-off — the
    // manager's Assign Rider still works on a Ready order.
    if (!isPickup) {
        try {
            await startDispatch(order);
        } catch (error) {
            console.error(`Failed to start dispatch for order ${order._id}: ${error.message}`);
        }
    }

    // Notify the manager of this branch that the order is ready.
    // Addressed by pharmacistId like every other emit in the codebase.
    // branchId is optional on the schema and is only set by PUT
    // /orders/:id/assign, so an order that reached here another way emitted
    // to the literal room "pharmacy_undefined" and was never delivered.
    emitTo(`pharmacy_${order.pharmacistId}`, 'order_ready', {
        orderId: order._id,
        cashierName: cashier.name,
    });

    await notifyBranch(order.pharmacistId, {
        type: 'order_ready',
        title: isPickup ? 'Order Ready for Pickup' : 'Order Ready',
        body: `${cashier.name} marked order ${order.orderId} as ${isPickup ? 'ready for pickup' : 'ready'}.`,
        relatedId: order._id,
    });

    // Pickup only: tell the customer to come and collect.
    if (isPickup) {
        emitTo(`user_${order.customerId}`, 'pickup_ready', {
            orderId: order._id,
            orderIdDisplay: order.orderId || order._id,
            pickupAddress: order.pickupAddress,
        });
        emitTo(`user_${order.customerId}`, 'order_update', {
            orderId: order._id,
            status: order.orderStatus,
        });

        await notifyUser({
            userId: order.customerId,
            type: 'order_ready_for_pickup',
            title: 'Order Ready for Pickup',
            body: `Your pickup order ${order.orderId} is ready! Collect it from ${order.pickupAddress || 'the pharmacy counter'}.`,
            relatedId: order._id,
        });
    }

    return order;
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Write the controlled-drug register rows for an assigned order being packed.
 *
 * Idempotent per (order, medicine): packing is retried when a later step fails,
 * and a duplicate row would double-count what was dispensed. Verified by reading
 * the rows back before returning; throws if any is missing, so the caller can
 * refuse to mark the order ready.
 */
const writePackingRegister = async (order, controlledLines, info, managerId, cashierId) => {
    const medIds = controlledLines.map((l) => l.medicineId);
    const existing = new Set(
        (await ControlledDrugLog.find({ orderId: order._id, medicineId: { $in: medIds } }).select('medicineId').lean())
            .map((r) => String(r.medicineId))
    );

    const rows = [];
    for (const line of controlledLines) {
        if (existing.has(String(line.medicineId))) continue;
        // The lot recorded against this order line when it was placed. Empty for
        // legacy stock with no lot record — recorded honestly as unknown.
        const orderLine = (order.items || []).find((i) => String(i.medicineId?._id || i.medicineId) === String(line.medicineId));
        const lotId = orderLine?.batchConsumption?.[0]?.medicineBatchId;
        const lot = lotId ? await MedicineBatch.findById(lotId).select('batchNumber').lean() : null;
        rows.push({
            medicineId: line.medicineId,
            medicineName: line.name,
            batchNumber: lot?.batchNumber || '',
            quantitySold: line.quantity,
            patientName: info.patientName,
            patientCNIC: info.patientCNIC,
            prescriptionRefNumber: info.prescriptionRefNumber,
            doctorName: info.doctorName,
            doctorPMDC: info.doctorPMDC,
            sellingPharmacistId: managerId,
            cashierId,
            orderId: order._id,
            soldAt: new Date(),
        });
    }
    if (rows.length > 0) await ControlledDrugLog.create(rows, { ordered: true });

    const saved = await ControlledDrugLog.countDocuments({ orderId: order._id, medicineId: { $in: medIds } });
    if (saved < controlledLines.length) {
        throw new Error(`expected ${controlledLines.length} register rows, found ${saved}`);
    }
};

// Keep the first `keep` units of a line's lot draw (FEFO order), dropping the rest.
const trimLots = (lots, keep) => {
    let left = keep;
    const out = [];
    for (const lot of lots || []) {
        const q = Math.min(lot.quantityConsumed || 0, left);
        if (q > 0) out.push({ medicineBatchId: lot.medicineBatchId, quantityConsumed: q, costAtSale: lot.costAtSale });
        left -= q;
    }
    return out;
};

/**
 * Take the units a cashier could not find off an order they are packing.
 *
 * Each affected line keeps the quantity actually fulfilled (the line is dropped
 * if none), with its price, cost and lot draw scaled to match, and the order
 * total comes down by the value lost. Stock is deliberately NOT put back: it was
 * deducted when the customer ordered and the units are not physically there, so
 * returning them would invent shelf stock. Mutates the order; the caller saves.
 *
 * @returns {Promise<Array<{medicineId: string, name: string, quantity: number, value: number}>>}
 */
const applyShortfall = async (order, shortfallByMed, cashier) => {
    const meds = new Map(
        (await Medicine.find({ _id: { $in: [...shortfallByMed.keys()] } })
            .select('unitsPerStrip baseUnit packLevels dosageForm packSize price stripPrice loosePrice'))
            .map((m) => [m._id.toString(), m])
    );
    const remaining = new Map(shortfallByMed);
    const records = [];
    const nextItems = [];
    let lostValue = 0;

    for (const item of order.items) {
        const id = String(item.medicineId?._id || item.medicineId || '');
        const cut = Math.min(remaining.get(id) || 0, item.quantity);
        if (cut <= 0) {
            nextItems.push(item);
            continue;
        }
        remaining.set(id, (remaining.get(id) || 0) - cut);

        const value = round2((item.totalPrice * cut) / item.quantity);
        lostValue += value;
        records.push({ medicineId: id, name: item.name, quantity: cut, value });

        const keep = item.quantity - cut;
        if (keep === 0) continue; // nothing of this line was supplied

        const med = meds.get(id);
        const unitsPerStrip = med?.unitsPerStrip || 1;
        const baseName = med ? effectivePackLevels(med).find((l) => l.factorFromBase === 1)?.unitName : null;
        const plain = item.toObject();
        nextItems.push({
            ...plain,
            quantity: keep,
            totalPrice: round2((item.totalPrice * keep) / item.quantity),
            cogs: round2(((item.cogs || 0) * keep) / item.quantity),
            stripQty: Math.floor(keep / unitsPerStrip),
            looseQty: keep % unitsPerStrip,
            unitsSold: baseName ? [{ unitName: baseName, quantity: keep }] : plain.unitsSold,
            batchConsumption: trimLots(plain.batchConsumption, keep),
            shortfallQty: (item.shortfallQty || 0) + cut,
        });
    }

    order.items = nextItems;
    order.totalAmount = round2(Math.max(0, order.totalAmount - lostValue));
    if (order.subtotal > 0) order.subtotal = round2(Math.max(0, order.subtotal - lostValue));
    order.shortfall = {
        amount: round2(lostValue),
        items: records,
        // Paid in advance means the customer is owed this back. No automatic
        // refund exists — the manager is told and settles it.
        refundDue: order.paymentStatus === 'Paid',
        recordedAt: new Date(),
        recordedBy: cashier.id,
    };
    return records;
};

/**
 * After a shortfall order has been saved: log each miss as a MissedSale (linked
 * to the order, so demand reports see it), tell the customer what they will not
 * receive, and tell the manager — flagging a refund when the order was prepaid.
 */
const recordShortfall = async (order, records, cashier) => {
    try {
        await MissedSale.insertMany(records.map((r) => ({
            medicineName: r.name,
            medicineId: r.medicineId,
            requestedQty: r.quantity,
            reason: 'out_of_stock',
            pharmacistId: order.pharmacistId,
            loggedBy: cashier.id,
            orderId: order._id,
        })));
    } catch (error) {
        console.error(`Failed to log missed sales for order ${order._id}: ${error.message}`);
    }

    const list = records.map((r) => `${r.name} ×${r.quantity}`).join(', ');
    const refundDue = !!order.shortfall?.refundDue;
    const amount = order.shortfall?.amount || 0;

    await notifyUser({
        userId: order.customerId,
        type: 'general',
        title: 'Part of your order is unavailable',
        body: `Order ${order.orderId}: we could not supply ${list}. Your order total is now Rs ${order.totalAmount}.`
            + (refundDue ? ` A refund of Rs ${amount} for the missing items is being arranged.` : ''),
        relatedId: order._id,
    });
    emitTo(`user_${order.customerId}`, 'order_update', { orderId: order._id, status: order.orderStatus });

    await notifyBranch(order.pharmacistId, {
        type: 'general',
        title: refundDue ? 'Refund owed to customer' : 'Order packed with a shortfall',
        body: `${cashier.name} could not supply ${list} for order ${order.orderId}.`
            + (refundDue ? ` The customer paid in advance — Rs ${amount} is owed back.` : ''),
        relatedId: order._id,
    });
};

/**
 * A human-readable "you picked X, the order wants Y" breakdown.
 *
 * Returned with the refusal so the cashier can see WHICH line is wrong without
 * re-counting the whole basket against the screen.
 */
const describeMismatch = (cartItems, orderItems, nameById) => {
    const cart = summarizeItems(cartItems);
    const order = summarizeItems(orderItems);
    const rows = [];
    for (const id of new Set([...cart.keys(), ...order.keys()])) {
        const picked = cart.get(id) || 0;
        const required = order.get(id) || 0;
        if (picked !== required) {
            rows.push({ medicineId: id, name: nameById.get(id) || 'Unknown item', picked, required });
        }
    }
    return rows;
};

/**
 * @swagger
 * /api/cashier/pharmacy-info:
 *   get:
 *     summary: Header details for the POS receipt (Cashier only)
 *     description: >
 *       A cashier's own User document has none of these fields populated —
 *       pharmacyName/address/phone/licenseNumber are only required for the
 *       'pharmacist' role. The receipt needs its manager's details, not its own.
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: The cashier's branch/pharmacy details
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/pharmacy-info', protect, cashierOnly, async (req, res) => {
    try {
        const cashier = await User.findById(req.user.id);
        const managerId = cashier?.parentId;
        if (!managerId) {
            return res.status(403).json({ success: false, message: 'Cashier has no assigned manager' });
        }

        const manager = await User.findById(managerId)
            .select('pharmacyName branchName address phone licenseNumber');
        if (!manager) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }

        res.json({
            success: true,
            data: {
                pharmacyName: manager.pharmacyName || 'MedZone Pharmacy',
                branchName: manager.branchName || '',
                address: manager.address || '',
                phone: manager.phone || '',
                // Reused as the DRAP license number — it's the only license
                // concept on the User model and is required for every pharmacist.
                licenseNumber: manager.licenseNumber || '',
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch pharmacy details' });
    }
});

/**
 * @swagger
 * /api/cashier/medicines:
 *   get:
 *     summary: Get medicines for the cashier's manager (Pharmacist branch)
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of medicines belonging to the cashier's manager
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/medicines', protect, cashierOnly, async (req, res) => {
    try {
        // Cashier → get their manager (parentId) → list that branch's medicines
        const cashier = await User.findById(req.user.id);
        const managerId = cashier?.parentId;

        if (!managerId) {
            return res.status(403).json({ success: false, message: 'Cashier has no assigned manager' });
        }

        // Batch A additions: unitsPerStrip/stripPrice/loosePrice/sellableLoose/
        // stockInStrips/stockLoose drive the POS's two-tier quantity inputs.
        // The base-unit fields (baseUnit, packLevels, stockInBase, dosageForm,
        // packSize) MUST be here: the till rebuilds a medicine's selling levels
        // from them, and without them it invents a "Unit" level the sale route
        // then refuses ("'Unit' is not a sellable unit for Panadol Extra").
        const medicines = await Medicine.find({ pharmacistId: managerId }).select(
            '_id name genericName price stockQuantity manufacturer image ' +
            'unitsPerStrip stripPrice loosePrice sellableLoose stockInStrips stockLoose rackLocation isControlledDrug ' +
            'baseUnit packLevels stockInBase dosageForm packSize'
        );

        res.json({ success: true, count: medicines.length, data: medicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch medicines' });
    }
});
/**
 * @swagger
 * /api/cashier/sale:
 *   post:
 *     summary: Process a walk-in POS sale (Cashier only)
 *     description: >
 *       Batch A — two tiers only, Strip and Loose. Each item names how many
 *       whole strips and how many loose units to sell; the server breaks a
 *       strip to cover a loose shortfall automatically (never trusting the
 *       frontend's own attempt at the same check) and refuses the sale with
 *       a precise "available: X strips, Y loose" message if that still isn't
 *       enough. stockQuantity is kept as a synced mirror on every deduction
 *       so the storefront/CEO dashboards/low-stock alerts — none of which
 *       this batch changes — keep reading an accurate number.
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     medicineId: { type: string }
 *                     units:
 *                       type: array
 *                       description: >
 *                         One or more { unitName, quantity } pairs off this
 *                         medicine's own selling levels — e.g. [{unitName:
 *                         "Strip", quantity: 2}, {unitName: "Tablet",
 *                         quantity: 3}] for "2 strips and 3 loose tablets" in
 *                         one line. quantity is whole, zero or more.
 *                       items:
 *                         type: object
 *                         properties:
 *                           unitName: { type: string }
 *                           quantity: { type: number }
 *               paymentMethod:
 *                 type: string
 *                 enum: ['cash', 'card']
 *     responses:
 *       201:
 *         description: Sale completed successfully
 *       409:
 *         description: Insufficient stock for a medicine, even after converting every available strip
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post('/sale', protect, cashierOnly, async (req, res) => {
    try {
        const { items, paymentMethod } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'No items in sale' });
        }

        // Cart-level discount. Validated HERE, before a single unit of stock
        // moves, so a bad percentage is a plain 400 rather than something that
        // has to be unwound after the fact. Absent/empty is 0, not an error —
        // the field is optional at the till.
        //
        // The rupee amount is deliberately NOT taken from the body: it is
        // recomputed further down from the server's own subtotal, which is
        // itself derived from prices read out of the Medicine documents.
        const discountPercent = req.body.discountPercent === undefined || req.body.discountPercent === null || req.body.discountPercent === ''
            ? 0
            : Number(req.body.discountPercent);
        if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
            return res.status(400).json({ success: false, message: 'Discount must be a percentage between 0 and 100' });
        }
        if (items.some((i) => !i.medicineId)) {
            return res.status(400).json({ success: false, message: 'Every item must reference a medicine' });
        }

        // ─── Batch F2 — a cart line is a list of (unit, quantity) pairs ───────
        // Shape-check only, here — a negative or non-whole quantity would
        // satisfy the stock check trivially and then increment the shelf
        // count upward, inventing stock out of nothing, exactly the failure
        // mode the old $gte guard existed to prevent. Which UNIT NAMES are
        // actually valid for a given medicine can only be checked once
        // medsById exists below (a medicine's packLevels decide that).
        const normalizedItems = items.map((i) => ({
            medicineId: i.medicineId,
            units: Array.isArray(i.units)
                ? i.units.map((u) => ({
                    unitName: String(u?.unitName || '').trim(),
                    quantity: Number(u?.quantity) || 0,
                }))
                : [],
        }));
        for (const i of normalizedItems) {
            const usable = i.units.filter((u) => u.quantity > 0);
            if (usable.length === 0) {
                return res.status(400).json({ success: false, message: 'Every item needs at least one unit and quantity' });
            }
            for (const u of usable) {
                if (!u.unitName || !isValidStripLooseQty(u.quantity)) {
                    return res.status(400).json({ success: false, message: 'Each unit needs a name and a whole, zero-or-more quantity' });
                }
            }
            i.units = usable;
        }

        const cashier = await User.findById(req.user.id);
        const managerId = cashier?.parentId;

        if (!managerId) {
            return res.status(403).json({ success: false, message: 'Cashier has no assigned manager' });
        }

        // Full records up front. Needed here for: resolving each line's units
        // against the medicine's own selling levels, and — for the
        // assigned-order match path — deriving an equivalent flat quantity,
        // since an online/pickup order's own items were priced through the
        // single-quantity storefront path and know nothing about pack units.
        // Pricing for a sale that actually deducts stock is still taken from
        // the freshly *updated* document inside the loop further down, never
        // from here.
        const medIds = normalizedItems.map((i) => i.medicineId);
        const medsById = new Map(
            (await Medicine.find({ _id: { $in: medIds } })
                .select('_id name price prescriptionRequired isControlledDrug unitsPerStrip stripPrice loosePrice '
                    + 'baseUnit packLevels dosageForm packSize stockInBase'))
                .map((m) => [m._id.toString(), m])
        );
        const medicineInfoMap = new Map(
            [...medsById].map(([id, m]) => [id, { name: m.name, prescriptionRequired: !!m.prescriptionRequired }])
        );

        // Resolve every line against that medicine's own selling levels —
        // effectivePackLevels() falls back to a synthesised base+Strip shape
        // for a medicine F1 could not migrate (Suprax), so this works
        // identically whether or not the medicine has real packLevels.
        // baseQty is what actually gets deducted and drawn off lots;
        // lineTotalPrice is the sum of each unit's OWN price times its own
        // quantity — never derived upward from a base-unit price, since a Box
        // is not guaranteed to be exactly N times the Tablet price.
        for (const i of normalizedItems) {
            const med = medsById.get(String(i.medicineId));
            if (!med) {
                return res.status(404).json({ success: false, message: 'One of the items in this sale no longer exists' });
            }
            // Batch F3 — the SAME resolver every buy point uses (online order,
            // Stripe checkout); see utils/saleConsumption.js.
            let baseQty;
            let lineTotalPrice;
            try {
                ({ baseQty, lineTotalPrice } = resolveLineUnits(med, i.units));
            } catch (err) {
                if (err instanceof StockRefused) {
                    return res.status(400).json({ success: false, message: err.message });
                }
                throw err;
            }
            i.baseQty = baseQty;
            i.lineTotalPrice = lineTotalPrice;

            // Mirrors the previous 1..1000 per-line cap, now applied to the
            // combined quantity in base units.
            if (baseQty > 1000) {
                return res.status(400).json({ success: false, message: `${med.name}: line total must be 1000 units or fewer` });
            }
        }

        // Equivalent flat quantity, in base units, purely for matching against
        // an assigned order's own items below. itemsExactlyMatch/describeMismatch
        // are UNCHANGED — they still just compare a `quantity` field, exactly
        // as they always have.
        const matchableItems = normalizedItems.map((i) => ({
            medicineId: i.medicineId, quantity: i.baseQty,
        }));

        // ─── Batch D — manual batch override, parsed and scoped ──────────────
        // { medicineId: batchId } chosen by the cashier in the till's batch
        // dropdown. Only the id is taken from the client; whether that lot
        // exists, belongs to this pharmacy and to this medicine, and holds
        // enough stock, is all decided server-side inside the transaction.
        const overrideByMedicine = new Map();
        const rawOverrides = req.body.batchOverrides;
        if (rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)) {
            for (const [medId, batchId] of Object.entries(rawOverrides)) {
                if (typeof batchId === 'string' && mongoose.Types.ObjectId.isValid(batchId)
                    && medsById.has(String(medId))) {
                    overrideByMedicine.set(String(medId), batchId);
                }
            }
        }

        // ─── Batch D — controlled drug gate ──────────────────────────────────
        // Scan the basket for anything flagged isControlledDrug. If there is,
        // the sale cannot proceed until the patient and prescriber details are
        // supplied — this is a DRAP requirement, not a preference, so it is
        // enforced HERE on the server and not only in the till's modal. A
        // client that skips the modal gets the same refusal.
        const controlledLines = normalizedItems
            .map((i) => {
                const med = medsById.get(String(i.medicineId));
                if (!med?.isControlledDrug) return null;
                return {
                    medicineId: med._id,
                    name: med.name,
                    quantity: i.baseQty,
                };
            })
            .filter(Boolean);

        let controlledInfo = null;
        if (controlledLines.length > 0) {
            const raw = req.body.controlledDrugInfo;
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
                return res.status(400).json({
                    success: false,
                    code: 'CONTROLLED_DRUG_INFO_REQUIRED',
                    message: 'This sale contains a controlled drug. Patient and prescriber details are required.',
                    controlledMedicines: controlledLines.map((l) => l.name),
                });
            }

            // Accepts 42201-1234567-1 or 4220112345671; stores the dashed form
            // either way, so the register only ever holds one shape and a
            // filter by CNIC cannot miss half a patient's history.
            const patientCNIC = normalizeCnic(asString(raw.patientCNIC));
            if (!patientCNIC) {
                return res.status(400).json({
                    success: false,
                    code: 'INVALID_CNIC',
                    message: 'CNIC must be 13 digits in format XXXXX-XXXXXXX-X',
                });
            }

            const patientName = asString(raw.patientName)?.trim() || '';
            const doctorName = asString(raw.doctorName)?.trim() || '';
            const doctorPMDC = asString(raw.doctorPMDC)?.trim() || '';
            const prescriptionRefNumber = asString(raw.prescriptionRefNumber)?.trim() || '';

            const missing = [];
            if (!patientName) missing.push('Patient name');
            if (!prescriptionRefNumber) missing.push('Prescription reference number');
            if (!doctorName) missing.push('Doctor name');
            if (!doctorPMDC) missing.push('Doctor PMDC number');
            if (missing.length > 0) {
                return res.status(400).json({
                    success: false,
                    code: 'CONTROLLED_DRUG_INFO_REQUIRED',
                    message: `Required for a controlled drug sale: ${missing.join(', ')}.`,
                });
            }

            controlledInfo = {
                patientName, patientCNIC, prescriptionRefNumber, doctorName, doctorPMDC,
            };
        }

        // ─── Batch E1 — credit sale (udhaar) validation ──────────────────────
        // Everything decidable up front is decided here, OUTSIDE the
        // transaction: a refusal is then a plain 4xx rather than an aborted
        // transaction, and the messages are clearer for not unwinding writes.
        // The one thing left inside is the balance increment itself, which has
        // to move atomically with the order.
        const isCreditSale = req.body.isCreditSale === true;
        let creditCustomer = null;
        let creditOverride = null;

        if (isCreditSale) {
            const creditCustomerId = asString(req.body.customerId);
            if (!creditCustomerId || !mongoose.Types.ObjectId.isValid(creditCustomerId)) {
                return res.status(400).json({
                    success: false,
                    code: 'CUSTOMER_REQUIRED',
                    message: 'A credit sale needs a customer. Search for them or register them first.',
                });
            }
            // Scoped to this branch, so a till cannot put debt on another
            // pharmacy's customer.
            creditCustomer = await Customer.findOne({ _id: creditCustomerId, pharmacistId: managerId });
            if (!creditCustomer) {
                return res.status(404).json({ success: false, message: 'Customer not found' });
            }
            if (!creditCustomer.isActive) {
                return res.status(403).json({
                    success: false,
                    code: 'CUSTOMER_DISABLED',
                    message: `${creditCustomer.name} has been disabled for credit. Ask a manager to re-enable them.`,
                });
            }
            // 0 means no credit agreed — NOT unlimited. Blocking here is the
            // whole point of the default.
            if (!(creditCustomer.creditLimit > 0)) {
                return res.status(403).json({
                    success: false,
                    code: 'NO_CREDIT_LIMIT',
                    message: "No credit limit set. Ask a manager to configure this customer's credit limit before proceeding.",
                });
            }
        }

        // ─── Preparing an assigned order? Then this basket IS that order. ───
        //
        // While a cashier has an order in hand, the till belongs to it: they scan
        // the picked items in and complete the sale to confirm the pick. So the
        // basket is checked against the assignment BEFORE anything is written —
        // no stock movement, no walk-in row, nothing to unwind on a mismatch.
        //
        // A match marks the order Ready. It deliberately does NOT create a sale:
        // a delivery order's stock was already deducted when the customer checked
        // out (routes/order.js), so ringing it up again would deduct twice and
        // invent a second, unrelated order for goods already sold — exactly the
        // duplication this whole area exists to prevent.
        const inHand = await Order.findOne({
            assignedTo: req.user.id,
            orderStatus: { $in: CASHIER_IN_HAND_STATUSES },
        });

        // ─── Packing shortfall ───────────────────────────────────────────────
        // Items the cashier could not find. They are taken OFF what the basket
        // must match: the check becomes "picked + short = ordered" per medicine.
        // Only meaningful while an order is in hand.
        const shortfallByMed = new Map();
        for (const s of Array.isArray(req.body.shortfalls) ? req.body.shortfalls : []) {
            const id = String(s?.medicineId || '');
            const qty = Number(s?.quantity);
            if (!id || !Number.isInteger(qty) || qty <= 0) {
                return res.status(400).json({ success: false, message: 'Each shortfall needs a medicine and a whole quantity' });
            }
            shortfallByMed.set(id, (shortfallByMed.get(id) || 0) + qty);
        }
        if (shortfallByMed.size > 0 && !inHand) {
            return res.status(400).json({ success: false, message: 'A shortfall can only be recorded against an order you are packing' });
        }

        if (inHand) {
            const requested = summarizeItems(inHand.items);
            for (const [id, qty] of shortfallByMed) {
                if (!requested.has(id)) {
                    return res.status(400).json({ success: false, message: 'A shortfall names a medicine that is not on this order' });
                }
                if (qty > requested.get(id)) {
                    return res.status(400).json({ success: false, message: 'A shortfall is larger than the quantity ordered' });
                }
            }
            // What the basket has to equal once the shortfall is taken off.
            const requiredItems = [...requested]
                .map(([id, qty]) => ({ medicineId: id, quantity: qty - (shortfallByMed.get(id) || 0) }))
                .filter((i) => i.quantity > 0);
            if (requiredItems.length === 0) {
                return res.status(400).json({
                    success: false,
                    code: 'ORDER_FULLY_SHORT',
                    message: 'Nothing on this order can be supplied. Ask the manager to reject it instead.',
                });
            }

            if (!itemsExactlyMatch(matchableItems, requiredItems)) {
                // Name the medicines on BOTH sides, not just the ones in the cart —
                // a missing item has no cart line to read a name from.
                const nameById = new Map(medicineInfoMap);
                const missingIds = (inHand.items || [])
                    .map((i) => String(i.medicineId?._id || i.medicineId || ''))
                    .filter((id) => id && !nameById.has(id));
                if (missingIds.length) {
                    const extra = await Medicine.find({ _id: { $in: missingIds } }).select('_id name');
                    extra.forEach((m) => nameById.set(m._id.toString(), { name: m.name }));
                }
                const flatNames = new Map([...nameById].map(([id, info]) => [id, info.name]));

                return res.status(400).json({
                    success: false,
                    message: `This doesn't match order #${inHand.orderId} you're preparing. Check the items and quantities, then complete the sale again.`,
                    code: 'ORDER_MISMATCH',
                    orderId: inHand.orderId,
                    mismatches: describeMismatch(matchableItems, requiredItems, flatNames),
                });
            }

            // The pick matches. If part of the order could not be supplied, the
            // order itself now says what was actually fulfilled.
            const shortfallRecords = shortfallByMed.size > 0
                ? await applyShortfall(inHand, shortfallByMed, req.user)
                : [];

            // Note: a cart discount is ignored on this path, deliberately. This
            // branch confirms a pick against an order that was already priced
            // and (for a delivery) already paid at checkout; it creates no sale
            // row, so there is nothing for a till-side discount to apply to.
            // Discounting an online order belongs to the checkout flow, not the
            // counter.
            // A packed order that contains a controlled drug is a dispensing: the
            // register row must exist before the order is handed on. Previously
            // this branch demanded the patient details above and then discarded
            // them, so a pickup or delivery order left with no register entry.
            if (controlledLines.length > 0) {
                try {
                    await writePackingRegister(inHand, controlledLines, controlledInfo, managerId, req.user.id);
                } catch (error) {
                    console.error(`Controlled drug register failed for order ${inHand._id}: ${error.message}`);
                    return res.status(500).json({
                        success: false,
                        code: 'CONTROLLED_LOG_FAILED',
                        message: 'The controlled drug register entry could not be saved, so the order was not marked ready. Please try again.',
                    });
                }
            }

            await markOrderReady(inHand, req.user);
            if (shortfallRecords.length > 0) {
                await recordShortfall(inHand, shortfallRecords, req.user);
            }
            const isPickup = inHand.orderType === 'pickup';

            return res.status(200).json({
                success: true,
                code: 'ORDER_READY',
                // What could not be supplied, so the receipt can say so.
                shortfalls: shortfallRecords,
                orderId: inHand._id,
                orderIdDisplay: inHand.orderId,
                orderType: inHand.orderType,
                orderStatus: inHand.orderStatus,
                totalAmount: inHand.totalAmount,
                items: inHand.items,
                // Receipt's "[Rx VERIFIED]" tag hook — per line it also needs
                // requiresPrescription, already present on each of inHand.items.
                hasPrescription: !!inHand.hasPrescription,
                message: isPickup
                    ? `Order #${inHand.orderId} checked and ready for pickup.`
                    : `Order #${inHand.orderId} checked and ready for the manager to dispatch.`,
            });
        }

        // ─── Batch E1 — credit limit and override ────────────────────────────
        // A provisional total from the same Medicine documents the sale will
        // price from, so the limit can be judged before anything is written.
        // The authoritative figure is recomputed inside the transaction and
        // re-checked there, so this cannot be gamed by a race.
        let provisionalTotal = 0;
        if (isCreditSale) {
            // Same per-unit prices the real sale below charges from (each
            // line's own resolved levels, computed above into
            // i.lineTotalPrice), so the credit-limit preview can never
            // disagree with the amount the customer is actually billed.
            const gross = normalizedItems.reduce((sum, i) => sum + i.lineTotalPrice, 0);
            provisionalTotal = Math.round((gross * (1 - discountPercent / 100)) * 100) / 100;

            const available = Math.round((creditCustomer.creditLimit - creditCustomer.currentBalance) * 100) / 100;
            const wouldOwe = Math.round((creditCustomer.currentBalance + provisionalTotal) * 100) / 100;
            const overLimitBy = Math.round((wouldOwe - creditCustomer.creditLimit) * 100) / 100;

            if (overLimitBy > 0) {
                const overrideRequestId = asString(req.body.creditOverrideId);
                if (!overrideRequestId) {
                    return res.status(403).json({
                        success: false,
                        error: 'CREDIT_LIMIT_EXCEEDED',
                        code: 'CREDIT_LIMIT_EXCEEDED',
                        message: `${creditCustomer.name} would be Rs ${overLimitBy} over their credit limit. Manager approval is required.`,
                        available,
                        overLimitBy,
                        creditLimit: creditCustomer.creditLimit,
                        currentBalance: creditCustomer.currentBalance,
                    });
                }

                creditOverride = await CreditOverrideLog.findOne({
                    requestId: overrideRequestId,
                    customerId: creditCustomer._id,
                    pharmacistId: managerId,
                    approved: true,
                });
                if (!creditOverride) {
                    return res.status(403).json({
                        success: false,
                        code: 'OVERRIDE_INVALID',
                        message: 'That approval could not be found. Ask a manager to approve again.',
                    });
                }

                // Replay window. An approval is permission for THIS sale, now —
                // without an expiry, one approved override could be quoted
                // again on later sales indefinitely.
                const ageMs = Date.now() - new Date(creditOverride.resolvedAt).getTime();
                if (!(ageMs >= 0 && ageMs <= 5 * 60 * 1000)) {
                    return res.status(403).json({
                        success: false,
                        code: 'OVERRIDE_EXPIRED',
                        message: 'That approval has expired. Ask a manager to approve again.',
                    });
                }

                // Already spent on another sale.
                if (creditOverride.orderId) {
                    return res.status(403).json({
                        success: false,
                        code: 'OVERRIDE_ALREADY_USED',
                        message: 'That approval has already been used for another sale.',
                    });
                }

                // Re-checked AT SALE TIME, not just at approval time. A manager
                // deactivated or demoted in between must not still be able to
                // authorise debt through a token they minted while valid.
                const approver = await User.findById(creditOverride.managerId)
                    .select('role isActive isApproved parentId');
                const approverBranch = approver?.role === 'pharmacist' ? String(approver._id) : null;
                if (!approver || approver.role !== 'pharmacist' || approver.isActive === false
                    || approverBranch !== String(managerId)) {
                    return res.status(403).json({
                        success: false,
                        code: 'OVERRIDE_APPROVER_INVALID',
                        message: 'The approving manager is no longer authorised. Ask a current manager to approve.',
                    });
                }
            }
        }

        // ─── Batch D — the sale, as ONE transaction ──────────────────────────
        // Everything that must stand or fall together now happens inside a
        // single Mongo transaction: the aggregate stock deduction, the FEFO
        // lot draw-down, the controlled-drug register rows, and the order
        // itself. This replaces Batch A's compensating-rollback loop, which
        // could not give the guarantee this batch needs — a ControlledDrugLog
        // is a DRAP legal record, and "we tried to undo it" is not good enough
        // for a register entry describing a sale that never happened.
        //
        // The cost SNAPSHOT deliberately stays soft and outside this (see
        // below): Batch B2's rule that the till never blocks over cost
        // bookkeeping still holds. What changed is that the lot ledger is no
        // longer merely bookkeeping — under FEFO it IS the stock record, so a
        // failed lot write must fail the sale.
        const session = await mongoose.startSession();
        const updatedMedicines = [];
        const costByMedicine = new Map();
        const pendingSnapshots = [];
        let order;
        let creditNewBalance = null;
        let saleLines = [];
        let subtotal = 0;
        let discountAmount = 0;
        let totalAmount = 0;
        const round2 = (n) => Math.round(n * 100) / 100;

        // Thrown to abort the transaction with a message the cashier can act
        // on, rather than a bare 500. Carries the HTTP shape with it.
        class SaleRefused extends Error {
            constructor(status, body) {
                super(body.message);
                this.status = status;
                this.body = body;
            }
        }

        try {
            await session.withTransaction(async () => {
                // Reset per-attempt: withTransaction may retry the callback on
                // a transient write conflict, and stale entries from a
                // discarded attempt would otherwise be counted twice.
                updatedMedicines.length = 0;
                costByMedicine.clear();
                pendingSnapshots.length = 0;

                // ─── 0. Repair any pre-strip-era / pre-base-unit records ─────
                // normalizeLegacyStock brings a pre-strip-era record's stock
                // out of the legacy stockQuantity into stockInStrips/
                // stockLoose; syncBaseStockFromLegacy then derives stockInBase
                // from those (needed for a medicine F1 could not migrate —
                // Suprax — or any added since without the base-unit form).
                // Both run BEFORE step 1's filter reads stockInBase, and both
                // roll back with everything else if the sale fails.
                await normalizeLegacyStock(Medicine, medIds, session);
                await syncBaseStockFromLegacy(Medicine, medIds, session);

                // ─── 1+2. Deduct stock and draw it off lots, in ONE call ──────
                // Batch F3 — the same function every buy point calls (online
                // order, Stripe checkout too); see utils/saleConsumption.js.
                // It does exactly what steps 1 and 2 used to do inline here:
                // an atomic base-unit deduction (dual-writing the legacy
                // strip/loose mirror in the same operation), then FEFO
                // consumption or a manual batch override.
                for (const item of normalizedItems) {
                    const key = String(item.medicineId);
                    const override = overrideByMedicine.get(key);
                    let result;
                    try {
                        result = await deductAndConsume({
                            medicineId: item.medicineId,
                            pharmacistId: managerId,
                            baseQty: item.baseQty,
                            batchOverrideId: override,
                            session,
                        });
                    } catch (err) {
                        if (err instanceof StockRefused) {
                            throw new SaleRefused(409, { success: false, message: err.message, code: err.code, medicineId: key });
                        }
                        throw err;
                    }
                    updatedMedicines.push({ updated: result.updated, item });
                    costByMedicine.set(key, {
                        batchConsumption: result.batchConsumption,
                        cogs: result.cogs,
                        costKnown: result.costKnown,
                        fefoOverridden: result.fefoOverridden,
                        // First lot consumed — what the register records and
                        // what the till shows the cashier.
                        batchNumber: result.batchNumber,
                    });
                }

                // ─── 3. Sale lines and money ─────────────────────────────────
                // Priced entirely from each line's own units resolved earlier
                // (i.lineTotalPrice) — never from the client's totals and
                // never re-derived upward from a base-unit price, since a Box
                // isn't guaranteed to be exactly N times the Tablet price.
                saleLines = updatedMedicines.map(({ updated, item }) => {
                    const totalPrice = item.lineTotalPrice;
                    const quantity = item.baseQty;
                    const cost = costByMedicine.get(String(updated._id))
                        || { batchConsumption: [], cogs: 0, costKnown: false, fefoOverridden: false };
                    // stripQty/looseQty are DERIVED here purely for the
                    // existing receipt renderer and register display, which
                    // still expect that split — the authoritative record of
                    // what was actually rung up is `unitsSold`.
                    const unitsPerStrip = updated.unitsPerStrip || 1;
                    return {
                        medicineId: updated._id,
                        name: updated.name,
                        // Kept for every existing reader that sums
                        // order.items[].quantity/unitPrice (shift totals, branch
                        // revenue, top-employee ranks) — quantity is the total
                        // in base units, unitPrice its blended average.
                        quantity,
                        unitPrice: quantity > 0 ? totalPrice / quantity : 0,
                        totalPrice,
                        requiresPrescription: !!updated.prescriptionRequired,
                        isControlledDrug: !!updated.isControlledDrug,
                        stripQty: Math.floor(quantity / unitsPerStrip),
                        looseQty: quantity % unitsPerStrip,
                        unitsSold: item.units,
                        batchConsumption: cost.batchConsumption,
                        cogs: cost.cogs,
                        costKnown: cost.costKnown,
                        fefoOverridden: cost.fefoOverridden,
                    };
                });

                // Discount recomputed from the server's own subtotal — never
                // the client's arithmetic. Rounded to the paisa so the stored
                // figures and the printed receipt cannot disagree.
                subtotal = round2(saleLines.reduce((sum, line) => sum + line.totalPrice, 0));
                discountAmount = round2((subtotal * discountPercent) / 100);
                totalAmount = round2(subtotal - discountAmount);

                // ─── 4. The order ────────────────────────────────────────────
                // No prescription upload is required for a walk-in — the
                // pharmacy staff verifies the physical prescription in person.
                const [createdOrder] = await Order.create([{
                    orderType: 'walkin',
                    soldBy: req.user.id,
                    branchId: managerId,
                    pharmacistId: managerId,
                    customerId: null, // walk-in has no registered customer
                    customerName: 'Walk-in Customer',
                    items: saleLines,
                    subtotal,
                    discountPercent,
                    discountAmount,
                    totalAmount,
                    // The exact flag Batch A's receipt reads to print the
                    // "[CONTROLLED — CNIC LOGGED]" tag.
                    controlledDrugLogged: controlledLines.length > 0,

                    // ─── Batch E1 — credit sale ──────────────────────────────
                    // The goods leave, the money does not: paymentStatus stays
                    // 'Pending' and the amount moves onto the customer's khata
                    // below. orderStatus is still 'Delivered' because the
                    // customer physically has the medicine — that is what
                    // orderStatus describes, and it is what keeps stock,
                    // COGS and the profit report behaving as they always have.
                    // Revenue is therefore recognised at the sale, not at
                    // collection, which is ordinary accrual accounting.
                    isCreditSale,
                    creditCustomerId: isCreditSale ? creditCustomer._id : null,
                    creditOverrideId: creditOverride ? creditOverride._id : null,
                    overriddenBy: creditOverride ? creditOverride.managerId : null,
                    customerName: isCreditSale ? creditCustomer.name : 'Walk-in Customer',
                    contactNumber: isCreditSale ? (creditCustomer.phone || '') : '',
                    paymentMethod: isCreditSale
                        ? 'credit'
                        : (paymentMethod === 'card' ? 'card' : 'cash'),
                    paymentStatus: isCreditSale ? 'Pending' : 'Paid',
                    orderStatus: 'Delivered',
                    deliveryAddress: 'Walk-in sale',
                }], { session, ordered: true });
                order = createdOrder;

                // ─── Batch E1 — move the debt onto the khata ─────────────────
                // Inside the transaction with the order, so a balance can never
                // rise without the sale that caused it, nor a credit sale exist
                // without the debt. Re-checked against the limit HERE using the
                // authoritative total: the pre-flight check above used a
                // provisional figure, and between then and now another till
                // could have put this customer over.
                if (isCreditSale) {
                    const fresh = await Customer.findById(creditCustomer._id).session(session);
                    const wouldOwe = round2(fresh.currentBalance + totalAmount);
                    if (!creditOverride && wouldOwe > fresh.creditLimit) {
                        throw new SaleRefused(403, {
                            success: false,
                            error: 'CREDIT_LIMIT_EXCEEDED',
                            code: 'CREDIT_LIMIT_EXCEEDED',
                            message: `${fresh.name} would be Rs ${round2(wouldOwe - fresh.creditLimit)} over their credit limit. Manager approval is required.`,
                            available: round2(fresh.creditLimit - fresh.currentBalance),
                            overLimitBy: round2(wouldOwe - fresh.creditLimit),
                            creditLimit: fresh.creditLimit,
                            currentBalance: fresh.currentBalance,
                        });
                    }

                    await Customer.updateOne(
                        { _id: creditCustomer._id, pharmacistId: managerId },
                        { $set: { currentBalance: wouldOwe } },
                        { session }
                    );
                    creditNewBalance = wouldOwe;

                    // Bind the approval to this order and spend it, so the same
                    // approval cannot authorise a second sale.
                    if (creditOverride) {
                        await CreditOverrideLog.updateOne(
                            { _id: creditOverride._id, orderId: null },
                            { $set: { orderId: order._id } },
                            { session }
                        );
                    }
                }

                // ─── 5. Controlled drug register ─────────────────────────────
                // Written inside the transaction, so a sale that fails leaves
                // no register row and a register row never exists without its
                // sale. The CNIC was already normalised and validated before
                // any of this ran.
                if (controlledLines.length > 0) {
                    const logRows = controlledLines.map((line) => {
                        const cost = costByMedicine.get(String(line.medicineId)) || {};
                        return {
                            medicineId: line.medicineId,
                            medicineName: line.name,
                            // Empty for legacy stock with no lot record —
                            // recorded honestly rather than invented.
                            batchNumber: cost.batchNumber || '',
                            quantitySold: line.quantity,
                            patientName: controlledInfo.patientName,
                            patientCNIC: controlledInfo.patientCNIC,
                            prescriptionRefNumber: controlledInfo.prescriptionRefNumber,
                            doctorName: controlledInfo.doctorName,
                            doctorPMDC: controlledInfo.doctorPMDC,
                            sellingPharmacistId: managerId,
                            cashierId: req.user.id,
                            orderId: order._id,
                            soldAt: new Date(),
                        };
                    });
                    await ControlledDrugLog.create(logRows, { session, ordered: true });

                    // Read it back inside the same transaction. The sale only
                    // commits if the register rows are verifiably there — a sale
                    // that merely believes it logged is exactly the gap a DRAP
                    // audit would find.
                    const saved = await ControlledDrugLog.countDocuments({ orderId: order._id }).session(session);
                    if (saved !== logRows.length) {
                        throw new SaleRefused(500, {
                            success: false,
                            code: 'CONTROLLED_LOG_FAILED',
                            message: 'The controlled drug register entry could not be saved, so the sale was not completed. Please try again.',
                        });
                    }
                }
            });
        } catch (txErr) {
            if (txErr instanceof SaleRefused) {
                return res.status(txErr.status).json(txErr.body);
            }
            throw txErr;
        } finally {
            await session.endSession();
        }

        // Park any cost snapshot that failed, now that there is an orderId to
        // attach it to. Outside the transaction on purpose: this is Batch B2's
        // soft cost ledger, and the sale is already committed — a failure to
        // queue must not turn a completed walk-in into a 500 that makes the
        // cashier ring it up twice.
        if (pendingSnapshots.length > 0) {
            try {
                await PendingCostSnapshot.insertMany(
                    pendingSnapshots.map((s) => ({ ...s, orderId: order._id, failedAt: new Date() }))
                );
            } catch { /* the line is already flagged costKnown:false */ }
        }

        // Emit real-time inventory update for EACH item sold.
        //
        // Guarded: the sale is already committed and the stock already deducted
        // by this point, so a socket-layer failure must not turn a completed
        // walk-in into a 500 that makes the cashier ring it up twice.
        updatedMedicines.forEach(({ updated, item }) => {
            emitTo(`pharmacy_${managerId}`, 'inventory_update', {
                medicineId: item.medicineId,
                newStock: updated.stockQuantity,
                newStockInStrips: updated.stockInStrips,
                newStockLoose: updated.stockLoose,
                // Batch F2 — the authoritative figure now.
                newStockInBase: updated.stockInBase,
                updatedBy: req.user.name,
                type: 'sale',
            });
        });

        // `totalAmount` and `items` are echoed back as the authoritative record:
        // the till screen prices its receipt from its own cart, and this is what
        // lets it notice a disagreement rather than printing a stale figure.
        res.status(201).json({
            success: true,
            orderId: order._id,
            orderIdDisplay: order.orderId,
            orderType: order.orderType,
            // The receipt prints these rather than re-deriving them, so a
            // disagreement between till and server shows up as a wrong
            // receipt to question, not a silently plausible one.
            subtotal,
            discountPercent,
            discountAmount,
            totalAmount,
            items: saleLines,
            // Always false for a walk-in — no digital prescription record
            // exists for one; the pharmacy staff verifies it in person. Echoed
            // anyway so the receipt's Rx-tag hook reads the same field on
            // every response shape rather than special-casing walk-ins.
            hasPrescription: !!order.hasPrescription,
            // The flag Batch A's receipt reads to print the
            // "[CONTROLLED — CNIC LOGGED]" tag. The CNIC itself is
            // deliberately NOT echoed — it lives only in the register.
            controlledDrugLogged: !!order.controlledDrugLogged,

            // ─── Batch E1 — what the credit receipt prints ───────────────────
            // The override REQUEST ID is deliberately not echoed: the receipt
            // only needs to say that a manager approved, never which token
            // authorised it.
            isCreditSale: !!order.isCreditSale,
            paymentMethod: order.paymentMethod,
            paymentStatus: order.paymentStatus,
            ...(order.isCreditSale ? {
                customerName: creditCustomer.name,
                customerPhone: creditCustomer.phone || '',
                outstandingBalance: creditNewBalance,
                creditOverrideUsed: !!creditOverride,
            } : {}),
            message: isCreditSale
                ? `Credit sale recorded. ${creditCustomer.name} now owes Rs ${creditNewBalance}.`
                : 'Sale completed',
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to complete sale' });
    }
});
/**
 * @swagger
 * /api/cashier/medicines/{id}/batches:
 *   get:
 *     summary: Lots available for one medicine, earliest expiry first (Cashier)
 *     description: >
 *       Feeds the till's batch display and its manual-override dropdown. The
 *       first row is the FEFO default — what the sale will draw from unless the
 *       cashier picks otherwise.
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Available lots, earliest expiry first }
 *       403: { description: Cashier has no assigned manager }
 */
router.get('/medicines/:id/batches', protect, cashierOnly, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.json({ success: true, count: 0, data: [] });
        }
        const cashier = await User.findById(req.user.id).select('parentId');
        const managerId = cashier?.parentId;
        if (!managerId) {
            return res.status(403).json({ success: false, message: 'Cashier has no assigned manager' });
        }

        // Same filter and sort the sale itself uses, so what the cashier is
        // shown as the default is genuinely what FEFO will pick.
        const batches = await MedicineBatch.find({
            medicineId: req.params.id,
            pharmacistId: managerId,
            quantityRemaining: { $gt: 0 },
        })
            .sort({ expiryDate: 1 })
            .select('_id batchNumber expiryDate quantityRemaining')
            .lean();

        res.json({ success: true, count: batches.length, data: batches });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch batches' });
    }
});

/**
 * @swagger
 * /api/cashier/my-orders:
 *   get:
 *     summary: Get orders assigned to this cashier (online orders)
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of assigned online orders
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/my-orders', protect, cashierOnly, async (req, res) => {
    try {
        // Pickup orders go through the same assign → prepare → ready pipeline as
        // online ones, so the cashier must see both. Walk-ins are excluded because
        // they are recorded against soldBy, never assignedTo.
        const orders = await Order.find({
            assignedTo: req.user.id,
            orderType: { $in: ['online', 'pickup'] },
        }).sort({ createdAt: -1 });
        res.json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch assigned orders' });
    }
});

/**
 * @swagger
 * /api/cashier/orders/:id/prepare:
 *   put:
 *     summary: Mark an assigned order as Preparing
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Order marked as preparing
 *       404:
 *         description: Order not found / not assigned to this cashier
 */
router.put('/orders/:id/prepare', protect, cashierOnly, async (req, res) => {
    try {
        const order = await Order.findOne({
            _id: req.params.id,
            assignedTo: req.user.id,
            orderStatus: 'Assigned',
        });
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        // One order in hand at a time. Starting a second while the first is still
        // being packed is how two orders get muddled into each other; the cashier
        // must mark the current one Ready first. They do NOT have to wait for the
        // manager to dispatch it — Ready is the end of their part.
        const inHand = await Order.findOne({
            assignedTo: req.user.id,
            orderStatus: { $in: CASHIER_IN_HAND_STATUSES },
            _id: { $ne: order._id },
        }).select('orderId');
        if (inHand) {
            return res.status(400).json({
                success: false,
                message: `Finish order #${inHand.orderId} first — mark it Ready before starting another.`,
                code: 'ORDER_IN_PROGRESS',
                blockingOrderId: inHand.orderId,
            });
        }

        order.orderStatus = 'Preparing';
        await order.save();

        // This route emitted nothing at all, so the manager's Orders board sat on
        // "Waiting for cashier to prepare..." until a manual refresh — the one
        // status change in the whole order flow that was invisible in real time.
        emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', {
            orderId: order._id,
            status: order.orderStatus,
        });

        res.json({ success: true, data: order, message: 'Order marked as preparing' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update order' });
    }
});

/**
 * @swagger
 * /api/cashier/orders/:id/ready:
 *   put:
 *     summary: Mark an order as Ready and notify the manager
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Order marked as ready
 *       404:
 *         description: Order not found / not assigned to this cashier
 */
router.put('/orders/:id/ready', protect, cashierOnly, async (req, res) => {
    try {
        const order = await Order.findOne({
            _id: req.params.id,
            assignedTo: req.user.id,
            orderStatus: 'Preparing',
        });
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        // Optional: a caller that picked/verified items against a checklist
        // (the cashier "Mark as Ready" confirmation) can send what it counted,
        // and this refuses to transition on any mismatch. Omitted entirely by
        // a plain, trusted call — no behaviour change for that caller.
        if (req.body?.items !== undefined) {
            if (!Array.isArray(req.body.items) || !itemsExactlyMatch(req.body.items, order.items)) {
                return res.status(400).json({
                    success: false,
                    message: 'Incorrect order — items or quantities do not match assignment. Please check and try again.',
                });
            }
        }

        await markOrderReady(order, req.user);
        const isPickup = order.orderType === 'pickup';

        res.json({
            success: true,
            data: order,
            message: isPickup ? 'Order marked as ready for pickup' : 'Order marked as ready',
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update order' });
    }
});

/**
 * @swagger
 * /api/cashier/my-sales:
 *   get:
 *     summary: Get today's walk-in sales totals for the cashier
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Today's sales aggregate
 */
router.get('/my-sales', protect, cashierOnly, async (req, res) => {
    try {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);

        const walkinOrders = await Order.find({
            soldBy: req.user.id,
            orderType: 'walkin',
            createdAt: { $gte: startOfToday },
        });

        const totalSales = walkinOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
        const orderCount = walkinOrders.length;

        res.json({ success: true, data: { totalSales, orderCount, items: walkinOrders } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch sales' });
    }
});

// Start of the current local day — shared by the two routes below.
const startOfToday = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
};

// A cashier "completes" an order differently per fulfilment type: a delivery is
// Delivered, a pickup is picked_up, and a walk-in is recorded against soldBy
// rather than assignedTo.
const COMPLETED_TODAY_CLAUSES = (cashierId) => ([
    { assignedTo: cashierId, orderType: 'online', orderStatus: 'Delivered' },
    { assignedTo: cashierId, orderType: 'pickup', orderStatus: 'picked_up' },
    { soldBy: cashierId, orderType: 'walkin', orderStatus: 'Delivered' },
]);

/**
 * @swagger
 * /api/cashier/my-stats:
 *   get:
 *     summary: Today's completed-order totals for the cashier, split by fulfilment type
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Per-type counts and amounts plus a combined total
 */
router.get('/my-stats', protect, cashierOnly, async (req, res) => {
    try {
        // find() rather than aggregate() so Mongoose casts req.user.id to an
        // ObjectId for us — an aggregate $match would silently match nothing.
        const orders = await Order.find({
            createdAt: { $gte: startOfToday() },
            $or: COMPLETED_TODAY_CLAUSES(req.user.id),
        }).select('orderType totalAmount');

        const blank = () => ({ count: 0, amount: 0 });
        const stats = { delivery: blank(), pickup: blank(), walkin: blank() };
        const bucketOf = { online: 'delivery', pickup: 'pickup', walkin: 'walkin' };

        orders.forEach((order) => {
            const bucket = stats[bucketOf[order.orderType]];
            if (!bucket) return;
            bucket.count += 1;
            bucket.amount += order.totalAmount || 0;
        });

        res.json({
            success: true,
            data: {
                ...stats,
                total: {
                    count: orders.length,
                    amount: orders.reduce((sum, o) => sum + (o.totalAmount || 0), 0),
                },
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch stats' });
    }
});

/**
 * @swagger
 * /api/cashier/my-notifications:
 *   get:
 *     summary: Recent order activity involving this cashier (last 7 days, max 50)
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Activity entries, newest first
 */
router.get('/my-notifications', protect, cashierOnly, async (req, res) => {
    try {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

        const orders = await Order.find({
            updatedAt: { $gte: sevenDaysAgo },
            $or: [{ assignedTo: req.user.id }, { soldBy: req.user.id }],
        })
            .select('orderId customerName orderType orderStatus totalAmount updatedAt')
            .sort({ updatedAt: -1 })
            .limit(50);

        // Collapses the status the order currently sits at into the event the
        // cashier actually cares about, which drives the colour in the UI.
        const eventTypeOf = (order) => {
            if (order.orderType === 'walkin') return 'sale';
            switch (order.orderStatus) {
                case 'Assigned':
                    return 'assigned';
                case 'Preparing':
                    return 'preparing';
                case 'Ready':
                case 'available_for_pickup':
                case 'ready_for_pickup':
                    return 'ready';
                case 'Delivered':
                case 'picked_up':
                    return 'completed';
                case 'Rejected':
                    return 'rejected';
                default:
                    return 'assigned';
            }
        };

        res.json({
            success: true,
            count: orders.length,
            data: orders.map((order) => ({
                _id: order._id,
                orderId: order.orderId,
                customerName: order.customerName,
                orderType: order.orderType,
                status: order.orderStatus,
                amount: order.totalAmount,
                updatedAt: order.updatedAt,
                eventType: eventTypeOf(order),
            })),
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch notifications' });
    }
});

/**
 * @swagger
 * /api/cashier/clock-in:
 *   post:
 *     summary: Cashier starts their shift (Cashier only)
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Shift started successfully
 *       400:
 *         description: Cashier already clocked in
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post('/clock-in', protect, cashierOnly, async (req, res) => {
    try {
        const existing = await Shift.findOne({ cashierId: req.user.id, isActive: true });
        if (existing) {
            return res.status(400).json({ success: false, message: 'Already clocked in' });
        }

        const shift = await Shift.create({
            cashierId: req.user.id,
            branchId: req.user.parentId,
            clockIn: new Date(),
            isActive: true,
        });

        res.status(201).json({ success: true, data: shift });
    } catch (error) {
        // A concurrent clock-in request won the race and already created the
        // active shift — the unique partial index rejects this one.
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'Already clocked in' });
        }
        res.status(500).json({ success: false, message: 'Failed to clock in' });
    }
});

/**
 * @swagger
 * /api/cashier/clock-out:
 *   post:
 *     summary: Cashier ends their shift and computes sales totals (Cashier only)
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Shift ended with calculated totals
 *       400:
 *         description: No active shift
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post('/clock-out', protect, cashierOnly, async (req, res) => {
    try {
        const shift = await Shift.findOne({ cashierId: req.user.id, isActive: true });
        if (!shift) {
            return res.status(400).json({ success: false, message: 'No active shift' });
        }

        const orders = await Order.find({
            soldBy: req.user.id,
            orderType: 'walkin',
            createdAt: { $gte: shift.clockIn, $lte: new Date() },
        });

        const totalSales = orders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
        const orderCount = orders.length;

        shift.clockOut = new Date();
        shift.isActive = false;
        shift.totalSales = totalSales;
        shift.orderCount = orderCount;
        await shift.save();

        await notifyUser({
            userId: req.user.id,
            type: 'shift_ended',
            title: 'Shift Ended',
            body: `Shift closed — ${orderCount} walk-in sale${orderCount === 1 ? '' : 's'} totalling Rs ${totalSales}.`,
            relatedId: shift._id,
        });

        res.json({ success: true, data: shift });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to clock out' });
    }
});

/**
 * @swagger
 * /api/cashier/my-shifts:
 *   get:
 *     summary: Get the cashier's shift history, optionally active only
 *     tags: [Cashier]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: active
 *         schema: { type: string, enum: ['true', 'false'] }
 *     responses:
 *       200:
 *         description: List of the cashier's shifts
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/my-shifts', protect, cashierOnly, async (req, res) => {
    try {
        const { active } = req.query;
        const query = { cashierId: req.user.id };
        if (active === 'true') query.isActive = true;

        const shifts = await Shift.find(query).sort({ clockIn: -1 }).limit(50);

        res.json({ success: true, count: shifts.length, data: shifts });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch shifts' });
    }
});

export default router;
import express from 'express';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Shift from '../models/Shift.js';
import PendingCostSnapshot from '../models/PendingCostSnapshot.js';
import { protect, cashierOnly } from '../middleware/auth.js';
import { emitTo } from '../socket.js';
import { notifyUser, notifyBranch } from '../utils/notify.js';
import { buildStripLooseMongoUpdate, isValidStripLooseQty } from '../utils/stripLooseConversion.js';
import { resolveBatchesForSale, commitBatchConsumption, cogsOf } from '../utils/batchConsumption.js';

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
        const medicines = await Medicine.find({ pharmacistId: managerId }).select(
            '_id name genericName price stockQuantity manufacturer image ' +
            'unitsPerStrip stripPrice loosePrice sellableLoose stockInStrips stockLoose rackLocation'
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
 *                     stripQty: { type: number, description: Whole strips (0 if none) }
 *                     looseQty: { type: number, description: Loose units (0 if none, or if sellableLoose is false) }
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

        // Normalise once so every branch below reads the same shape.
        // stripQty/looseQty must each be a whole number, zero or more — a
        // negative value would satisfy the stock check trivially and then
        // increment the shelf count upward, inventing stock out of nothing,
        // exactly the failure mode the old $gte guard existed to prevent.
        const normalizedItems = items.map((i) => ({
            medicineId: i.medicineId,
            stripQty: Number(i.stripQty) || 0,
            looseQty: Number(i.looseQty) || 0,
        }));
        for (const i of normalizedItems) {
            if (!isValidStripLooseQty(i.stripQty) || !isValidStripLooseQty(i.looseQty)) {
                return res.status(400).json({ success: false, message: 'Strip and loose quantities must be whole numbers, zero or more' });
            }
            if (i.stripQty === 0 && i.looseQty === 0) {
                return res.status(400).json({ success: false, message: 'Every item needs at least one strip or loose unit' });
            }
        }

        const cashier = await User.findById(req.user.id);
        const managerId = cashier?.parentId;

        if (!managerId) {
            return res.status(403).json({ success: false, message: 'Cashier has no assigned manager' });
        }

        // Full records up front. Needed here for: the sellableLoose guard and
        // the base-unit cap below, and — for the assigned-order match path —
        // deriving an equivalent flat quantity, since an online/pickup order's
        // own items were priced through the single-quantity storefront path
        // and know nothing about strips or loose units. Pricing for a sale
        // that actually deducts stock is still taken from the freshly
        // *updated* document inside the loop further down, never from here.
        const medIds = normalizedItems.map((i) => i.medicineId);
        const medsById = new Map(
            (await Medicine.find({ _id: { $in: medIds } })
                .select('_id name price prescriptionRequired isControlledDrug unitsPerStrip stripPrice loosePrice sellableLoose'))
                .map((m) => [m._id.toString(), m])
        );
        const medicineInfoMap = new Map(
            [...medsById].map(([id, m]) => [id, { name: m.name, prescriptionRequired: !!m.prescriptionRequired }])
        );

        for (const i of normalizedItems) {
            const med = medsById.get(String(i.medicineId));
            if (!med) {
                return res.status(404).json({ success: false, message: 'One of the items in this sale no longer exists' });
            }
            // A malicious or stale client could send looseQty > 0 for a
            // syrup/injection the POS never shows a loose input for at all.
            if (i.looseQty > 0 && !med.sellableLoose) {
                return res.status(400).json({ success: false, message: `${med.name} cannot be sold loose` });
            }
            // Mirrors the previous 1..1000 per-line cap, now applied to the
            // combined quantity in the unit both tiers share.
            const totalBaseUnits = i.stripQty * (med.unitsPerStrip || 1) + i.looseQty;
            if (totalBaseUnits > 1000) {
                return res.status(400).json({ success: false, message: `${med.name}: line total must be 1000 units or fewer` });
            }
        }

        // Equivalent flat quantity, in base units, purely for matching against
        // an assigned order's own items below. itemsExactlyMatch/describeMismatch
        // are UNCHANGED — they still just compare a `quantity` field, exactly
        // as they always have.
        const matchableItems = normalizedItems.map((i) => {
            const unitsPerStrip = medsById.get(String(i.medicineId))?.unitsPerStrip || 1;
            return { medicineId: i.medicineId, quantity: i.stripQty * unitsPerStrip + i.looseQty };
        });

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

        if (inHand) {
            if (!itemsExactlyMatch(matchableItems, inHand.items)) {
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
                    mismatches: describeMismatch(matchableItems, inHand.items, flatNames),
                });
            }

            // Note: a cart discount is ignored on this path, deliberately. This
            // branch confirms a pick against an order that was already priced
            // and (for a delivery) already paid at checkout; it creates no sale
            // row, so there is nothing for a till-side discount to apply to.
            // Discounting an online order belongs to the checkout flow, not the
            // counter.
            await markOrderReady(inHand, req.user);
            const isPickup = inHand.orderType === 'pickup';

            return res.status(200).json({
                success: true,
                code: 'ORDER_READY',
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

        // ─── Atomic per-item strip/loose deduction ───────────────────────────
        // Each findOneAndUpdate is ONE atomic operation, not a read followed by
        // a decision: buildStripLooseMongoUpdate re-derives the whole
        // convert-then-check calculation from the document's OWN current
        // fields inside the query/update itself, so there is no window for a
        // second sale to interleave between "is there enough?" and "take it" —
        // the same guarantee the old single $gte + $inc had, now covering a
        // conditional (break-a-strip) update instead of a plain decrement.
        //
        // Tracks what's been deducted so it can be restored if a later item in
        // the same sale fails — the whole sale is rejected, not just the
        // failing item. Undoing is a plain reversal regardless of whether some
        // of the strips taken were broken for conversion: putting back exactly
        // the strips and loose units this sale removed nets back to the exact
        // pre-sale state either way.
        const updatedMedicines = [];
        const deductedItems = [];
        const restoreDeducted = async () => {
            for (const d of deductedItems) {
                await Medicine.findByIdAndUpdate(d.medicineId, {
                    $inc: { stockInStrips: d.stripQty, stockLoose: d.looseQty, stockQuantity: d.baseUnits },
                });
            }
        };

        for (const item of normalizedItems) {
            const med = medsById.get(String(item.medicineId));
            const { filterExpr, updatePipeline } = buildStripLooseMongoUpdate(item.stripQty, item.looseQty);

            const updated = await Medicine.findOneAndUpdate(
                { _id: item.medicineId, pharmacistId: managerId, $expr: filterExpr },
                updatePipeline,
                { new: true }
            );

            if (!updated) {
                await restoreDeducted();
                // Re-read current stock for a precise, honest message — the
                // pre-loop snapshot in `med` doesn't reflect the atomic update
                // that just failed, and could be stale if an earlier line in
                // THIS same sale already touched the same medicine.
                const current = await Medicine.findById(item.medicineId).select('stockInStrips stockLoose');
                return res.status(409).json({
                    success: false,
                    message: `Insufficient stock for ${med?.name || 'this medicine'}. Available: ${current?.stockInStrips ?? 0} strips, ${current?.stockLoose ?? 0} loose.`,
                    code: 'INSUFFICIENT_STOCK',
                });
            }

            deductedItems.push({
                medicineId: item.medicineId,
                stripQty: item.stripQty,
                looseQty: item.looseQty,
                baseUnits: item.stripQty * (updated.unitsPerStrip || 1) + item.looseQty,
            });
            updatedMedicines.push({ updated, item });
        }

        // Priced entirely from the documents just updated, never from the
        // client. stripPrice is null on a medicine nobody has opened the
        // updated Add/Edit form for yet; fall back to the legacy `price` so an
        // unconfigured medicine still sells for the same amount it always did
        // (mirrors scripts/migrateLooseStripStock.js's own backfill rule).
        // ─── Batch B2 — cost of goods sold, per line ─────────────────────────
        // Which lots each line drew from, and at what cost, frozen now.
        //
        // NOTHING HERE MAY FAIL THE SALE. A customer is at the counter and the
        // stock has already been deducted; refusing the sale because a cost
        // ledger write failed would be the wrong trade every time. So each
        // line is wrapped individually: on failure the line is recorded
        // cost-unknown and the work is parked in PendingCostSnapshot, which
        // utils/costSnapshotRetry.js drains on startup and every five minutes.
        // Until it succeeds that line's revenue shows under the profit
        // dashboard's `unknownCostRevenue`, never as free margin.
        //
        // Batches are counted in STRIPS (a goods receipt arrives as sealed
        // strips — see routes/purchases.js), so only stripQty draws off a lot.
        // Loose units sold from a broken strip are already paid for by the
        // strip that was broken, and charging them again would double-count.
        const costByMedicine = new Map();
        const pendingSnapshots = [];
        for (const { updated, item } of updatedMedicines) {
            const key = String(updated._id);
            try {
                const { consumption, shortfall } = await resolveBatchesForSale({
                    medicineId: updated._id,
                    pharmacistId: managerId,
                    quantity: item.stripQty,
                });
                await commitBatchConsumption(consumption);
                costByMedicine.set(key, {
                    batchConsumption: consumption,
                    cogs: cogsOf(consumption),
                    // Known only when every strip sold is backed by a lot. A
                    // partially-covered line would otherwise report the cost of
                    // two strips against the revenue of five.
                    costKnown: item.stripQty > 0 && shortfall === 0,
                });
            } catch (costError) {
                costByMedicine.set(key, { batchConsumption: [], cogs: 0, costKnown: false });
                // medicineBatchId null — the lot was never chosen, so the retry
                // worker resolves it from scratch rather than replaying a
                // decision that was never made.
                pendingSnapshots.push({
                    medicineId: updated._id,
                    medicineBatchId: null,
                    quantityConsumed: item.stripQty,
                    costAtSale: 0,
                    lastError: String(costError?.message || costError).slice(0, 300),
                });
            }
        }

        // Priced entirely from the documents just updated, never from the
        // client. stripPrice is null on a medicine nobody has opened the
        // updated Add/Edit form for yet; fall back to the legacy `price` so an
        // unconfigured medicine still sells for the same amount it always did
        // (mirrors scripts/migrateLooseStripStock.js's own backfill rule).
        const saleLines = updatedMedicines.map(({ updated, item }) => {
            const stripPriceEffective = updated.stripPrice ?? updated.price ?? 0;
            const loosePriceEffective = updated.loosePrice ?? 0;
            const totalPrice = item.stripQty * stripPriceEffective + item.looseQty * loosePriceEffective;
            const quantity = item.stripQty * (updated.unitsPerStrip || 1) + item.looseQty;
            const cost = costByMedicine.get(String(updated._id)) || { batchConsumption: [], cogs: 0, costKnown: false };
            return {
                medicineId: updated._id,
                name: updated.name,
                // Kept for every existing reader that sums order.items[].quantity/
                // unitPrice (shift totals, branch revenue, top-employee ranks) —
                // quantity is the total in base units, unitPrice its blended average.
                quantity,
                unitPrice: quantity > 0 ? totalPrice / quantity : 0,
                totalPrice,
                requiresPrescription: !!updated.prescriptionRequired,
                isControlledDrug: !!updated.isControlledDrug,
                stripQty: item.stripQty,
                looseQty: item.looseQty,
                batchConsumption: cost.batchConsumption,
                cogs: cost.cogs,
                costKnown: cost.costKnown,
            };
        });
        // Subtotal from the freshly-updated Medicine documents, then the
        // discount recomputed from it — never the client's arithmetic.
        // Rounded to the paisa so the stored figures and the printed receipt
        // cannot disagree in the last digit (10% of 550.10 is otherwise
        // 55.010000000000005).
        const round2 = (n) => Math.round(n * 100) / 100;
        const subtotal = round2(saleLines.reduce((sum, line) => sum + line.totalPrice, 0));
        const discountAmount = round2((subtotal * discountPercent) / 100);
        const totalAmount = round2(subtotal - discountAmount);

        // All stock deductions succeeded → create the walk-in order.
        // No prescription upload is required for cashier/walk-in sales — the
        // pharmacy staff verifies the physical prescription in person.
        let order;
        try {
            order = await Order.create({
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
                paymentMethod: paymentMethod === 'card' ? 'card' : 'cash',
                paymentStatus: 'Paid',
                orderStatus: 'Delivered',
                deliveryAddress: 'Walk-in sale',
                contactNumber: '',
            });
        } catch (createError) {
            await restoreDeducted();
            throw createError;
        }

        // Park any cost snapshot that failed above, now that there is an
        // orderId to attach it to. Guarded for the same reason as the socket
        // emit below: the sale is already committed, so a failure to queue
        // must not turn a completed walk-in into a 500 that makes the cashier
        // ring it up twice. Worst case the line simply stays cost-unknown.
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
            message: 'Sale completed',
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to complete sale' });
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
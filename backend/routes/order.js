import express from 'express';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect, authorize, checkApproval, approvedRider } from '../middleware/auth.js';
import { startDispatch, cancelDispatch, acceptDispatch } from '../utils/dispatch.js';
import { refuseIfControlled } from '../utils/controlledBlock.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { uploadPrescription } from '../middleware/upload.js';
import { emitTo } from '../socket.js';
import { sendOrderConfirmation, sendOrderStatusUpdate } from '../utils/email.js';
import {
    REVENUE_STATUSES,
    isValidQuantity,
    resolvePickupAddress,
    restoreOrderStock,
    validateTransition,
} from '../utils/orderFlow.js';
import { assertUsablePrescription } from '../utils/prescriptions.js';
import { normalizeLegacyStock } from '../utils/medicinePricing.js';
import { syncBaseStockFromLegacy } from '../utils/baseUnits.js';
import { resolveLineUnits, resolveLegacyQuantity, deductAndConsume, StockRefused } from '../utils/saleConsumption.js';
import { asString } from '../utils/sanitize.js';
import { generateOtp, isOtpExpired } from '../utils/otp.js';
import { notifyUser, notifyBranch } from '../utils/notify.js';
import { COD_CAP, MIN_DELIVERY_ORDER, minOrderMessage } from '../utils/riderPay.js';
import { outstandingCodForRider, UNDEPOSITED_COD_MATCH, COD_CASH_SUM } from '../utils/riderCod.js';
import { previewUpdate } from '../utils/chatPreview.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import RiderReview from '../models/RiderReview.js';
import { LIVE_ORDER_STATUSES } from '../utils/chatGuard.js';
import { resolveOrderEndpoints } from '../utils/geo.js';
import { fetchRoute } from '../utils/osrm.js';
import { getRoute, setRoute, progressFor, clearRoute } from '../utils/routeStore.js';

// How long a rider has to answer an offer. Stored on the order as an absolute
// deadline so the window survives a restart and cannot be extended by a slow push.
const RIDER_OFFER_WINDOW_MS = 30 * 1000;

const router = express.Router();

// ─── USER ROUTES ──────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/orders/user:
 *   post:
 *     summary: Place a new order (User only)
 *     description: Places an order for one or more medicines. Orders are automatically grouped per pharmacy. Stock is decremented and the pharmacist is notified in real-time.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OrderRequest'
 *           example:
 *             medicines:
 *               - medicineId: 64f1a2b3c4d5e6f7a8b9c0d2
 *                 quantity: 2
 *               - medicineId: 64f1a2b3c4d5e6f7a8b9c0d5
 *                 quantity: 1
 *             deliveryAddress:
 *               street: 123 Main Street
 *               city: Karachi
 *               state: Sindh
 *               zipCode: "75000"
 *             contactNumber: 0300-1234567
 *             paymentMethod: COD
 *     responses:
 *       201:
 *         description: Order(s) placed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 1
 *                 message:
 *                   type: string
 *                   example: Order placed successfully
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Order'
 *       400:
 *         description: No medicines provided or insufficient stock
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             examples:
 *               NoMedicines:
 *                 value:
 *                   success: false
 *                   message: No medicines in order
 *               InsufficientStock:
 *                 value:
 *                   success: false
 *                   message: Insufficient stock for Panadol Extra
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         description: Medicine not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               success: false
 *               message: Medicine not found
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.post('/user', protect, authorize('user'), async (req, res) => {
    const session = await mongoose.startSession();
    try {
        // Accept the new `items` shape (cart checkout) or the legacy `medicines`
        // shape (single-item Buy Now flows in home.jsx/Emergency.jsx/medicines.jsx)
        // — both are arrays of {medicineId, ...}.
        const rawItems = req.body.items || req.body.medicines;
        const { deliveryAddress, contactNumber, paymentMethod, prescriptionUrl } = req.body;
        // Whitelist rather than passing the raw body value into the enum — anything
        // that isn't an explicit pickup request stays on the existing online flow.
        const orderType = req.body.orderType === 'pickup' ? 'pickup' : 'online';

        if (!rawItems || rawItems.length === 0) {
            return res.status(400).json({ success: false, message: 'No medicines in order' });
        }
        if (rawItems.some((item) => !item.medicineId)) {
            return res.status(400).json({ success: false, message: 'Every item must reference a medicine' });
        }

        // ─── Batch F3 — the SAME unit resolver every buy point uses ───────────
        // Every customer buy point (browse, pharmacy detail, emergency, cart/
        // checkout) now sends `units: [{unitName, quantity}]`, resolved against
        // that medicine's own sellable packLevels exactly as the POS cart is.
        // Two older shapes are still accepted so nothing that already worked
        // silently breaks: a `{stripQty, looseQty}` split (translated into
        // Strip/base-unit entries) and a bare `quantity` (the base unit,
        // loose units in the old sense — see resolveLegacyQuantity).
        const medIds = rawItems.map((i) => i.medicineId);
        const medsById = new Map(
            (await Medicine.find({
                _id: { $in: medIds },
                // A client can retain or guess an id even after the storefront
                // hides it, so enforce the review gate again at checkout.
                needsReview: { $ne: true },
            })
                .select('_id name price prescriptionRequired isControlledDrug unitsPerStrip stripPrice loosePrice '
                    + 'baseUnit packLevels dosageForm packSize pharmacistId'))
                .map((m) => [m._id.toString(), m])
        );

        // Controlled substances are never sold online — delivery or pickup, cash
        // or card. Refused before anything is parsed, priced or deducted.
        if (await refuseIfControlled(req, res, medsById.values())) return;

        const parsedItems = [];
        for (const raw of rawItems) {
            const med = medsById.get(String(raw.medicineId));
            if (!med) {
                return res.status(404).json({ success: false, message: `Medicine not found: ${raw.medicineId}` });
            }

            let baseQty;
            let lineTotalPrice;
            try {
                if (Array.isArray(raw.units) && raw.units.length > 0) {
                    ({ baseQty, lineTotalPrice } = resolveLineUnits(med, raw.units));
                } else if (raw.stripQty !== undefined || raw.looseQty !== undefined) {
                    const stripQty = Number(raw.stripQty) || 0;
                    const looseQty = Number(raw.looseQty) || 0;
                    if (!Number.isInteger(stripQty) || stripQty < 0 || !Number.isInteger(looseQty) || looseQty < 0) {
                        return res.status(400).json({ success: false, message: 'Strip and loose quantities must be whole numbers of 0 or more' });
                    }
                    const baseUnitName = med.packLevels?.[0]?.unitName || med.baseUnit || 'Tablet';
                    ({ baseQty, lineTotalPrice } = resolveLineUnits(med, [
                        { unitName: 'Strip', quantity: stripQty },
                        { unitName: baseUnitName, quantity: looseQty },
                    ]));
                } else {
                    const quantity = Number(raw.quantity);
                    if (!isValidQuantity(quantity)) {
                        return res.status(400).json({ success: false, message: 'Each quantity must be a whole number between 1 and 1000' });
                    }
                    ({ baseQty, lineTotalPrice } = resolveLegacyQuantity(med, quantity));
                }
            } catch (err) {
                if (err instanceof StockRefused) {
                    return res.status(400).json({ success: false, message: err.message });
                }
                throw err;
            }

            if (baseQty <= 0) {
                return res.status(400).json({ success: false, message: `${med.name}: every item needs a quantity` });
            }
            if (baseQty > 1000) {
                return res.status(400).json({ success: false, message: `${med.name}: line total must be 1000 units or fewer` });
            }

            parsedItems.push({
                medicineId: raw.medicineId,
                med,
                baseQty,
                lineTotalPrice,
                unitsSold: Array.isArray(raw.units) ? raw.units : undefined,
            });
        }

        // Delivery minimum, on the medicine subtotal alone (never the delivery
        // fee). Checked before anything is deducted. Pickup has no delivery.
        if (orderType === 'online') {
            const subtotal = parsedItems.reduce((sum, i) => sum + i.lineTotalPrice, 0);
            if (subtotal < MIN_DELIVERY_ORDER) {
                return res.status(400).json({
                    success: false,
                    code: 'MIN_ORDER_NOT_MET',
                    message: minOrderMessage(),
                    minimum: MIN_DELIVERY_ORDER,
                    subtotal,
                });
            }
        }

        // All items from one pharmacy — checked here, before anything is
        // deducted, exactly as before.
        const distinctPharmacists = new Set(parsedItems.map((i) => String(i.med.pharmacistId)));
        if (distinctPharmacists.size > 1) {
            return res.status(400).json({ success: false, message: 'All items in an order must be from the same pharmacy' });
        }
        const pharmacistId = String(parsedItems[0].med.pharmacistId);

        // Public listings only show approved pharmacies. Preserve that rule for
        // direct API callers too, otherwise a retained medicine id could create
        // an order for a pharmacist whose account was later unapproved.
        const pharmacist = await User.findOne({
            _id: pharmacistId,
            role: 'pharmacist',
            isApproved: true,
        }).select('_id');
        if (!pharmacist) {
            return res.status(404).json({ success: false, message: 'Pharmacy is not available' });
        }

        const needsPrescription = parsedItems.some((i) => i.med.prescriptionRequired);
        // A truthy check used to be the whole gate here, so the literal string "x"
        // was enough to order a prescription-only medicine. The helper confirms the
        // URL is a real upload on disk that no other customer has already claimed.
        // Checked BEFORE anything is deducted — a bad prescription now fails fast
        // rather than unwinding a completed deduction.
        let verifiedPrescriptionUrl = '';
        if (needsPrescription) {
            const check = await assertUsablePrescription(prescriptionUrl, req.user.id);
            if (!check.ok) {
                return res.status(400).json({ success: false, message: check.message });
            }
            verifiedPrescriptionUrl = check.url;
        }

        const pickupAddress = orderType === 'pickup' ? await resolvePickupAddress(pharmacistId) : '';

        // Thrown to abort the transaction with a message the customer can act
        // on, rather than a bare 500.
        class OrderRefused extends Error {
            constructor(status, body) { super(body.message); this.status = status; this.body = body; }
        }

        let order;
        let totalAmount = 0;
        try {
            await session.withTransaction(async () => {
                totalAmount = 0;
                const resolvedItems = [];
                const medIdsForSession = parsedItems.map((i) => i.medicineId);

                // Pre-strip-era records hold all their stock in `stockQuantity`
                // with both strip fields at 0; syncBaseStockFromLegacy then
                // derives stockInBase from strips/loose — same bootstrap the
                // POS runs before every sale.
                await normalizeLegacyStock(Medicine, medIdsForSession, session);
                await syncBaseStockFromLegacy(Medicine, medIdsForSession, session);

                for (const item of parsedItems) {
                    let result;
                    try {
                        // Batch F3 — the SAME deduct-and-draw-from-lots function
                        // the POS sale calls. No pharmacistId filter: the
                        // customer names only a medicineId, never a pharmacy —
                        // deductAndConsume derives the owning pharmacy from the
                        // medicine document itself for the FEFO/lot lookup.
                        result = await deductAndConsume({
                            medicineId: item.medicineId,
                            baseQty: item.baseQty,
                            session,
                        });
                    } catch (err) {
                        if (err instanceof StockRefused) {
                            throw new OrderRefused(err.code === 'INSUFFICIENT_STOCK' ? 409 : 400, {
                                success: false, message: err.message, code: err.code,
                            });
                        }
                        throw err;
                    }

                    const { updated } = result;
                    const unitsPerStrip = updated.unitsPerStrip || 1;
                    const quantity = item.baseQty;
                    const totalPrice = item.lineTotalPrice;
                    const unitPrice = quantity > 0 ? Math.round((totalPrice / quantity) * 100) / 100 : 0;

                    resolvedItems.push({
                        medicineId: updated._id,
                        name: updated.name,
                        quantity,
                        unitPrice,
                        totalPrice,
                        requiresPrescription: !!updated.prescriptionRequired,
                        isControlledDrug: !!updated.isControlledDrug,
                        // Derived purely for any reader still expecting the
                        // strip/loose split (receipts, invoices); the
                        // authoritative record of what was actually bought is
                        // `unitsSold`.
                        stripQty: Math.floor(quantity / unitsPerStrip),
                        looseQty: quantity % unitsPerStrip,
                        unitsSold: item.unitsSold || [],
                        batchConsumption: result.batchConsumption,
                        cogs: result.cogs,
                        costKnown: result.costKnown,
                    });
                    totalAmount += totalPrice;
                }
                totalAmount = Math.round(totalAmount * 100) / 100;

                const [created] = await Order.create([{
                    customerId: req.user.id,
                    customerName: req.user.name,
                    pharmacistId,
                    items: resolvedItems,
                    totalAmount,
                    paymentStatus: paymentMethod === 'COD' ? 'COD' : 'Pending',
                    // Previously omitted, so every COD order fell through to the
                    // schema default of 'online' and the COD/online revenue
                    // split in GET /pharmacy/revenue and ceo/branch/:id/revenue
                    // was structurally wrong — codRevenue could only ever
                    // report zero.
                    paymentMethod: paymentMethod === 'COD' ? 'cod' : 'online',
                    orderType,
                    // A pickup order has no delivery address — the customer
                    // collects it.
                    deliveryAddress: orderType === 'pickup' ? undefined : deliveryAddress,
                    pickupAddress,
                    contactNumber,
                    prescriptionUrl: verifiedPrescriptionUrl,
                    hasPrescription: !!verifiedPrescriptionUrl,
                }], { session, ordered: true });
                order = created;
            });
        } catch (txErr) {
            if (txErr instanceof OrderRefused) {
                return res.status(txErr.status).json(txErr.body);
            }
            throw txErr;
        }

        // Send order confirmation email to customer (non-critical)
        try {
            await sendOrderConfirmation(req.user.email, order);
        } catch (e) { /* email non-critical */ }

        // Room-based so it reaches every tab the manager has open, and the CEO
        // of the branch sees the same event across their pharmacies.
        await notifyBranch(pharmacistId, {
            type: 'order_placed',
            title: 'New Order Received',
            body: `New order from ${req.user.name} — Rs. ${totalAmount}`,
            relatedId: order._id,
        });

        // The notification alone only raised a toast: nothing in the client turns
        // a `newNotification` into a refetch, so a brand-new order did not appear
        // on the manager's Orders board until they refreshed the page.
        emitTo(`pharmacy_${pharmacistId}`, 'order_update', {
            orderId: order._id,
            status: order.orderStatus,
        });

        res.status(201).json({ success: true, count: 1, data: [order], message: 'Order placed successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to place order' });
    } finally {
        await session.endSession();
    }
});

/**
 * @swagger
 * /api/orders/upload-prescription:
 *   post:
 *     summary: Upload a prescription image/PDF for a prescription-required order (User only)
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               prescription:
 *                 type: string
 *                 format: binary
 *     responses:
 *       201:
 *         description: Prescription uploaded
 *       400:
 *         description: No file provided
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post('/upload-prescription', protect, uploadPrescription.single('prescription'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, message: 'No prescription file provided' });
    }
    res.status(201).json({ success: true, prescriptionUrl: `/uploads/prescriptions/${req.file.filename}` });
});

/**
 * @swagger
 * /api/orders/user/my:
 *   get:
 *     summary: Get all orders for the logged-in user
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of the user's orders (newest first)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 3
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Order'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/user/my', protect, authorize('user'), async (req, res) => {
    try {
        // `+deliveryOTP` is one of only two places that re-adds the select:false
        // handover code, and it is the legitimate one: this is the customer
        // reading their OWN order, and they are the person who has to read the
        // code out to the rider. The rider's own endpoints never project it.
        // returnOTP stays hidden — that one belongs to the pharmacy manager.
        // 'latitude longitude address' added for Live Tracking: the map's route
        // needs a start point, and the pharmacy's own coordinates are it.
        const orders = await Order.find({ customerId: req.user.id })
            .select('+deliveryOTP')
            .populate('pharmacistId', 'pharmacyName name latitude longitude address')
            .populate('riderId', 'name phone rating documents.riderPhoto')
            .sort({ createdAt: -1 });

        // Which of these deliveries has already been rated. One query for the whole
        // page rather than one per order — and it is what stops the review popup
        // reappearing on every refetch after the customer has submitted or skipped.
        const reviewed = new Set(
            (await RiderReview.find({
                customerId: req.user.id,
                orderId: { $in: orders.map((o) => o._id) },
            }).select('orderId')).map((r) => String(r.orderId))
        );

        // The code is only meaningful while the rider is at the door and it has
        // not yet been used. Stripping it otherwise keeps a stale code out of the
        // customer's order history.
        const data = orders.map((order) => {
            const plain = order.toObject();
            const live = order.orderStatus === 'Dispatched'
                && !!order.otpIssuedAt
                && !order.otpVerified
                && !isOtpExpired(order.otpIssuedAt);
            if (!live) delete plain.deliveryOTP;
            plain.otpActive = live;
            plain.riderReviewed = reviewed.has(String(order._id));
            return plain;
        });

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch orders' });
    }
});

/**
 * @swagger
 * /api/orders/pharmacy/revenue:
 *   get:
 *     summary: Get pharmacy revenue stats (Pharmacist only)
 *     description: Returns total revenue, order counts, COD/online breakdown, and monthly revenue for the last 6 months. Only DELIVERED orders count as revenue.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Revenue statistics
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     totalRevenue:
 *                       type: number
 *                       example: 4500
 *                     totalOrders:
 *                       type: number
 *                       example: 10
 *                     pendingOrders:
 *                       type: number
 *                       example: 2
 *                     codRevenue:
 *                       type: number
 *                       example: 2500
 *                     onlineRevenue:
 *                       type: number
 *                       example: 2000
 *                     monthlyRevenue:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           month:
 *                             type: string
 *                             example: "Jan 2026"
 *                           amount:
 *                             type: number
 *                             example: 1500
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/pharmacy/revenue', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const pharmacistId = req.user.id;

        // Pending order count across ALL delivered-history orders
        const allOrders = await Order.find({ pharmacistId }).select('orderStatus updatedAt createdAt totalAmount paymentMethod');
        const pendingOrders = allOrders.filter(o => o.orderStatus === 'Pending').length;

        // ── Date filtering ──────────────────────────────────────────────
        const { period, startDate, endDate } = req.query;
        const hasPeriod = ['week', 'month', 'year'].includes(period);
        const hasRange = Boolean(startDate && endDate);
        const isFiltered = hasPeriod || hasRange;

        let start = null;
        let end = null;

        if (hasPeriod) {
            const days = period === 'week' ? 7 : period === 'month' ? 30 : 365;
            end = new Date();
            start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
        } else if (hasRange) {
            start = new Date(startDate);
            end = new Date(endDate);
            end.setHours(23, 59, 59, 999); // include the full end day
            if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) {
                return res.status(400).json({ success: false, message: 'Invalid date range: startDate must be on or before endDate' });
            }
        }

        // Completed orders within range (all if unfiltered), filtered by updatedAt.
        // Pickup orders finish at 'picked_up', so both terminal states count.
        const deliveredOrders = allOrders.filter(o => {
            if (!REVENUE_STATUSES.includes(o.orderStatus)) return false;
            if (!isFiltered) return true;
            const d = new Date(o.updatedAt || o.createdAt);
            return d >= start && d <= end;
        });

        const totalOrders = deliveredOrders.length;
        const totalRevenue = deliveredOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
        const codRevenue = deliveredOrders
            .filter(o => o.paymentMethod === 'cod')
            .reduce((sum, o) => sum + (o.totalAmount || 0), 0);
        const onlineRevenue = deliveredOrders
            .filter(o => o.paymentMethod === 'online')
            .reduce((sum, o) => sum + (o.totalAmount || 0), 0);

        // ── Breakdown grouping ──────────────────────────────────────────
        let breakdown = [];
        let periodLabel = null;

        if (isFiltered) {
            const DAY_MS = 24 * 60 * 60 * 1000;
            const rangeDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS));
            const granularity = rangeDays <= 7 ? 'day' : rangeDays <= 90 ? 'week' : 'month';

            const labelOf = (d) => {
                if (granularity === 'day') return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
                if (granularity === 'week') return `Week ${isoWeekNumber(d)}`;
                return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
            };
            const keyOf = (d) => {
                if (granularity === 'day') return d.toISOString().slice(0, 10);
                if (granularity === 'week') return `${d.getFullYear()}-W${isoWeekNumber(d)}`;
                return `${d.getFullYear()}-${d.getMonth()}`;
            };

            const buckets = buildBuckets(rangeDays, granularity, start, end, keyOf, labelOf);

            deliveredOrders.forEach((o) => {
                const d = new Date(o.updatedAt || o.createdAt);
                const key = keyOf(d);
                if (!buckets.has(key)) buckets.set(key, { label: labelOf(d), revenue: 0, orders: 0, cod: 0, online: 0 });
                const b = buckets.get(key);
                const amt = o.totalAmount || 0;
                b.revenue += amt;
                b.orders += 1;
                if (o.paymentMethod === 'cod') b.cod += amt;
                else if (o.paymentMethod === 'online') b.online += amt;
            });

            breakdown = Array.from(buckets.values());

            periodLabel = hasPeriod
                ? (period === 'week' ? 'Last 7 Days' : period === 'month' ? 'Last 30 Days' : 'Last 365 Days')
                : `${fmtPeriodDate(start)} - ${fmtPeriodDate(end)}`;
        }

        // Monthly breakdown (last 6 months) — kept for backward compatibility
        const monthlyRevenue = [];
        const now = new Date();
        for (let i = 5; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const monthName = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
            const monthOrders = allOrders.filter(o => {
                if (!REVENUE_STATUSES.includes(o.orderStatus)) return false;
                const orderDate = new Date(o.updatedAt || o.createdAt);
                return orderDate.getMonth() === d.getMonth() && orderDate.getFullYear() === d.getFullYear();
            });
            const monthTotal = monthOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
            monthlyRevenue.push({ month: monthName, amount: monthTotal });
        }

        res.status(200).json({
            success: true,
            data: {
                totalRevenue,
                totalOrders,
                ...(!isFiltered && { pendingOrders }),
                codRevenue,
                onlineRevenue,
                monthlyRevenue,
                period: isFiltered ? { start, end, label: periodLabel } : undefined,
                breakdown,
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// Helpers for revenue date filtering
function isoWeekNumber(d) {
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - dayNum + 3);
    const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
    const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
    return 1 + Math.round((date - firstThursday) / (7 * 24 * 60 * 60 * 1000));
}

function buildBuckets(rangeDays, granularity, start, end, keyOf, labelOf) {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const buckets = new Map();
    let cur = new Date(start);
    if (granularity === 'month') cur = new Date(cur.getFullYear(), cur.getMonth(), 1);
    const step = granularity === 'day' ? 1 : granularity === 'week' ? 7 : 30;
    let iters = 0;
    while (cur <= end && iters < 400) {
        buckets.set(keyOf(new Date(cur)), { label: labelOf(new Date(cur)), revenue: 0, orders: 0, cod: 0, online: 0 });
        if (granularity === 'month') cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
        else cur = new Date(cur.getTime() + step * DAY_MS);
        iters++;
    }
    return buckets;
}

function fmtPeriodDate(d) {
    return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ─── PICKUP HANDOVER (manager OR cashier) ─────────────────────────────────────
// Declared ABOVE the pharmacist-only router.use() block below on purpose: this is
// the one order route a cashier may call, since the cashier at the counter is
// usually the person handing the order over.

/**
 * @swagger
 * /api/orders/{id}/pickup-complete:
 *   put:
 *     summary: Mark a pickup order as collected (Pharmacist or Cashier)
 *     description: Sets orderStatus to **picked_up**. Only valid for an order of type `pickup` that is currently `ready_for_pickup`.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order MongoDB ObjectId
 *     responses:
 *       200:
 *         description: Order marked as picked up
 *       400:
 *         description: Not a pickup order, or not in a state that can be collected
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put('/:id/pickup-complete', protect, authorize('pharmacist', 'cashier'), async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        // A manager owns the order; a cashier may complete it if it was assigned to
        // them, or if they simply work at that branch (whoever is on the counter).
        const isOwningPharmacist =
            req.user.role === 'pharmacist' && order.pharmacistId.toString() === req.user.id;
        const isBranchCashier =
            req.user.role === 'cashier' &&
            (order.assignedTo?.toString() === req.user.id ||
                (!!req.user.parentId && order.branchId?.toString() === req.user.parentId.toString()));

        if (!isOwningPharmacist && !isBranchCashier)
            return res.status(403).json({ success: false, message: 'Not authorized to complete this pickup' });

        if (order.orderType !== 'pickup')
            return res.status(400).json({ success: false, message: 'Not a pickup order' });

        const transition = validateTransition(order, 'picked_up');
        if (!transition.ok)
            return res.status(400).json({ success: false, message: transition.message });

        order.orderStatus = 'picked_up';
        await order.save();

        emitTo(`user_${order.customerId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', { orderId: order._id, status: order.orderStatus });

        // Both the customer and the branch manager want to know the handover
        // happened — the manager's copy is what closes the loop on their board.
        const pickedUpPayload = {
            type: 'order_picked_up',
            title: 'Order Picked Up',
            body: `Order ${order.orderId} has been collected by the customer.`,
            relatedId: order._id,
        };
        await notifyUser({ ...pickedUpPayload, userId: order.customerId });
        await notifyBranch(order.pharmacistId, pickedUpPayload);

        res.json({ success: true, data: order, message: 'Order marked as picked up' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to complete pickup' });
    }
});


/**
 * @swagger
 * /api/orders/{id}/resend-otp:
 *   post:
 *     summary: Re-issue the delivery code for the customer's own order
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: A fresh code was issued }
 *       400: { description: No rider is at the door, or the cooldown has not elapsed }
 */
// @route   POST /api/orders/:id/resend-otp  @access Private/User
//
// Backs the "Resend" button on the customer's tracking card, for when the code
// scrolled away or expired while the rider was standing there. Rate limited by a
// server-side cooldown rather than by the button's own timer, so a replayed
// request cannot be used to churn codes.
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

router.post('/:id/resend-otp', protect, authorize('user'), async (req, res) => {
    try {
        const order = await Order.findOne({ _id: req.params.id, customerId: req.user.id })
            .select('+deliveryOTP');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (order.orderStatus !== 'Dispatched' || !order.riderId) {
            return res.status(400).json({
                success: false,
                message: 'A code is only issued once your rider is on the way',
            });
        }
        if (order.otpVerified) {
            return res.status(400).json({ success: false, message: 'This delivery is already confirmed' });
        }
        if (!order.otpIssuedAt) {
            return res.status(400).json({
                success: false,
                message: 'Your rider has not reported arriving yet',
            });
        }

        const since = Date.now() - new Date(order.otpIssuedAt).getTime();
        if (since < OTP_RESEND_COOLDOWN_MS) {
            const wait = Math.ceil((OTP_RESEND_COOLDOWN_MS - since) / 1000);
            return res.status(429).json({
                success: false,
                message: `Please wait ${wait}s before requesting another code`,
                retryAfterSeconds: wait,
            });
        }

        const otp = generateOtp();
        const now = new Date();
        order.deliveryOTP = otp;
        order.otpIssuedAt = now;
        // A fresh code resets the rider's guess budget: the failures counted
        // against the old code should not spend attempts on this one.
        order.otpAttempts = 0;
        await order.save();

        emitTo(`user_${order.customerId}`, 'delivery_otp_generated', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            otp,
            issuedAt: now,
            resent: true,
        });
        emitTo(`user_${order.riderId}`, 'delivery_otp_reveal', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            message: 'The customer generated a new code — ask them again',
        });

        res.json({ success: true, message: 'A new code has been issued', data: { otp, issuedAt: now } });
    } catch (error) {
        console.error('Error resending delivery OTP:', error);
        res.status(500).json({ success: false, message: 'Failed to resend code' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/contact-share:
 *   post:
 *     summary: Allow or refuse sharing your phone number with the rider
 *     tags: [Orders]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Decision recorded }
 *       400: { description: No request pending, or the delivery is over }
 */
// @route   POST /api/orders/:id/contact-share  @access Private/User
//
// The customer's answer to the rider's in-chat request. On a grant the number is
// also written into the delivery chat as an ordinary message, so the transcript
// records what was shared and when — the rider reads it there rather than being
// handed it out of band.
router.post('/:id/contact-share', protect, authorize('user'), async (req, res) => {
    try {
        const { grant } = req.body;
        if (typeof grant !== 'boolean') {
            return res.status(400).json({ success: false, message: 'grant must be true or false' });
        }

        const order = await Order.findOne({ _id: req.params.id, customerId: req.user.id });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (!order.riderId) {
            return res.status(400).json({ success: false, message: 'This order has no rider' });
        }
        if (!LIVE_ORDER_STATUSES.includes(order.orderStatus)) {
            return res.status(400).json({
                success: false,
                message: 'This delivery is no longer active',
            });
        }
        if (order.contactShareStatus !== 'requested') {
            return res.status(400).json({
                success: false,
                message: order.contactShareStatus === 'granted'
                    ? 'You have already shared your number for this delivery'
                    : 'Your rider has not asked for your number',
            });
        }

        order.contactShareStatus = grant ? 'granted' : 'declined';
        order.contactShareAt = new Date();
        await order.save();

        if (grant) {
            // The number the customer gave for THIS delivery, which is the one the
            // rider needs — `User.phone` is blank on most accounts.
            const number = order.contactNumber || req.user.phone || '';
            const thread = await Conversation.findOne({
                orderId: order._id,
                scope: 'order_customer',
            });
            if (thread && number) {
                const text = `My number is ${number}`;
                const message = await Message.create({
                    conversationId: thread._id,
                    sender: req.user.id,
                    receiver: order.riderId,
                    content: text,
                });
                await Conversation.updateOne({ _id: thread._id }, { $set: previewUpdate(message) });
                const populated = await Message.findById(message._id)
                    .populate('sender', 'name role pharmacyName')
                    .populate('receiver', 'name role pharmacyName');
                emitTo(`user_${order.riderId}`, 'newMessage', populated);
            }
        }

        emitTo(`user_${order.riderId}`, 'contact_share_result', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            granted: grant,
        });

        res.json({
            success: true,
            message: grant
                ? 'Your number has been shared with your rider'
                : 'Your number stays private',
            data: { contactShareStatus: order.contactShareStatus },
        });
    } catch (error) {
        console.error('Error recording contact share decision:', error);
        res.status(500).json({ success: false, message: 'Failed to record your choice' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/delivery-coords:
 *   post:
 *     summary: Save the customer's own device position as the delivery point
 *     tags: [Orders]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Saved }
 *       400: { description: Order is not a live delivery }
 */
// @route   POST /api/orders/:id/delivery-coords  @access Private/User
//
// The customer is the one standing at the delivery address looking at this page,
// so their own browser position is the best point the app can get — better than
// geocoding the free-text address, which utils/geo.js only falls back to when
// this was never called. Only ever upgrades the source: a 'customer_gps' point,
// once set, is never quietly replaced by a later geocode.
router.post('/:id/delivery-coords', protect, authorize('user'), async (req, res) => {
    try {
        const lat = Number(req.body?.lat);
        const lng = Number(req.body?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
            return res.status(400).json({ success: false, message: 'lat and lng are required numbers' });
        }

        const order = await Order.findOne({ _id: req.params.id, customerId: req.user.id });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (!LIVE_ORDER_STATUSES.includes(order.orderStatus)) {
            return res.status(400).json({ success: false, message: 'This order is not a live delivery' });
        }

        if (order.deliveryCoords?.source === 'customer_gps') {
            return res.json({ success: true, message: 'Already have your position', data: order.deliveryCoords });
        }

        order.deliveryCoords = { lat, lng, source: 'customer_gps' };
        await order.save();

        res.json({ success: true, data: order.deliveryCoords });
    } catch (error) {
        console.error('Error saving delivery coordinates:', error);
        res.status(500).json({ success: false, message: 'Failed to save your location' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/tracking:
 *   get:
 *     summary: Resolved route, rider position, progress and ETA for one delivery
 *     tags: [Orders]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Tracking snapshot }
 */
// @route   GET /api/orders/:id/tracking  @access Private/User
//
// One call gets the whole picture; the page then listens for 'rider_moved' on the
// socket for live updates rather than polling this. The route itself is fetched
// at most once per order (utils/routeStore.js) — OpenRouteService's fallback tier
// is rate-limited to 30 requests per 15 minutes per IP, which a poll would exhaust
// in under three minutes.
router.get('/:id/tracking', protect, authorize('user'), async (req, res) => {
    try {
        const order = await Order.findOne({ _id: req.params.id, customerId: req.user.id })
            .populate('pharmacistId', 'pharmacyName name latitude longitude address zone')
            .populate('riderId', 'name phone rating documents.riderPhoto');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (!order.riderId) {
            return res.status(400).json({ success: false, message: 'No rider assigned yet' });
        }

        let route = getRoute(order._id);
        if (!route && LIVE_ORDER_STATUSES.includes(order.orderStatus)) {
            const { from, to, fromSource, toSource } = await resolveOrderEndpoints(order);
            const fetched = await fetchRoute(from[1], from[0], to[1], to[0]);
            setRoute(order._id, fetched);
            route = getRoute(order._id);
            route.fromSource = fromSource;
            route.toSource = toSource;
        }

        const progress = route ? progressFor(order._id) : null;

        res.json({
            success: true,
            data: {
                orderStatus: order.orderStatus,
                rider: order.riderId,
                route: route ? { points: route.points, source: route.source } : null,
                endpointSources: route ? { from: route.fromSource, to: route.toSource } : null,
                progress,
            },
        });
    } catch (error) {
        console.error('Error fetching tracking data:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch tracking data' });
    }
});

/**
 * @swagger
 * /api/orders/{orderId}/rider-accept:
 *   post:
 *     summary: Claim a broadcast delivery (Rider only)
 *     description: >
 *       First rider to call this on an 'available_for_pickup' order wins. The claim is
 *       one conditional update, so simultaneous accepts yield exactly one 200; every
 *       other caller gets 409 `{ taken: true }` (or `{ expired: true }` once the window
 *       is over).
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Order claimed; full delivery address included }
 *       409: { description: Already taken, or no longer available }
 */
// @route   POST /api/orders/:orderId/rider-accept  @access Private/Rider
// Declared above the pharmacist-only router.use() block on purpose.
router.post('/:orderId/rider-accept', protect, authorize('rider'), approvedRider, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        const result = await acceptDispatch(req.params.orderId, req.user);
        if (!result.ok) return res.status(result.status).json(result.body);

        const order = result.order;
        res.json({
            success: true,
            message: 'Order accepted',
            data: {
                _id: order._id,
                orderId: order.orderId,
                orderStatus: order.orderStatus,
                customerName: order.customerName,
                // The full address is withheld from the broadcast card and only
                // revealed here, once the rider has actually claimed the order.
                deliveryAddress: order.deliveryAddress,
                totalAmount: order.totalAmount,
                deliveryFee: order.deliveryFee,
                isCod: order.paymentMethod === 'cod',
            },
        });
    } catch (error) {
        console.error('Error accepting broadcast order:', error);
        res.status(500).json({ success: false, message: 'Failed to accept order' });
    }
});

// ─── PHARMACIST ROUTES ────────────────────────────────────────────────────────
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

/**
 * @swagger
 * /api/orders/{id}/return-code:
 *   get:
 *     summary: Read the return handover code for one of this pharmacy's orders
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: The active return code }
 *       404: { description: Order not found, or no return is in progress }
 */
// @route   GET /api/orders/:id/return-code  @access Private/Pharmacist
//
// The manager's counterpart to the customer's `+deliveryOTP` projection above,
// and the second of the only two places that re-add a select:false handover
// code. It exists because the code was previously delivered by writing it into
// a branch-wide notification, which left it readable in cleartext forever; the
// rider's return route now emits it live and this is the durable way back to it.
router.get('/:id/return-code', async (req, res) => {
    try {
        const order = await Order.findOne({ _id: req.params.id, pharmacistId: req.user.id })
            .select('+returnOTP');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        // Same liveness rule the customer's delivery code uses: a code that has
        // expired, or whose return has already closed, is not handed back.
        const live = order.orderStatus === 'Dispatched'
            && !!order.returnOTP
            && !isOtpExpired(order.otpIssuedAt);
        if (!live) {
            return res.status(404).json({ success: false, message: 'No return is in progress for this order' });
        }

        res.json({
            success: true,
            data: {
                orderId: String(order._id),
                orderIdDisplay: order.orderId,
                otp: order.returnOTP,
                issuedAt: order.otpIssuedAt,
            },
        });
    } catch (error) {
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        console.error('Error fetching return code:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch return code' });
    }
});

/**
 * @swagger
 * /api/orders:
 *   get:
 *     summary: Get all orders for the logged-in pharmacist
 *     description: Supports optional filtering by `status` and `paymentStatus` query parameters.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [Pending, Confirmed, Dispatched, Delivered, Rejected]
 *         required: false
 *         description: Filter by order status
 *       - in: query
 *         name: paymentStatus
 *         schema:
 *           type: string
 *           enum: [COD, Pending, Paid]
 *         required: false
 *         description: Filter by payment status
 *     responses:
 *       200:
 *         description: List of pharmacist's orders
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 10
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Order'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/', async (req, res) => {
    try {
        // Coerced to strings: Express parses `?status[$ne]=Rejected` into an
        // object, which would be spliced into the query as an operator. The
        // pharmacistId scope limits the damage, but the filter is still not the
        // one the caller was allowed to ask for.
        const status = asString(req.query.status);
        const paymentStatus = asString(req.query.paymentStatus);
        const query = { pharmacistId: req.user.id };
        if (status) query.orderStatus = status;
        if (paymentStatus) query.paymentStatus = paymentStatus;

        const orders = await Order.find(query)
            .populate('customerId', 'name email')
            // The manager's card shows who handled the order: assignedTo for
            // online/pickup, soldBy for walk-in sales.
            .populate('assignedTo', 'name')
            .populate('soldBy', 'name')
            .sort({ createdAt: -1 });
        res.json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch orders' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/accept:
 *   put:
 *     summary: Accept an order (Pharmacist only)
 *     description: Sets orderStatus to **Confirmed** and sends a real-time notification to the customer.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order MongoDB ObjectId
 *         example: 64f1a2b3c4d5e6f7a8b9c0d4
 *     responses:
 *       200:
 *         description: Order accepted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Order accepted successfully
 *                 data:
 *                   $ref: '#/components/schemas/Order'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.put('/:id/accept', requireSubscription, async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });
        const transition = validateTransition(order, 'Confirmed');
        if (!transition.ok)
            return res.status(400).json({ success: false, message: transition.message });

        order.orderStatus = 'Confirmed';
        await order.save();

        // Room-based socket emits (real-time order update)
        emitTo(`user_${order.customerId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        console.log(`📡 Socket room emit: order_update → user_${order.customerId} & pharmacy_${order.pharmacistId} (${order.orderStatus})`);

        await notifyUser({
            userId: order.customerId,
            type: 'order_confirmed',
            title: 'Order Confirmed',
            body: `Your order ${order.orderId} has been confirmed by the pharmacist.`,
            relatedId: order._id,
        });

        res.json({ success: true, data: order, message: 'Order accepted successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to accept order' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/reject:
 *   put:
 *     summary: Reject an order (Pharmacist only)
 *     description: Sets orderStatus to **Rejected** and notifies the customer.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order MongoDB ObjectId
 *         example: 64f1a2b3c4d5e6f7a8b9c0d4
 *     responses:
 *       200:
 *         description: Order rejected
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Order rejected successfully
 *                 data:
 *                   $ref: '#/components/schemas/Order'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.put('/:id/reject', requireSubscription, async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });
        const transition = validateTransition(order, 'Rejected');
        if (!transition.ok)
            return res.status(400).json({ success: false, message: transition.message });

        // Stock was deducted when the order was placed; rejecting it has to put the
        // units back or they are lost from inventory for good. Safe against a double
        // reject because validateTransition refuses to move an already-terminal order.
        await restoreOrderStock(order);
        // A rejected order is closed, so its cached route is dead weight. Only the
        // delivered and returned paths cleared this, which leaked one entry per
        // order that was rejected after dispatch.
        clearRoute(order._id);
        cancelDispatch(order._id);

        // TODO E-future: reverse currentBalance on credit sale cancellation
        //
        // A credit sale (Batch E1) puts its total onto Customer.currentBalance.
        // Cancelling or returning one does NOT take it back off — the manager
        // has to record an offsetting credit payment by hand. Left manual on
        // purpose for now rather than half-automated: a silent reversal that
        // fired on the wrong status transition would corrupt a khata, which is
        // worse than a documented manual step.
        //
        // In practice this route is not the gap today: credit sales are
        // walk-ins created directly as 'Delivered', so they never pass through
        // here. The gap is that no cancellation path for them exists at all.
        order.orderStatus = 'Rejected';
        await order.save();

        // Room-based socket emits (real-time order update)
        emitTo(`user_${order.customerId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        console.log(`📡 Socket room emit: order_update → user_${order.customerId} & pharmacy_${order.pharmacistId} (${order.orderStatus})`);

        await notifyUser({
            userId: order.customerId,
            type: 'order_rejected',
            title: 'Order Rejected',
            body: `Your order ${order.orderId} has been rejected.`,
            relatedId: order._id,
        });

        res.json({ success: true, data: order, message: 'Order rejected successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to reject order' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/status:
 *   put:
 *     summary: Update order status to any valid state (Pharmacist only)
 *     description: |
 *       Allowed statuses: **Pending**, **Confirmed**, **Dispatched**, **Delivered**, **Rejected**.
 *       Customer receives a real-time notification on status change.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order MongoDB ObjectId
 *         example: 64f1a2b3c4d5e6f7a8b9c0d4
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [Pending, Confirmed, Dispatched, Delivered, Rejected]
 *                 example: Dispatched
 *           example:
 *             status: Dispatched
 *     responses:
 *       200:
 *         description: Status updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Order status updated successfully
 *                 data:
 *                   $ref: '#/components/schemas/Order'
 *       400:
 *         description: Invalid status value
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               success: false
 *               message: Invalid order status
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.put('/:id/status', requireSubscription, async (req, res) => {
    try {
        const { status } = req.body;
        // 'Ready' was missing here even though DELIVERY_NEXT (utils/orderFlow.js)
        // has always allowed Confirmed/Assigned/Preparing -> Ready — a manager
        // marking an order ready themselves, without waiting on a cashier, was
        // rejected by this whitelist before validateTransition below ever got a
        // chance to allow it. 'Assigned' and 'Preparing' are deliberately absent:
        // those are set only by their own dedicated endpoints (rider assignment;
        // routes/cashier.js's pick-confirmation), never by a manager typing a
        // status here.
        const validStatuses = ['Pending', 'Confirmed', 'Ready', 'available_for_pickup', 'Dispatched', 'Delivered', 'Rejected'];
        if (!validStatuses.includes(status))
            return res.status(400).json({ success: false, message: 'Invalid order status' });

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });
        // Pickup orders are graph-validated here, so a manager cannot Dispatch or
        // Deliver one — collection goes through PUT /:id/pickup-complete instead.
        const transition = validateTransition(order, status);
        if (!transition.ok)
            return res.status(400).json({ success: false, message: transition.message });

        // Asking for the broadcast state directly opens the rider broadcast on a
        // Ready order. The conditional update inside startDispatch does the status
        // flip, so it must not be pre-written here.
        if (status === 'available_for_pickup') {
            const opened = await startDispatch(order);
            if (!opened) {
                return res.status(400).json({ success: false, message: 'A rider broadcast is already open for this order' });
            }
            return res.json({ success: true, data: order, message: 'Order offered to nearby riders' });
        }

        // Same reasoning as PUT /:id/reject — a rejection reached through this route
        // has to return the reserved stock too.
        if (status === 'Rejected') {
            await restoreOrderStock(order);
            clearRoute(order._id);
        }

        // The manager acting on an order directly ends any live rider broadcast,
        // so a rider cannot still claim an order that was just dispatched or rejected.
        if (status === 'Rejected' || status === 'Dispatched') {
            cancelDispatch(order._id);
        }

        order.orderStatus = status;
        await order.save();

        // Batch H1: a delivery order that becomes Ready is offered to nearby riders
        // straight away. Failure to broadcast must not undo the status change — the
        // manager's Assign Rider fallback still works on a Ready order.
        if (status === 'Ready' && order.orderType !== 'pickup') {
            try {
                await startDispatch(order);
            } catch (e) {
                console.error(`Failed to start dispatch for order ${order._id}: ${e.message}`);
            }
        }

        // Room-based socket emits (real-time order update)
        emitTo(`user_${order.customerId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', { orderId: order._id, status: order.orderStatus });
        console.log(`📡 Socket room emit: order_update → user_${order.customerId} & pharmacy_${order.pharmacistId} (${order.orderStatus})`);

        // Send order status update email to customer (non-critical)
        try {
            const customer = await User.findById(order.customerId).select('email');
            if (customer?.email) {
                await sendOrderStatusUpdate(customer.email, order.orderId || order._id, status);
            }
        } catch (e) { /* email non-critical */ }

        const typeMap = { Dispatched: 'order_dispatched', Delivered: 'order_delivered', Confirmed: 'order_confirmed', Rejected: 'order_rejected' };
        const notifType = typeMap[status];
        if (notifType) {
            await notifyUser({
                userId: order.customerId,
                type: notifType,
                title: `Order ${status}`,
                body: `Your order ${order.orderId} has been ${status.toLowerCase()}.`,
                relatedId: order._id,
            });
        }

        // The customer's copy is handled above; a delivery completing also closes
        // the loop for the manager, who otherwise only sees it on a refresh.
        if (status === 'Delivered') {
            await notifyBranch(order.pharmacistId, {
                type: 'order_delivered',
                title: 'Order Delivered',
                body: `Order ${order.orderId} has been delivered to ${order.customerName || 'the customer'}.`,
                relatedId: order._id,
            });
        }

        res.json({ success: true, data: order, message: 'Order status updated successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update order status' });
    }
});

/**
 * @swagger
 * /api/orders/:id/assign:
 *   put:
 *     summary: Assign a confirmed order to a cashier (Pharmacist only)
 *     description: Sets orderStatus to **Assigned** and assigns the order to an active cashier of this branch.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               cashierId:
 *                 type: string
 *                 description: Cashier ObjectId who must belong to this manager
 *     responses:
 *       200:
 *         description: Order assigned to cashier
 *       400:
 *         description: Order is not in Confirmed status
 *       403:
 *         description: Not authorized to assign this order
 *       404:
 *         description: Order or cashier not found
 */
router.put('/:id/assign', requireSubscription, protect, authorize('pharmacist'), async (req, res) => {
    try {
        const { cashierId } = req.body;

        // 1. Find the order
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        // 2. Verify manager owns this order
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized to assign this order' });

        // 3. Can only assign confirmed orders
        if (order.orderStatus !== 'Confirmed')
            return res.status(400).json({ success: false, message: 'Order must be Confirmed before assigning' });

        // 4. Find an active cashier under this manager
        const cashier = await User.findOne({ _id: cashierId, parentId: req.user.id, role: 'cashier', isActive: true });
        if (!cashier) return res.status(404).json({ success: false, message: 'Cashier not found or not active' });

        // 5-7. Assign the order
        order.assignedTo = cashierId;
        order.branchId = req.user.id; // manager's ID as branch
        order.orderStatus = 'Assigned';
        await order.save();

        // 9a. Emit to the cashier's personal room
        emitTo(`user_${cashierId}`, 'order_assigned', {
            orderId: order._id,
            orderIdDisplay: order.orderId || order._id,
            customerName: order.customerName || 'Customer',
            items: order.items?.length ? order.items : order.medicines,
            totalAmount: order.totalAmount,
            // The cashier page builds a placeholder order from this payload, so it
            // needs the type to render the right actions for a pickup order.
            orderType: order.orderType,
            pickupAddress: order.pickupAddress,
            assignedAt: new Date(),
        });

        await notifyUser({
            userId: cashierId,
            type: 'order_assigned',
            title: 'New Order Assigned',
            body: `Order ${order.orderId} (${order.orderType === 'pickup' ? 'Pickup' : 'Delivery'}) has been assigned to you.`,
            relatedId: order._id,
        });

        // 9b. Emit to the pharmacy room so the manager sees the update
        emitTo(`pharmacy_${req.user.id}`, 'order_update', {
            orderId: order._id,
            status: 'Assigned',
            assignedTo: cashierId,
            cashierName: cashier.name,
        });

        // 10. Respond
        res.json({
            success: true,
            message: 'Order assigned to cashier',
            data: { orderId: order._id, assignedTo: cashierId, cashierName: cashier.name },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to assign order' });
    }
});


/**
 * @swagger
 * /api/orders/riders/available:
 *   get:
 *     summary: Riders who can take a delivery from this pharmacy (Pharmacist only)
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Eligible riders with rating and current load
 */
// @route   GET /api/orders/riders/available  @access Private/Pharmacist
//
// Riders are matched by `zone`, not by `parentId` — a rider works an area rather
// than belonging to one branch, which is why GET /employees (cashiers under this
// manager) cannot serve this list.
router.get('/riders/available', async (req, res) => {
    try {
        const manager = await User.findById(req.user.id).select('zone address city');

        const query = {
            role: 'rider',
            isApproved: true,
            isActive: true,
            isBanned: false,
            isSuspended: false,
            riderStatus: { $in: ['online', 'on-delivery'] },
        };

        // A pharmacy has no `zone` field of its own, so an explicit ?zone= wins and
        // otherwise every online rider is offered. Narrowing on a zone the pharmacy
        // does not have would return an empty list and look like a bug.
        const zone = asString(req.query.zone) || manager?.zone;
        if (zone) query.zone = zone;

        const riders = await User.find(query)
            .select('name zone vehicleType rating totalDeliveries riderStatus documents.riderPhoto')
            .sort({ rating: -1 });

        // Current load and outstanding cash, so the manager can see who is free and
        // who is already at the COD cap before offering them a cash order.
        const riderIds = riders.map((r) => r._id);
        const [activeCounts, codTotals] = await Promise.all([
            Order.aggregate([
                {
                    $match: {
                        riderId: { $in: riderIds },
                        orderStatus: { $in: ['Ready', 'Dispatched'] },
                    },
                },
                { $group: { _id: '$riderId', count: { $sum: 1 } } },
            ]),
            Order.aggregate([
                {
                    $match: {
                        riderId: { $in: riderIds },
                        ...UNDEPOSITED_COD_MATCH,
                    },
                },
                // Must match outstandingCodForRider exactly: this figure drives
                // the "cap reached" badge, and the cap itself is checked against
                // that helper. Summing totalAmount alone showed a rider as under
                // the cap and then refused the assignment.
                { $group: { _id: '$riderId', total: COD_CASH_SUM } },
            ]),
        ]);

        const activeBy = new Map(activeCounts.map((r) => [String(r._id), r.count]));
        const codBy = new Map(codTotals.map((r) => [String(r._id), r.total]));

        const data = riders.map((r) => {
            const outstandingCod = codBy.get(String(r._id)) || 0;
            return {
                _id: r._id,
                name: r.name,
                zone: r.zone,
                vehicleType: r.vehicleType,
                rating: r.rating,
                totalDeliveries: r.totalDeliveries,
                riderStatus: r.riderStatus,
                photo: r.documents?.riderPhoto || null,
                activeOrders: activeBy.get(String(r._id)) || 0,
                outstandingCod,
                // Surfaced so the dropdown can explain why a rider is not
                // selectable for a cash order rather than just failing on submit.
                codCapReached: outstandingCod >= COD_CAP,
            };
        });

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        console.error('Error fetching available riders:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch riders' });
    }
});

/**
 * @swagger
 * /api/orders/{id}/assign-rider:
 *   put:
 *     summary: Offer a ready delivery to a rider (Pharmacist only)
 *     description: >
 *       Sets riderId and opens a 30-second acceptance window. The rider is pushed a
 *       `new_order_assigned` socket event and a notification. If they do not accept
 *       in time the sweep in utils/depositChecker.js returns the order to the pool.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               riderId: { type: string }
 *     responses:
 *       200: { description: Offer sent to the rider }
 *       400: { description: Order not ready, or the rider is at the COD cap }
 *       404: { description: Order or rider not found }
 */
// @route   PUT /api/orders/:id/assign-rider  @access Private/Pharmacist
router.put('/:id/assign-rider', requireSubscription, async (req, res) => {
    try {
        const riderId = asString(req.body?.riderId);
        if (!riderId) {
            return res.status(400).json({ success: false, message: 'Select a rider' });
        }

        const order = await Order.findById(req.params.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (order.pharmacistId.toString() !== req.user.id) {
            return res.status(403).json({ success: false, message: 'Not authorized' });
        }
        if (order.orderType === 'pickup') {
            return res.status(400).json({
                success: false,
                message: 'A pickup order is collected at the counter — it has no rider',
            });
        }
        // 'available_for_pickup' is a live (or stuck) rider broadcast — the manager
        // fallback below takes it over.
        if (!['Ready', 'available_for_pickup'].includes(order.orderStatus)) {
            return res.status(400).json({
                success: false,
                message: `Order must be Ready before a rider is assigned (it is ${order.orderStatus})`,
            });
        }
        // An offer already out and still live: assigning again would leave the
        // first rider holding an order they think is theirs.
        if (order.riderId && order.riderAcceptedAt) {
            return res.status(400).json({
                success: false,
                message: 'This order has already been accepted by a rider',
            });
        }

        const rider = await User.findOne({
            _id: riderId,
            role: 'rider',
            isApproved: true,
            isActive: true,
            isBanned: false,
            isSuspended: false,
        }).select('name zone riderStatus');
        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found or not available' });
        }
        if (rider.riderStatus === 'offline') {
            return res.status(400).json({ success: false, message: `${rider.name} is offline` });
        }

        // The cash cap. A rider already holding the limit in undeposited COD keeps
        // taking prepaid work but must not be handed more cash.
        if (order.paymentMethod === 'cod') {
            const outstanding = await outstandingCodForRider(rider._id);
            if (outstanding >= COD_CAP) {
                return res.status(400).json({
                    success: false,
                    message: `${rider.name} is holding Rs ${outstanding} in undeposited cash (limit Rs ${COD_CAP}). Assign a prepaid order or pick another rider.`,
                    code: 'COD_CAP_REACHED',
                });
            }
        }

        // Taking over a broadcast: pull the order back to 'Ready' with one
        // conditional update, so a rider whose accept lands in the same instant
        // either wins cleanly (we get null and refuse) or loses cleanly. Only then
        // are the timers cancelled and the other riders' cards cleared.
        if (order.orderStatus === 'available_for_pickup') {
            const reclaimed = await Order.findOneAndUpdate(
                { _id: order._id, orderStatus: 'available_for_pickup' },
                { $set: { orderStatus: 'Ready' }, $unset: { dispatchStartedAt: 1 } },
                { new: true }
            ).select('_id');
            if (!reclaimed) {
                return res.status(409).json({
                    success: false,
                    message: 'A rider just accepted this order',
                });
            }
            cancelDispatch(order._id);
            order.orderStatus = 'Ready';
            order.dispatchStartedAt = undefined;
        }

        const now = new Date();
        order.riderId = rider._id;
        order.riderAssignedAt = now;
        order.riderAcceptedAt = undefined;
        order.riderOfferExpiresAt = new Date(now.getTime() + RIDER_OFFER_WINDOW_MS);
        await order.save();

        emitTo(`user_${rider._id}`, 'new_order_assigned', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId || String(order._id),
            customerName: order.customerName || 'Customer',
            deliveryAddress: order.deliveryAddress,
            items: order.items?.length ? order.items : order.medicines,
            totalAmount: order.totalAmount,
            deliveryFee: order.deliveryFee,
            isCod: order.paymentMethod === 'cod',
            // The one true cash figure to collect at the door — medicine cost plus
            // delivery fee — for a COD offer. Zero for prepaid, nothing to collect.
            collectAmount: order.paymentMethod === 'cod' ? order.totalAmount + (order.deliveryFee || 0) : 0,
            pharmacyName: req.user.pharmacyName || req.user.branchName || req.user.name,
            assignedAt: now,
            // The rider app counts down to this rather than starting its own 30s
            // timer, so a slow push cannot grant extra time.
            offerExpiresAt: order.riderOfferExpiresAt,
        });

        await notifyUser({
            userId: rider._id,
            type: 'rider_order_offer',
            title: 'New delivery offer',
            body: `Order ${order.orderId} — Rs ${order.totalAmount}${order.paymentMethod === 'cod' ? ' (cash)' : ''}. Accept within 30 seconds.`,
            relatedId: order._id,
        });

        emitTo(`pharmacy_${req.user.id}`, 'order_update', {
            orderId: String(order._id),
            status: order.orderStatus,
            riderId: String(rider._id),
            riderName: rider.name,
        });

        res.json({
            success: true,
            message: `Offer sent to ${rider.name}`,
            data: {
                _id: order._id,
                riderId: rider._id,
                riderName: rider.name,
                riderAssignedAt: order.riderAssignedAt,
                riderOfferExpiresAt: order.riderOfferExpiresAt,
            },
        });
    } catch (error) {
        console.error('Error assigning rider:', error);
        res.status(500).json({ success: false, message: 'Failed to assign rider' });
    }
});

export default router;

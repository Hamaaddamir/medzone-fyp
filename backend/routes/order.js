import express from 'express';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { uploadPrescription } from '../middleware/upload.js';
import { getIO, getOnlineUsers } from '../socket.js';
import { sendOrderConfirmation, sendOrderStatusUpdate } from '../utils/email.js';

const router = express.Router();

// Once an order reaches a terminal state it cannot be transitioned again —
// prevents e.g. a Delivered order being moved back to Pending, or a Rejected
// order being reopened.
const TERMINAL_ORDER_STATUSES = ['Delivered', 'Rejected'];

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
    try {
        // Accept the new `items` shape (cart checkout) or the legacy `medicines`
        // shape (single-item Buy Now flows in home.jsx/Emergency.jsx/medicines.jsx)
        // — both are arrays of {medicineId, quantity}.
        const rawItems = req.body.items || req.body.medicines;
        const { deliveryAddress, contactNumber, paymentMethod, prescriptionUrl } = req.body;

        if (!rawItems || rawItems.length === 0) {
            return res.status(400).json({ success: false, message: 'No medicines in order' });
        }

        let totalAmount = 0;
        const resolvedItems = [];
        // Tracks stock already deducted in this request so it can be restored
        // if a later item/order fails partway through (no DB transaction here).
        const deductedItems = [];
        let needsPrescription = false;

        const restoreDeducted = async () => {
            for (const d of deductedItems) {
                await Medicine.findByIdAndUpdate(d.medicineId, { $inc: { stockQuantity: d.quantity } });
            }
        };

        for (const item of rawItems) {
            // Atomic check-and-deduct: the $gte guard means concurrent requests
            // for the same medicine can never both succeed and drive stock negative
            // (mirrors the pattern already used in cashier.js's POS sale route).
            const updated = await Medicine.findOneAndUpdate(
                { _id: item.medicineId, stockQuantity: { $gte: item.quantity } },
                { $inc: { stockQuantity: -item.quantity } },
                { new: true }
            );

            if (!updated) {
                await restoreDeducted();
                const existing = await Medicine.findById(item.medicineId).select('name');
                if (!existing) {
                    return res.status(404).json({ success: false, message: `Medicine not found: ${item.medicineId}` });
                }
                return res.status(409).json({ success: false, message: `Insufficient stock for ${existing.name}` });
            }

            deductedItems.push({ medicineId: item.medicineId, quantity: item.quantity });
            if (updated.prescriptionRequired) needsPrescription = true;
            resolvedItems.push({
                medicineId: updated._id,
                name: updated.name,
                quantity: item.quantity,
                unitPrice: updated.price,
                totalPrice: updated.price * item.quantity,
                requiresPrescription: !!updated.prescriptionRequired,
                pharmacistId: updated.pharmacistId,
            });
            totalAmount += updated.price * item.quantity;
        }

        if (needsPrescription && !prescriptionUrl) {
            await restoreDeducted();
            return res.status(400).json({ success: false, message: 'A prescription upload is required for one or more items in this order' });
        }

        const distinctPharmacists = new Set(resolvedItems.map(i => i.pharmacistId.toString()));
        if (distinctPharmacists.size > 1) {
            await restoreDeducted();
            return res.status(400).json({ success: false, message: 'All items in an order must be from the same pharmacy' });
        }
        const pharmacistId = resolvedItems[0].pharmacistId.toString();

        let order;
        try {
            order = await Order.create({
                customerId: req.user.id,
                customerName: req.user.name,
                pharmacistId,
                items: resolvedItems.map(({ pharmacistId: _drop, ...rest }) => rest),
                totalAmount,
                paymentStatus: paymentMethod === 'COD' ? 'COD' : 'Pending',
                deliveryAddress,
                contactNumber,
                prescriptionUrl: prescriptionUrl || '',
                hasPrescription: !!prescriptionUrl,
            });
        } catch (createError) {
            await restoreDeducted();
            throw createError;
        }

        // Send order confirmation email to customer (non-critical)
        try {
            await sendOrderConfirmation(req.user.email, order);
        } catch (e) { /* email non-critical */ }

        try {
            const notification = await Notification.create({
                userId: pharmacistId,
                type: 'order_placed',
                title: 'New Order Received',
                body: `New order from ${req.user.name} — Rs. ${totalAmount}`,
                relatedId: order._id.toString(),
            });
            const io = getIO();
            const onlineUsers = getOnlineUsers();
            const pharmacistSocketId = onlineUsers.get(pharmacistId);
            if (pharmacistSocketId) io.to(pharmacistSocketId).emit('newNotification', notification);
        } catch (e) { /* notification non-critical */ }

        res.status(201).json({ success: true, count: 1, data: [order], message: 'Order placed successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to place order', error: error.message });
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
        const orders = await Order.find({ customerId: req.user.id })
            .populate('pharmacistId', 'pharmacyName name')
            .sort({ createdAt: -1 });
        res.json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch orders', error: error.message });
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

        // Delivered orders within range (all if unfiltered), filtered by updatedAt
        const deliveredOrders = allOrders.filter(o => {
            if (o.orderStatus !== 'Delivered') return false;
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
                if (o.orderStatus !== 'Delivered') return false;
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

// ─── PHARMACIST ROUTES ────────────────────────────────────────────────────────
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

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
        const { status, paymentStatus } = req.query;
        const query = { pharmacistId: req.user.id };
        if (status) query.orderStatus = status;
        if (paymentStatus) query.paymentStatus = paymentStatus;

        const orders = await Order.find(query).populate('customerId', 'name email').sort({ createdAt: -1 });
        res.json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch orders', error: error.message });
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
        if (TERMINAL_ORDER_STATUSES.includes(order.orderStatus))
            return res.status(400).json({ success: false, message: `Cannot accept an order that is already ${order.orderStatus}` });

        order.orderStatus = 'Confirmed';
        await order.save();

        // Room-based socket emits (real-time order update)
        getIO().to(`user_${order.customerId}`).emit('order_update', { orderId: order._id, status: order.orderStatus });
        getIO().to(`pharmacy_${order.pharmacistId}`).emit('order_update', { orderId: order._id, status: order.orderStatus });
        console.log(`📡 Socket room emit: order_update → user_${order.customerId} & pharmacy_${order.pharmacistId} (${order.orderStatus})`);

        try {
            const notification = await Notification.create({
                userId: order.customerId.toString(),
                type: 'order_confirmed',
                title: 'Order Confirmed',
                body: `Your order ${order.orderId} has been confirmed by the pharmacist.`,
                relatedId: order._id.toString(),
            });
            const io = getIO();
            const onlineUsers = getOnlineUsers();
            const customerSocketId = onlineUsers.get(order.customerId.toString());
            if (customerSocketId) io.to(customerSocketId).emit('newNotification', notification);
        } catch (e) { /* non-critical */ }

        res.json({ success: true, data: order, message: 'Order accepted successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to accept order', error: error.message });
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
        if (TERMINAL_ORDER_STATUSES.includes(order.orderStatus))
            return res.status(400).json({ success: false, message: `Cannot reject an order that is already ${order.orderStatus}` });

        order.orderStatus = 'Rejected';
        await order.save();

        // Room-based socket emits (real-time order update)
        getIO().to(`user_${order.customerId}`).emit('order_update', { orderId: order._id, status: order.orderStatus });
        getIO().to(`pharmacy_${order.pharmacistId}`).emit('order_update', { orderId: order._id, status: order.orderStatus });
        console.log(`📡 Socket room emit: order_update → user_${order.customerId} & pharmacy_${order.pharmacistId} (${order.orderStatus})`);

        try {
            const notification = await Notification.create({
                userId: order.customerId.toString(),
                type: 'order_rejected',
                title: 'Order Rejected',
                body: `Your order ${order.orderId} has been rejected.`,
                relatedId: order._id.toString(),
            });
            const io = getIO();
            const onlineUsers = getOnlineUsers();
            const customerSocketId = onlineUsers.get(order.customerId.toString());
            if (customerSocketId) io.to(customerSocketId).emit('newNotification', notification);
        } catch (e) { /* non-critical */ }

        res.json({ success: true, data: order, message: 'Order rejected successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to reject order', error: error.message });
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
        const validStatuses = ['Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected'];
        if (!validStatuses.includes(status))
            return res.status(400).json({ success: false, message: 'Invalid order status' });

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });
        if (TERMINAL_ORDER_STATUSES.includes(order.orderStatus))
            return res.status(400).json({ success: false, message: `Cannot change status of an order that is already ${order.orderStatus}` });

        order.orderStatus = status;
        await order.save();

        // Room-based socket emits (real-time order update)
        getIO().to(`user_${order.customerId}`).emit('order_update', { orderId: order._id, status: order.orderStatus });
        getIO().to(`pharmacy_${order.pharmacistId}`).emit('order_update', { orderId: order._id, status: order.orderStatus });
        console.log(`📡 Socket room emit: order_update → user_${order.customerId} & pharmacy_${order.pharmacistId} (${order.orderStatus})`);

        // Send order status update email to customer (non-critical)
        try {
            const customer = await User.findById(order.customerId).select('email');
            if (customer?.email) {
                await sendOrderStatusUpdate(customer.email, order.orderId || order._id, status);
            }
        } catch (e) { /* email non-critical */ }

        try {
            const typeMap = { Dispatched: 'order_dispatched', Delivered: 'order_delivered', Confirmed: 'order_confirmed', Rejected: 'order_rejected' };
            const notifType = typeMap[status];
            if (notifType) {
                const notification = await Notification.create({
                    userId: order.customerId.toString(),
                    type: notifType,
                    title: `Order ${status}`,
                    body: `Your order ${order.orderId} has been ${status.toLowerCase()}.`,
                    relatedId: order._id.toString(),
                });
                const io = getIO();
                const onlineUsers = getOnlineUsers();
                const customerSocketId = onlineUsers.get(order.customerId.toString());
                if (customerSocketId) io.to(customerSocketId).emit('newNotification', notification);
            }
        } catch (e) { /* non-critical */ }

        res.json({ success: true, data: order, message: 'Order status updated successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update order status', error: error.message });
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
        getIO().to(`user_${cashierId}`).emit('order_assigned', {
            orderId: order._id,
            orderIdDisplay: order.orderId || order._id,
            customerName: order.customerName || 'Customer',
            items: order.items?.length ? order.items : order.medicines,
            totalAmount: order.totalAmount,
            assignedAt: new Date(),
        });

        // 9b. Emit to the pharmacy room so the manager sees the update
        getIO().to(`pharmacy_${req.user.id}`).emit('order_update', {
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
        res.status(500).json({ success: false, message: 'Failed to assign order', error: error.message });
    }
});

export default router;

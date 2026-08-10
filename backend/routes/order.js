import express from 'express';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { getIO, getOnlineUsers } from '../socket.js';
import { sendOrderConfirmation, sendOrderStatusUpdate } from '../utils/email.js';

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
    try {
        const { medicines, deliveryAddress, contactNumber, paymentMethod } = req.body;

        if (!medicines || medicines.length === 0) {
            return res.status(400).json({ success: false, message: 'No medicines in order' });
        }

        let totalAmount = 0;
        const medicineItems = [];

        for (const item of medicines) {
            const med = await Medicine.findById(item.medicineId);
            if (!med) return res.status(404).json({ success: false, message: `Medicine not found: ${item.medicineId}` });
            if (med.stockQuantity < item.quantity)
                return res.status(400).json({ success: false, message: `Insufficient stock for ${med.name}` });

            medicineItems.push({ medicineId: med._id, name: med.name, quantity: item.quantity, price: med.price, pharmacistId: med.pharmacistId });
            totalAmount += med.price * item.quantity;
        }

        const byPharmacist = {};
        for (const item of medicineItems) {
            const pid = item.pharmacistId.toString();
            if (!byPharmacist[pid]) byPharmacist[pid] = [];
            byPharmacist[pid].push(item);
        }

        const createdOrders = [];
        for (const [pharmacistId, items] of Object.entries(byPharmacist)) {
            const subTotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
            const order = await Order.create({
                customerId: req.user.id,
                customerName: req.user.name,
                pharmacistId,
                medicines: items.map(i => ({ medicineId: i.medicineId, name: i.name, quantity: i.quantity, price: i.price })),
                totalAmount: subTotal,
                paymentStatus: paymentMethod === 'COD' ? 'COD' : 'Pending',
                deliveryAddress,
                contactNumber,
            });

            for (const item of items) {
                await Medicine.findByIdAndUpdate(item.medicineId, { $inc: { stockQuantity: -item.quantity } });
            }
            createdOrders.push(order);

            // Send order confirmation email to customer (non-critical)
            try {
                await sendOrderConfirmation(req.user.email, order);
            } catch (e) { /* email non-critical */ }

            try {
                const notification = await Notification.create({
                    userId: pharmacistId,
                    type: 'order_placed',
                    title: 'New Order Received',
                    body: `New order from ${req.user.name} — Rs. ${subTotal}`,
                    relatedId: order._id.toString(),
                });
                const io = getIO();
                const onlineUsers = getOnlineUsers();
                const pharmacistSocketId = onlineUsers.get(pharmacistId);
                if (pharmacistSocketId) io.to(pharmacistSocketId).emit('newNotification', notification);
            } catch (e) { /* notification non-critical */ }
        }

        res.status(201).json({ success: true, count: createdOrders.length, data: createdOrders, message: 'Order placed successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to place order', error: error.message });
    }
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

        // Find all orders for this pharmacist
        const orders = await Order.find({ pharmacistId });

        // Count totals
        const totalOrders = orders.length;
        const pendingOrders = orders.filter(o => o.orderStatus === 'Pending').length;

        // Revenue = only DELIVERED orders
        const deliveredOrders = orders.filter(o => o.orderStatus === 'Delivered');
        const totalRevenue = deliveredOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
        const codRevenue = deliveredOrders
            .filter(o => o.paymentMethod === 'cod')
            .reduce((sum, o) => sum + (o.totalAmount || 0), 0);
        const onlineRevenue = deliveredOrders
            .filter(o => o.paymentMethod === 'online')
            .reduce((sum, o) => sum + (o.totalAmount || 0), 0);

        // Monthly breakdown (last 6 months)
        const monthlyRevenue = [];
        const now = new Date();
        for (let i = 5; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const monthName = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
            const monthOrders = deliveredOrders.filter(o => {
                const orderDate = new Date(o.createdAt);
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
                pendingOrders,
                codRevenue,
                onlineRevenue,
                monthlyRevenue
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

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
router.put('/:id/accept', async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });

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
router.put('/:id/reject', async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });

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
router.put('/:id/status', async (req, res) => {
    try {
        const { status } = req.body;
        const validStatuses = ['Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected'];
        if (!validStatuses.includes(status))
            return res.status(400).json({ success: false, message: 'Invalid order status' });

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });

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

export default router;

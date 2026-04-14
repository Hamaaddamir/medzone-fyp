import express from 'express';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Notification from '../models/Notification.js';
import { protect, authorize } from '../middleware/auth.js';
import { getIO, getOnlineUsers } from '../socket.js';

const router = express.Router();

// ─── USER ROUTES ─────────────────────────────────────────────────────────────

// @route   POST /api/orders/user
// @desc    Place a new order (User)
// @access  Private (User)
router.post('/user', protect, authorize('user'), async (req, res) => {
    try {
        const { medicines, deliveryAddress, contactNumber, paymentMethod } = req.body;

        if (!medicines || medicines.length === 0) {
            return res.status(400).json({ success: false, message: 'No medicines in order' });
        }

        // Fetch medicine details and compute totals
        let totalAmount = 0;
        const medicineItems = [];

        for (const item of medicines) {
            const med = await Medicine.findById(item.medicineId);
            if (!med) {
                return res.status(404).json({ success: false, message: `Medicine not found: ${item.medicineId}` });
            }
            if (med.stockQuantity < item.quantity) {
                return res.status(400).json({ success: false, message: `Insufficient stock for ${med.name}` });
            }

            medicineItems.push({
                medicineId: med._id,
                name: med.name,
                quantity: item.quantity,
                price: med.price,
                pharmacistId: med.pharmacistId,
            });

            totalAmount += med.price * item.quantity;
        }

        // Group by pharmacist — create one order per pharmacy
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
                medicines: items.map(i => ({
                    medicineId: i.medicineId,
                    name: i.name,
                    quantity: i.quantity,
                    price: i.price,
                })),
                totalAmount: subTotal,
                paymentStatus: paymentMethod === 'COD' ? 'COD' : 'Pending',
                deliveryAddress,
                contactNumber,
            });

            // Decrement stock
            for (const item of items) {
                await Medicine.findByIdAndUpdate(item.medicineId, {
                    $inc: { stockQuantity: -item.quantity },
                });
            }

            createdOrders.push(order);

            // Notify pharmacist about new order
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
                if (pharmacistSocketId) {
                    io.to(pharmacistSocketId).emit('newNotification', notification);
                }
            } catch (e) { /* notification non-critical */ }
        }

        res.status(201).json({
            success: true,
            count: createdOrders.length,
            data: createdOrders,
            message: 'Order placed successfully',
        });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to place order', error: error.message });
    }
});

// @route   GET /api/orders/user/my
// @desc    Get all orders for the logged-in user
// @access  Private (User)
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

// ─── PHARMACIST ROUTES ────────────────────────────────────────────────────────

// All routes below require authentication and pharmacist role
router.use(protect);
router.use(authorize('pharmacist'));

// @route   GET /api/orders
// @desc    Get all orders for logged-in pharmacist
// @access  Private (Pharmacist)
router.get('/', async (req, res) => {
    try {
        const { status, paymentStatus } = req.query;
        const query = { pharmacistId: req.user.id };
        if (status) query.orderStatus = status;
        if (paymentStatus) query.paymentStatus = paymentStatus;

        const orders = await Order.find(query)
            .populate('customerId', 'name email')
            .sort({ createdAt: -1 });

        res.json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch orders', error: error.message });
    }
});

// @route   PUT /api/orders/:id/accept
// @desc    Accept an order
// @access  Private (Pharmacist)
router.put('/:id/accept', async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });

        order.orderStatus = 'Confirmed';
        await order.save();

        // Notify customer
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
            if (customerSocketId) {
                io.to(customerSocketId).emit('newNotification', notification);
            }
        } catch (e) { /* non-critical */ }

        res.json({ success: true, data: order, message: 'Order accepted successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to accept order', error: error.message });
    }
});

// @route   PUT /api/orders/:id/reject
// @desc    Reject an order
// @access  Private (Pharmacist)
router.put('/:id/reject', async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });

        order.orderStatus = 'Rejected';
        await order.save();

        // Notify customer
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
            if (customerSocketId) {
                io.to(customerSocketId).emit('newNotification', notification);
            }
        } catch (e) { /* non-critical */ }

        res.json({ success: true, data: order, message: 'Order rejected successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to reject order', error: error.message });
    }
});

// @route   PUT /api/orders/:id/status
// @desc    Update order status
// @access  Private (Pharmacist)
router.put('/:id/status', async (req, res) => {
    try {
        const { status } = req.body;
        const validStatuses = ['Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected'];

        if (!validStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid order status' });
        }

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        if (order.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized' });

        order.orderStatus = status;
        await order.save();

        // Notify customer about status change
        try {
            const typeMap = {
                Dispatched: 'order_dispatched',
                Delivered: 'order_delivered',
                Confirmed: 'order_confirmed',
                Rejected: 'order_rejected',
            };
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
                if (customerSocketId) {
                    io.to(customerSocketId).emit('newNotification', notification);
                }
            }
        } catch (e) { /* non-critical */ }

        res.json({ success: true, data: order, message: 'Order status updated successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update order status', error: error.message });
    }
});

export default router;

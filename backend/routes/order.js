import express from 'express';
import Order from '../models/Order.js';
import { protect, authorize } from '../middleware/auth.js';

const router = express.Router();

// All routes require authentication and pharmacist role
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

        res.json({
            success: true,
            count: orders.length,
            data: orders,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch orders',
            error: error.message,
        });
    }
});

// @route   PUT /api/orders/:id/accept
// @desc    Accept an order
// @access  Private (Pharmacist)
router.put('/:id/accept', async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found',
            });
        }

        // Make sure pharmacist owns this order
        if (order.pharmacistId.toString() !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to accept this order',
            });
        }

        order.orderStatus = 'Confirmed';
        await order.save();

        res.json({
            success: true,
            data: order,
            message: 'Order accepted successfully',
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: 'Failed to accept order',
            error: error.message,
        });
    }
});

// @route   PUT /api/orders/:id/reject
// @desc    Reject an order
// @access  Private (Pharmacist)
router.put('/:id/reject', async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found',
            });
        }

        // Make sure pharmacist owns this order
        if (order.pharmacistId.toString() !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to reject this order',
            });
        }

        order.orderStatus = 'Rejected';
        await order.save();

        res.json({
            success: true,
            data: order,
            message: 'Order rejected successfully',
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: 'Failed to reject order',
            error: error.message,
        });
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
            return res.status(400).json({
                success: false,
                message: 'Invalid order status',
            });
        }

        const order = await Order.findById(req.params.id);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found',
            });
        }

        // Make sure pharmacist owns this order
        if (order.pharmacistId.toString() !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to update this order',
            });
        }

        order.orderStatus = status;
        await order.save();

        res.json({
            success: true,
            data: order,
            message: 'Order status updated successfully',
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: 'Failed to update order status',
            error: error.message,
        });
    }
});

export default router;

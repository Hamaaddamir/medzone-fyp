import express from 'express';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Shift from '../models/Shift.js';
import { protect, cashierOnly } from '../middleware/auth.js';
import { getIO } from '../socket.js';

const router = express.Router();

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

        const medicines = await Medicine.find({ pharmacistId: managerId }).select(
            '_id name genericName price stockQuantity manufacturer image'
        );

        res.json({ success: true, count: medicines.length, data: medicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch medicines', error: error.message });
    }
});
/**
 * @swagger
 * /api/cashier/sale:
 *   post:
 *     summary: Process a walk-in POS sale (Cashier only)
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
 *                     quantity: { type: number }
 *                     unitPrice: { type: number }
 *               paymentMethod:
 *                 type: string
 *                 enum: ['cash', 'card']
 *               totalAmount:
 *                 type: number
 *     responses:
 *       201:
 *         description: Sale completed successfully
 *       409:
 *         description: Not enough stock for a medicine
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post('/sale', protect, cashierOnly, async (req, res) => {
    try {
        const { items, paymentMethod, totalAmount } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'No items in sale' });
        }

        const cashier = await User.findById(req.user.id);
        const managerId = cashier?.parentId;

        if (!managerId) {
            return res.status(403).json({ success: false, message: 'Cashier has no assigned manager' });
        }

        // For building the order + error messages we need medicine names + prescription flag
        const medicineInfoMap = new Map();
        const medIds = items.map((i) => i.medicineId);
        const foundMeds = await Medicine.find({ _id: { $in: medIds } }).select('_id name prescriptionRequired');
        foundMeds.forEach((m) => medicineInfoMap.set(m._id.toString(), { name: m.name, prescriptionRequired: !!m.prescriptionRequired }));

        // Atomically deduct stock for each item with a $gte guard (never read-then-write).
        // Tracks what's been deducted so it can be restored if a later item in the
        // same sale fails — the whole sale is rejected, not just the failing item.
        const updatedMedicines = [];
        const deductedItems = [];
        const restoreDeducted = async () => {
            for (const d of deductedItems) {
                await Medicine.findByIdAndUpdate(d.medicineId, { $inc: { stockQuantity: d.quantity } });
            }
        };

        for (const item of items) {
            const { medicineId, quantity } = item;
            const updated = await Medicine.findOneAndUpdate(
                { _id: medicineId, pharmacistId: managerId, stockQuantity: { $gte: quantity } },
                { $inc: { stockQuantity: -quantity } },
                { new: true }
            );

            if (!updated) {
                await restoreDeducted();
                return res.status(409).json({
                    success: false,
                    message: `Not enough stock for ${medicineInfoMap.get(medicineId?.toString?.())?.name || 'this medicine'}`,
                });
            }
            deductedItems.push({ medicineId, quantity });
            updatedMedicines.push(updated);
        }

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
                items: items.map((i) => {
                    const info = medicineInfoMap.get(i.medicineId?.toString());
                    return {
                        medicineId: i.medicineId,
                        name: info?.name || '',
                        quantity: i.quantity,
                        unitPrice: i.unitPrice,
                        totalPrice: i.unitPrice * i.quantity,
                        requiresPrescription: info?.prescriptionRequired || false,
                    };
                }),
                totalAmount,
                paymentMethod,
                paymentStatus: 'Paid',
                orderStatus: 'Delivered',
                deliveryAddress: 'Walk-in sale',
                contactNumber: '',
            });
        } catch (createError) {
            await restoreDeducted();
            throw createError;
        }

        // Emit real-time inventory update for EACH item sold
        const io = getIO();
        updatedMedicines.forEach((med, idx) => {
            const item = items[idx];
            io.to(`pharmacy_${managerId}`).emit('inventory_update', {
                medicineId: item.medicineId,
                newStock: med.stockQuantity,
                updatedBy: req.user.name,
                type: 'sale',
            });
        });

        res.status(201).json({ success: true, orderId: order._id, message: 'Sale completed' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to complete sale', error: error.message });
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
        const orders = await Order.find({ assignedTo: req.user.id, orderType: 'online' }).sort({ createdAt: -1 });
        res.json({ success: true, count: orders.length, data: orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch assigned orders', error: error.message });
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

        order.orderStatus = 'Preparing';
        await order.save();
        res.json({ success: true, data: order, message: 'Order marked as preparing' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update order', error: error.message });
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

        order.orderStatus = 'Ready';
        await order.save();

        // Notify the manager of this branch that the order is ready
        getIO().to(`pharmacy_${order.branchId}`).emit('order_ready', {
            orderId: order._id,
            cashierName: req.user.name,
        });

        res.json({ success: true, data: order, message: 'Order marked as ready' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update order', error: error.message });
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
        res.status(500).json({ success: false, message: 'Failed to fetch sales', error: error.message });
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
        res.status(500).json({ success: false, message: 'Failed to clock in', error: error.message });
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

        res.json({ success: true, data: shift });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to clock out', error: error.message });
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
        res.status(500).json({ success: false, message: 'Failed to fetch shifts', error: error.message });
    }
});

export default router;
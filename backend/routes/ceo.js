import express from 'express';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import Shift from '../models/Shift.js';
import { protect, ceoOnly } from '../middleware/auth.js';
import { REVENUE_STATUSES } from '../utils/orderFlow.js';
import { asString } from '../utils/sanitize.js';

const router = express.Router();

// Splits a revenue $group by fulfilment type so the dashboard can show
// Online / Pickup / Walk-in side by side.
const REVENUE_BY_TYPE_FIELDS = {
    onlineRevenue: { $sum: { $cond: [{ $eq: ['$orderType', 'online'] }, '$totalAmount', 0] } },
    pickupRevenue: { $sum: { $cond: [{ $eq: ['$orderType', 'pickup'] }, '$totalAmount', 0] } },
    walkinRevenue: { $sum: { $cond: [{ $eq: ['$orderType', 'walkin'] }, '$totalAmount', 0] } },
};

const revenueByType = (agg) => ({
    online: agg?.onlineRevenue || 0,
    pickup: agg?.pickupRevenue || 0,
    walkin: agg?.walkinRevenue || 0,
});

/**
 * @swagger
 * /api/ceo/dashboard:
 *   get:
 *     summary: Consolidated dashboard stats across all the CEO's branches
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Consolidated dashboard metrics
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/dashboard', protect, ceoOnly, async (req, res) => {
    try {
        // All managers under this CEO
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' }).select('_id name pharmacyName branchName');
        const managerIds = managers.map((m) => m._id);

        // Total branches
        const totalBranches = managers.length;

        // Total employees (cashiers under all managers)
        const totalEmployees = await User.countDocuments({ parentId: { $in: managerIds }, role: 'cashier' });

        // Today's revenue (delivered orders only)
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const todayRevenueAgg = await Order.aggregate([
            {
                $match: {
                    branchId: { $in: managerIds },
                    orderStatus: { $in: REVENUE_STATUSES },
                    createdAt: { $gte: startOfDay },
                },
            },
            { $group: { _id: null, total: { $sum: '$totalAmount' }, ...REVENUE_BY_TYPE_FIELDS } },
        ]);
        const todayRevenue = todayRevenueAgg[0]?.total || 0;

        // Low stock alerts per branch
        const stockAlerts = await Medicine.aggregate([
            { $match: { pharmacistId: { $in: managerIds }, stockQuantity: { $lte: 10 } } },
            { $group: { _id: '$pharmacistId', count: { $sum: 1 } } },
        ]);

        // Map stock alerts to include branch names from managers array
        const lowStockAlerts = stockAlerts.map((alert) => {
            const manager = managers.find((m) => m._id.toString() === alert._id.toString());
            return {
                branchId: alert._id,
                branchName: manager?.branchName || manager?.pharmacyName || 'Unknown',
                count: alert.count,
            };
        });

        res.json({
            success: true,
            data: {
                totalBranches,
                totalEmployees,
                todayRevenue,
                revenueByType: revenueByType(todayRevenueAgg[0]),
                lowStockAlerts,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch dashboard', error: error.message });
    }
});
/**
 * @swagger
 * /api/ceo/branches:
 *   get:
 *     summary: Per-branch stats for all the CEO's branches
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Per-branch statistics
 */
router.get('/branches', protect, ceoOnly, async (req, res) => {
    try {
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' })
            .select('_id name email pharmacyName branchName isActive createdAt warnings isSuspended isBanned');

        const branchStats = await Promise.all(
            managers.map(async (manager) => {
                const revenueAgg = await Order.aggregate([
                    { $match: { branchId: manager._id, orderStatus: { $in: REVENUE_STATUSES } } },
                    { $group: { _id: null, revenue: { $sum: '$totalAmount' }, orders: { $sum: 1 }, ...REVENUE_BY_TYPE_FIELDS } },
                ]);

                const employeeCount = await User.countDocuments({ parentId: manager._id, role: 'cashier' });
                const lowStockCount = await Medicine.countDocuments({ pharmacistId: manager._id, stockQuantity: { $lte: 10 } });

                return {
                    managerId: manager._id,
                    _id: manager._id,
                    managerName: manager.name,
                    email: manager.email,
                    branchName: manager.branchName || manager.pharmacyName,
                    pharmacyName: manager.pharmacyName,
                    isActive: manager.isActive,
                    createdAt: manager.createdAt,
                    revenue: revenueAgg[0]?.revenue || 0,
                    orders: revenueAgg[0]?.orders || 0,
                    revenueByType: revenueByType(revenueAgg[0]),
                    employeeCount,
                    lowStockCount,
                    // Enforcement state, so the CEO dashboard can flag branches
                    // an admin has warned. Reasons stay out of the payload —
                    // the count is enough for an aggregate.
                    warningCount: manager.warnings?.length || 0,
                    isSuspended: manager.isSuspended || false,
                    isBanned: manager.isBanned || false,
                };
            })
        );

        res.json({ success: true, count: branchStats.length, data: branchStats });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch branches', error: error.message });
    }
});
/**
 * @swagger
 * /api/ceo/branch/:id/revenue:
 *   get:
 *     summary: Revenue breakdown for a single branch under this CEO
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Branch revenue statistics
 *       404:
 *         description: Branch not found
 */
router.get('/branch/:id/revenue', protect, ceoOnly, async (req, res) => {
    try {
        // Verify the manager exists AND belongs to this CEO
        const manager = await User.findOne({ _id: req.params.id, parentId: req.user.id, role: 'pharmacist' });
        if (!manager) return res.status(404).json({ success: false, message: 'Branch not found' });

        // Revenue stats for this branch (delivered orders only)
        const stats = await Order.aggregate([
            { $match: { branchId: manager._id, orderStatus: { $in: REVENUE_STATUSES } } },
            {
                $group: {
                    _id: null,
                    totalRevenue: { $sum: '$totalAmount' },
                    totalOrders: { $sum: 1 },
                    codRevenue: { $sum: { $cond: [{ $eq: ['$paymentMethod', 'cod'] }, '$totalAmount', 0] } },
                    // Payment-method split; note this shadows nothing — the
                    // fulfilment split is returned separately as revenueByType.
                    onlineRevenue: { $sum: { $cond: [{ $eq: ['$paymentMethod', 'online'] }, '$totalAmount', 0] } },
                    onlineTypeRevenue: { $sum: { $cond: [{ $eq: ['$orderType', 'online'] }, '$totalAmount', 0] } },
                    pickupRevenue: { $sum: { $cond: [{ $eq: ['$orderType', 'pickup'] }, '$totalAmount', 0] } },
                    walkinRevenue: { $sum: { $cond: [{ $eq: ['$orderType', 'walkin'] }, '$totalAmount', 0] } },
                },
            },
        ]);

        // Monthly breakdown
        const monthlyRevenue = await Order.aggregate([
            { $match: { branchId: manager._id, orderStatus: { $in: REVENUE_STATUSES } } },
            {
                $group: {
                    _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } },
                    revenue: { $sum: '$totalAmount' },
                    orders: { $sum: 1 },
                },
            },
            { $sort: { '_id.year': -1, '_id.month': -1 } },
        ]);

        res.json({
            success: true,
            data: {
                branchName: manager.branchName || manager.pharmacyName,
                managerName: manager.name,
                totalRevenue: stats[0]?.totalRevenue || 0,
                totalOrders: stats[0]?.totalOrders || 0,
                codRevenue: stats[0]?.codRevenue || 0,
                onlineRevenue: stats[0]?.onlineRevenue || 0,
                revenueByType: {
                    online: stats[0]?.onlineTypeRevenue || 0,
                    pickup: stats[0]?.pickupRevenue || 0,
                    walkin: stats[0]?.walkinRevenue || 0,
                },
                monthlyRevenue: monthlyRevenue.map((m) => ({
                    month: `${m._id.year}-${String(m._id.month).padStart(2, '0')}`,
                    revenue: m.revenue,
                    orders: m.orders,
                })),
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch branch revenue', error: error.message });
    }
});
/**
 * @swagger
 * /api/ceo/top-employees:
 *   get:
 *     summary: Top 10 cashiers by sales across all the CEO's branches
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Top performing employees
 */
router.get('/top-employees', protect, ceoOnly, async (req, res) => {
    try {
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' }).select('_id name pharmacyName branchName');
        const managerIds = managers.map((m) => m._id);

        // All cashiers under those managers
        const cashiers = await User.find({ parentId: { $in: managerIds }, role: 'cashier' }).select('_id name parentId');
        const cashierIds = cashiers.map((c) => c._id);

        // Walk-in sales by cashier (soldBy)
        const walkinSales = await Order.aggregate([
            { $match: { soldBy: { $in: cashierIds }, orderType: 'walkin', orderStatus: 'Delivered' } },
            { $group: { _id: '$soldBy', totalSales: { $sum: '$totalAmount' }, totalOrders: { $sum: 1 } } },
        ]);

        // Online orders prepared by cashier (assignedTo, status Ready or Delivered)
        const onlineSales = await Order.aggregate([
            { $match: { assignedTo: { $in: cashierIds }, orderStatus: { $in: ['Ready', 'Dispatched', 'Delivered', 'ready_for_pickup', 'picked_up'] } } },
            { $group: { _id: '$assignedTo', totalSales: { $sum: '$totalAmount' }, totalOrders: { $sum: 1 } } },
        ]);

        // Merge walk-in + online sales into a map
        const employeeMap = new Map();
        walkinSales.forEach((s) => {
            employeeMap.set(s._id.toString(), { ...s, onlineSales: 0, onlineOrders: 0 });
        });
        onlineSales.forEach((s) => {
            const id = s._id.toString();
            if (employeeMap.has(id)) {
                employeeMap.get(id).totalSales += s.totalSales;
                employeeMap.get(id).totalOrders += s.totalOrders;
            } else {
                employeeMap.set(id, {
                    _id: s._id,
                    totalSales: s.totalSales,
                    totalOrders: s.totalOrders,
                    onlineSales: s.totalSales,
                    onlineOrders: s.totalOrders,
                    walkinSales: 0,
                    walkinOrders: 0,
                });
            }
        });

        // Top 10 by totalSales, joined with cashier/manager names
        const topEmployees = Array.from(employeeMap.values())
            .sort((a, b) => b.totalSales - a.totalSales)
            .slice(0, 10)
            .map((e) => {
                const cashier = cashiers.find((c) => c._id.toString() === e._id.toString());
                const manager = managers.find((m) => m._id.toString() === cashier?.parentId?.toString());
                return {
                    employeeId: e._id,
                    name: cashier?.name || 'Unknown',
                    branchName: manager?.branchName || manager?.pharmacyName || 'Unknown',
                    totalSales: e.totalSales,
                    totalOrders: e.totalOrders,
                };
            });

        res.json({ success: true, data: topEmployees });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch top employees', error: error.message });
    }
});


/**
 * @swagger
 * /api/ceo/managers:
 *   post:
 *     summary: Add a manager (pharmacist) under the CEO's business
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               email: { type: string }
 *               password: { type: string }
 *               phone: { type: string }
 *               branchName: { type: string }
 *     responses:
 *       201:
 *         description: Manager created successfully
 *       400:
 *         description: Email already registered
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// Instant manager creation has been retired — every new branch now requires
// admin-approved manager credentials via POST /api/branch-requests.
router.post('/managers', protect, ceoOnly, async (req, res) => {
    res.status(403).json({
        success: false,
        message: 'Direct manager creation is no longer supported. Submit a branch request via /api/branch-requests for admin approval.',
    });
});


router.patch('/managers/:id/toggle', protect, ceoOnly, async (req, res) => {
    try {
        const manager = await User.findOne({ _id: req.params.id, parentId: req.user.id, role: 'pharmacist' });
        if (!manager) {
            return res.status(404).json({ success: false, message: 'Manager not found' });
        }
        manager.isActive = !manager.isActive;
        await manager.save();
        res.json({
            success: true,
            message: `Manager ${manager.isActive ? 'activated' : 'deactivated'}`,
            data: { _id: manager._id, name: manager.name, email: manager.email, branchName: manager.branchName, isActive: manager.isActive }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update manager', error: error.message });
    }
});

router.put('/managers/:id/reset-password', protect, ceoOnly, async (req, res) => {
    try {
        const { newPassword } = req.body;
        if (!newPassword || newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
        }
        const manager = await User.findOne({ _id: req.params.id, parentId: req.user.id, role: 'pharmacist' });
        if (!manager) {
            return res.status(404).json({ success: false, message: 'Manager not found' });
        }
        manager.password = newPassword;
        await manager.save();
        res.json({ success: true, message: 'Password reset successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to reset password', error: error.message });
    }
});

router.delete('/managers/:id', protect, ceoOnly, async (req, res) => {
    try {
        const manager = await User.findOne({ _id: req.params.id, parentId: req.user.id, role: 'pharmacist' });
        if (!manager) {
            return res.status(404).json({ success: false, message: 'Manager not found' });
        }
        await manager.deleteOne();
        res.json({ success: true, message: 'Manager removed successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to remove manager', error: error.message });
    }
});
/**
 * @swagger
 * /api/ceo/managers/:id/employees:
 *   get:
 *     summary: List all cashiers under a specific manager (branch) owned by this CEO
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Array of cashiers under the manager
 *       404:
 *         description: Manager not found
 */
router.get('/managers/:id/employees', protect, ceoOnly, async (req, res) => {
    try {
        // Manager (branch) must belong to this CEO
        const manager = await User.findOne({ _id: req.params.id, parentId: req.user.id, role: 'pharmacist' });
        if (!manager) {
            return res.status(404).json({ success: false, message: 'Manager not found' });
        }

        const cashiers = await User.find({ parentId: manager._id, role: 'cashier' })
            .select('_id name email isActive createdAt branchName')
            .sort({ createdAt: -1 });

        const branchName = manager.branchName || manager.pharmacyName || 'Unknown';

        const data = cashiers.map((c) => ({
            _id: c._id,
            name: c.name,
            email: c.email,
            isActive: c.isActive,
            createdAt: c.createdAt,
            branchName: c.branchName || branchName,
        }));

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch employees', error: error.message });
    }
});

/**
 * @swagger
 * /api/ceo/inventory:
 *   get:
 *     summary: Consolidated medicine inventory grouped by branch for this CEO
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Medicine inventory grouped per branch
 */
router.get('/inventory', protect, ceoOnly, async (req, res) => {
    try {
        // All managers (branches) under this CEO
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' })
            .select('_id name branchName pharmacyName');

        const inventory = await Promise.all(
            managers.map(async (manager) => {
                const medicines = await Medicine.find({ pharmacistId: manager._id })
                    .select('_id name stockQuantity price expiryDate');

                return {
                    branchName: manager.branchName || manager.pharmacyName || 'Unknown',
                    managerName: manager.name,
                    managerId: manager._id,
                    medicines: medicines.map((med) => ({
                        _id: med._id,
                        name: med.name,
                        stockQuantity: med.stockQuantity,
                        price: med.price,
                        expiryDate: med.expiryDate || null,
                        batchNumber: null, // batchNumber not modeled — kept null for graceful handling
                    })),
                };
            })
        );

        res.json({ success: true, count: inventory.length, data: inventory });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch inventory', error: error.message });
    }
});

/**
 * @swagger
 * /api/ceo/expiry-alerts:
 *   get:
 *     summary: Medicines nearing expiry grouped by branch for this CEO
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: days
 *         schema: { type: integer, enum: [30, 60, 90] }
 *     responses:
 *       200:
 *         description: Expiring medicines grouped per branch
 */
router.get('/expiry-alerts', protect, ceoOnly, async (req, res) => {
    try {
        const allowed = [30, 60, 90];
        const days = allowed.includes(Number(req.query.days)) ? Number(req.query.days) : 90;
        const now = new Date();
        const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
        const DAY = 24 * 60 * 60 * 1000;

        // All managers (branches) under this CEO
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' })
            .select('_id name branchName pharmacyName');

        const data = await Promise.all(
            managers.map(async (manager) => {
                const medicines = await Medicine.find({
                    pharmacistId: manager._id,
                    expiryDate: { $exists: true, $gte: now, $lte: end },
                })
                    .sort({ expiryDate: 1 })
                    .select('_id name batchNumber stockQuantity expiryDate');

                const alerts = medicines.map((med) => ({
                    medicineId: med._id,
                    name: med.name,
                    batchNumber: med.batchNumber || null,
                    stockQuantity: med.stockQuantity,
                    expiryDate: med.expiryDate,
                    daysLeft: Math.ceil(((new Date(med.expiryDate)).getTime() - now.getTime()) / DAY),
                }));

                return {
                    branchName: manager.branchName || manager.pharmacyName || 'Unknown',
                    managerName: manager.name,
                    alerts,
                };
            })
        );

        res.json({ success: true, count: data.reduce((s, b) => s + b.alerts.length, 0), data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch expiry alerts', error: error.message });
    }
});

/**
 * @swagger
 * /api/ceo/shifts:
 *   get:
 *     summary: View all shifts across all the CEO's branches, filterable by date or cashier
 *     tags: [CEO]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: cashierId
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: List of shifts enriched with cashier and branch names
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/shifts', protect, ceoOnly, async (req, res) => {
    try {
        // Coerced to strings so a bracketed query param cannot arrive as a Mongo
        // operator object (see utils/sanitize.js).
        const date = asString(req.query.date);
        const cashierId = asString(req.query.cashierId);

        // All managers (branches) under this CEO, then all cashiers under those managers
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' });
        const managerIds = managers.map((m) => m._id);

        const cashiers = await User.find({ parentId: { $in: managerIds }, role: 'cashier' });
        const cashierIds = cashiers.map((c) => c._id);

        let query = { cashierId: { $in: cashierIds } };

        if (cashierId && cashierIds.some((c) => c.toString() === cashierId)) {
            query.cashierId = cashierId;
        }

        if (date) {
            const startOfDay = new Date(date);
            startOfDay.setHours(0, 0, 0, 0);
            const endOfDay = new Date(date);
            endOfDay.setHours(23, 59, 59, 999);
            query.clockIn = { $gte: startOfDay, $lte: endOfDay };
        }

        const shifts = await Shift.find(query).sort({ clockIn: -1 });

        const data = shifts.map((s) => {
            const cashier = cashiers.find((c) => c._id.toString() === s.cashierId.toString());
            const manager = managers.find((m) => m._id.toString() === cashier?.parentId?.toString());
            return {
                ...s.toObject(),
                cashierName: cashier?.name || 'Unknown',
                branchName: manager?.branchName || manager?.pharmacyName || 'Unknown',
                duration: s.clockOut
                    ? ((new Date(s.clockOut) - new Date(s.clockIn)) / (1000 * 60 * 60)).toFixed(2)
                    : null,
            };
        });

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch shifts', error: error.message });
    }
});

export default router;
import express from 'express';
import User from '../models/User.js';
import Shift from '../models/Shift.js';
import Order from '../models/Order.js';
import { protect, authorize } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { areStrings } from '../utils/sanitize.js';

const router = express.Router();

/**
 * @swagger
 * /api/employees:
 *   post:
 *     summary: Add a cashier under the manager's branch
 *     tags: [Employees]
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
 *     responses:
 *       201:
 *         description: Cashier added successfully
 *       400:
 *         description: Email already registered
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post('/', protect, authorize('pharmacist'), requireSubscription, async (req, res) => {
    try {
        const { name, email, password, phone } = req.body;

        // Operator objects are rejected before the lookup: `email: {"$gt":""}`
        // matched the first user in the collection, so this endpoint answered
        // "Email already registered" for every request and cashier creation
        // became permanently unusable. See utils/sanitize.js.
        if (!areStrings(req.body, ['name', 'email', 'password', 'phone'])) {
            return res.status(400).json({ success: false, message: 'Invalid input' });
        }

        // a. Check if email already exists
        const existing = await User.findOne({ email });
        if (existing) {
            return res.status(400).json({ success: false, message: 'Email already registered' });
        }

        // b. Create cashier user under this manager
        const cashier = await User.create({
            name,
            email,
            password,
            phone,
            role: 'cashier',
            parentId: req.user.id,          // manager's ID
            pharmacyName: req.user.pharmacyName,
            branchName: req.user.branchName || req.user.pharmacyName,
            isApproved: true,
            isActive: true,
        });

        // c. Return success with safe fields only (never password)
        res.status(201).json({
            success: true,
            message: 'Cashier added successfully',
            data: {
                _id: cashier._id,
                name: cashier.name,
                email: cashier.email,
                phone: cashier.phone,
                isActive: cashier.isActive,
                branchName: cashier.branchName,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to add cashier' });
    }
});
/**
 * @swagger
 * /api/employees:
 *   get:
 *     summary: List cashiers under the manager's branch
 *     tags: [Employees]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of cashiers
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const cashiers = await User.find({ parentId: req.user.id, role: 'cashier' })
            .select('_id name email phone isActive createdAt branchName')
            .sort({ createdAt: -1 })
            .lean();

        const ids = cashiers.map((c) => c._id);

        // Today's window in server-local time, so the count matches what the
        // cashier sees on their own "My Sales" screen (routes/cashier.js).
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const endOfToday = new Date(startOfToday);
        endOfToday.setDate(endOfToday.getDate() + 1);

        // Two batched lookups for the whole list rather than a query per
        // cashier. `soldBy` is the walk-in seller — `assignedTo` (which the
        // frontend used to filter on) is only set for online orders, which is
        // why every card previously showed 0.
        const [counts, activeShifts] = await Promise.all([
            Order.aggregate([
                { $match: { soldBy: { $in: ids }, createdAt: { $gte: startOfToday, $lt: endOfToday } } },
                { $group: { _id: '$soldBy', count: { $sum: 1 } } },
            ]),
            Shift.find({ cashierId: { $in: ids }, isActive: true }).select('cashierId').lean(),
        ]);

        const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
        const activeSet = new Set(activeShifts.map((s) => String(s.cashierId)));

        const data = cashiers.map((c) => ({
            ...c,
            todayOrders: countMap.get(String(c._id)) || 0,
            hasActiveShift: activeSet.has(String(c._id)),
        }));

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch cashiers' });
    }
});

/**
 * @swagger
 * /api/employees/:id/toggle:
 *   patch:
 *     summary: Activate or deactivate a cashier
 *     tags: [Employees]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Cashier activated/deactivated
 *       404:
 *         description: Cashier not found
 */
router.patch('/:id/toggle', protect, authorize('pharmacist'), requireSubscription, async (req, res) => {
    try {
        const user = await User.findOne({
            _id: req.params.id,
            parentId: req.user.id,
            role: 'cashier',
        });
        if (!user) return res.status(404).json({ success: false, message: 'Cashier not found' });

        user.isActive = !user.isActive;
        await user.save();

        res.json({
            success: true,
            message: `Cashier ${user.isActive ? 'activated' : 'deactivated'}`,
            data: { _id: user._id, name: user.name, isActive: user.isActive },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update cashier' });
    }
});
/**
 * @swagger
 * /api/employees/:id:
 *   delete:
 *     summary: Remove a cashier from the manager's branch
 *     tags: [Employees]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Cashier removed successfully
 *       404:
 *         description: Cashier not found
 */
router.delete('/:id', protect, authorize('pharmacist'), requireSubscription, async (req, res) => {
    try {
        // Enforce ownership: only cashiers belonging to this manager can be removed
        const user = await User.findOne({
            _id: req.params.id,
            parentId: req.user.id,
            role: 'cashier',
        });
        if (!user) return res.status(404).json({ success: false, message: 'Cashier not found' });

        await User.findByIdAndDelete(req.params.id);
        res.json({ success: true, message: 'Cashier removed successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to remove cashier' });
    }
});

/**
 * @swagger
 * /api/employees/:id/reset-password:
 *   put:
 *     summary: Reset a cashier's password
 *     tags: [Employees]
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
 *               newPassword: { type: string }
 *     responses:
 *       200:
 *         description: Password reset successfully
 *       404:
 *         description: Cashier not found
 */
router.put('/:id/reset-password', protect, authorize('pharmacist'), requireSubscription, async (req, res) => {
    try {
        const { newPassword } = req.body;
        // Owner check
        const cashier = await User.findOne({
            _id: req.params.id,
            parentId: req.user.id,
            role: 'cashier',
        });
        if (!cashier) return res.status(404).json({ success: false, message: 'Cashier not found' });

        // pre('save') hook hashes the password automatically
        cashier.password = newPassword;
        await cashier.save();

        res.json({ success: true, message: 'Password reset successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to reset password' });
    }
});

/**
 * @swagger
 * /api/employees/:id/shifts:
 *   get:
 *     summary: Get shift history for a cashier under this manager
 *     tags: [Employees]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: List of shifts for the cashier
 *       404:
 *         description: Cashier not found
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get('/:id/shifts', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const cashier = await User.findOne({ _id: req.params.id, parentId: req.user.id, role: 'cashier' });
        if (!cashier) return res.status(404).json({ success: false, message: 'Cashier not found' });

        const shifts = await Shift.find({ cashierId: req.params.id }).sort({ clockIn: -1 });

        const data = shifts.map((s) => ({
            ...s.toObject(),
            duration: s.clockOut
                ? ((new Date(s.clockOut) - new Date(s.clockIn)) / (1000 * 60 * 60)).toFixed(2)
                : null,
        }));

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch shifts' });
    }
});

export default router;
import express from 'express';
import mongoose from 'mongoose';

import MissedSale from '../models/MissedSale.js';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect, checkApproval } from '../middleware/auth.js';
import { asString } from '../utils/sanitize.js';

const router = express.Router();

const REASONS = ['out_of_stock', 'not_stocked', 'wrong_brand', 'price_too_high', 'other'];
const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/**
 * Which pharmacy a request belongs to.
 *
 * A manager IS the branch; a cashier belongs to one through parentId. Either
 * way it is derived from the signed-in user and never read from the body — a
 * cashier must not be able to log a missed sale against another pharmacy.
 */
const resolveBranch = async (user) => {
    if (user.role === 'pharmacist') return user.id;
    if (user.role === 'cashier') {
        const cashier = await User.findById(user.id).select('parentId');
        return cashier?.parentId || null;
    }
    return null;
};

router.use(protect);

/**
 * @swagger
 * /api/missed-sales:
 *   post:
 *     summary: Log a sale the pharmacy could not make
 *     description: >
 *       Open to the cashier at the till and to the manager. Deliberately NOT
 *       behind requireSubscription — that gate must never sit in front of a
 *       cashier route, or a lapsed subscription locks the POS.
 *     tags: [Missed Sales]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Missed sale logged }
 *       400: { description: Validation error }
 *       403: { description: Not attached to a pharmacy }
 */
router.post('/', async (req, res) => {
    try {
        if (!['pharmacist', 'cashier'].includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Not authorised to log missed sales' });
        }
        const pharmacistId = await resolveBranch(req.user);
        if (!pharmacistId) {
            return res.status(403).json({ success: false, message: 'Your account is not attached to a pharmacy' });
        }

        const medicineName = asString(req.body.medicineName)?.trim();
        if (!medicineName) {
            return res.status(400).json({ success: false, message: 'Enter the medicine the customer asked for' });
        }
        const requestedQty = Number(req.body.requestedQty);
        if (!Number.isInteger(requestedQty) || requestedQty < 1 || requestedQty > 100000) {
            return res.status(400).json({ success: false, message: 'Quantity requested must be a whole number of at least 1' });
        }
        const reason = asString(req.body.reason);
        if (!REASONS.includes(reason)) {
            return res.status(400).json({ success: false, message: 'Choose a reason for the missed sale' });
        }

        // Only linked when the cashier picked something genuinely in this
        // pharmacy's inventory; anything else is recorded as free text, which
        // is the point (see the note on the model).
        let medicineId = null;
        const supplied = asString(req.body.medicineId);
        if (supplied && isObjectId(supplied)) {
            const owned = await Medicine.exists({ _id: supplied, pharmacistId });
            if (owned) medicineId = supplied;
        }

        const missed = await MissedSale.create({
            medicineName,
            genericName: asString(req.body.genericName)?.trim() || '',
            medicineId,
            requestedQty,
            customerPhone: asString(req.body.customerPhone)?.trim() || '',
            reason,
            pharmacistId,
            loggedBy: req.user.id,
        });

        res.status(201).json({ success: true, data: missed, message: 'Missed sale logged. Thank you.' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to log the missed sale' });
    }
});

// Everything below is the manager's report.
router.use(checkApproval);

const managerOnly = (req, res, next) => {
    if (req.user.role !== 'pharmacist') {
        return res.status(403).json({ success: false, message: 'Manager only' });
    }
    next();
};

/**
 * @swagger
 * /api/missed-sales:
 *   get:
 *     summary: Missed sales report, plus the top missed medicines this week
 *     tags: [Missed Sales]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Rows and the weekly rollup }
 *       403: { description: Manager only }
 */
router.get('/', managerOnly, async (req, res) => {
    try {
        const rows = await MissedSale.find({ pharmacistId: req.user.id })
            .populate('loggedBy', 'name')
            .sort({ createdAt: -1 })
            .limit(500)
            .lean();

        // "This week" = the last 7 days, measured from LOCAL midnight 6 days
        // ago. Not toISOString(): east of UTC that would start the window at
        // 05:00 and drop everything logged earlier that morning — the same
        // trap the profit analytics date filter had to be fixed for.
        const since = new Date();
        since.setDate(since.getDate() - 6);
        since.setHours(0, 0, 0, 0);

        const weekRows = rows.filter((r) => new Date(r.createdAt) >= since);
        const byName = new Map();
        for (const r of weekRows) {
            // Grouped case-insensitively on the name: free text means the same
            // medicine arrives as "Brufen 400mg" and "brufen 400MG", and two
            // rows of one each is a weaker signal than one row of two.
            const key = r.medicineName.trim().toLowerCase();
            if (!byName.has(key)) {
                byName.set(key, {
                    medicineName: r.medicineName.trim(),
                    genericName: r.genericName || '',
                    medicineId: r.medicineId ? String(r.medicineId) : null,
                    requests: 0,
                    totalQty: 0,
                });
            }
            const row = byName.get(key);
            row.requests += 1;
            row.totalQty += r.requestedQty || 0;
            if (!row.medicineId && r.medicineId) row.medicineId = String(r.medicineId);
            if (!row.genericName && r.genericName) row.genericName = r.genericName;
        }

        const topThisWeek = [...byName.values()]
            .sort((a, b) => b.requests - a.requests || b.totalQty - a.totalQty)
            .slice(0, 10)
            // Doubling the missed quantity is the brief's suggested reorder:
            // enough to cover the demand already seen plus the same again,
            // since a missed sale is a floor on real demand, not a measure of it.
            .map((r) => ({ ...r, suggestedOrderQty: r.totalQty * 2 }));

        res.json({
            success: true,
            count: rows.length,
            data: { rows, topThisWeek, weekStart: since },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch missed sales' });
    }
});

export default router;

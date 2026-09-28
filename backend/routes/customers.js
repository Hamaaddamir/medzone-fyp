import express from 'express';
import mongoose from 'mongoose';

import Customer from '../models/Customer.js';
import CreditPayment from '../models/CreditPayment.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { asString } from '../utils/sanitize.js';

const router = express.Router();

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * The pharmacy a request belongs to.
 *
 * A manager IS the branch; a cashier belongs to one through parentId. Cashiers
 * need to read and create customers at the till, so both roles resolve here —
 * always derived from the signed-in user, never from the body.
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

// ─── Cashier-accessible: find and quick-create a customer at the till ────────
// Deliberately BEFORE the manager-only gate below, and deliberately without
// requireSubscription — that gate must never sit in front of a cashier route or
// a lapsed subscription locks the POS.

/**
 * @swagger
 * /api/customers/search:
 *   get:
 *     summary: Find a credit customer by name or phone (cashier or manager)
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Matching active customers }
 */
router.get('/search', async (req, res) => {
    try {
        const pharmacistId = await resolveBranch(req.user);
        if (!pharmacistId) {
            return res.status(403).json({ success: false, message: 'Your account is not attached to a pharmacy' });
        }
        const q = asString(req.query.q)?.trim() || '';
        const filter = { pharmacistId, isActive: true };
        if (q) {
            // Escaped — a search box must not accept regex syntax.
            const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            filter.$or = [
                { name: new RegExp(safe, 'i') },
                { phone: new RegExp(safe, 'i') },
            ];
        }
        const customers = await Customer.find(filter)
            .select('_id name phone creditLimit currentBalance')
            .sort({ name: 1 })
            .limit(25)
            .lean();
        res.json({ success: true, count: customers.length, data: customers });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to search customers' });
    }
});

/**
 * @swagger
 * /api/customers/quick-create:
 *   post:
 *     summary: Register a walk-in credit customer from the till (name + phone)
 *     description: >
 *       Creates with creditLimit 0, which the POS treats as "no credit agreed"
 *       and blocks — a cashier can record who someone is, but only a manager
 *       can decide how much they may owe.
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Customer created }
 *       409: { description: That phone number is already registered }
 */
router.post('/quick-create', async (req, res) => {
    try {
        const pharmacistId = await resolveBranch(req.user);
        if (!pharmacistId) {
            return res.status(403).json({ success: false, message: 'Your account is not attached to a pharmacy' });
        }
        const name = asString(req.body.name)?.trim();
        const phone = asString(req.body.phone)?.trim();
        if (!name || !phone) {
            return res.status(400).json({ success: false, message: 'Name and phone number are both required' });
        }

        const existing = await Customer.findOne({ pharmacistId, phone });
        if (existing) {
            // Hand the existing record back rather than erroring blindly — the
            // cashier's intent is "use this customer", and they have just
            // proved the phone number is right.
            return res.status(409).json({
                success: false,
                code: 'ALREADY_EXISTS',
                message: `${existing.name} is already registered with that number.`,
                data: existing,
            });
        }

        // creditLimit is NOT accepted here. A cashier registering a walk-in
        // must not be able to grant them credit in the same action.
        const customer = await Customer.create({ name, phone, pharmacistId });
        res.status(201).json({ success: true, data: customer, message: 'Customer registered' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to register customer' });
    }
});

/**
 * @swagger
 * /api/customers/credit-exposure:
 *   get:
 *     summary: Outstanding credit per branch (CEO only)
 *     description: >
 *       Sum of Customer.currentBalance grouped by branch. Credit is the one
 *       number a CEO cannot see from revenue alone — a branch can look like the
 *       best performer while most of its sales are still unpaid.
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Per-branch exposure plus the group total }
 *       403: { description: CEO only }
 */
router.get('/credit-exposure', async (req, res) => {
    try {
        if (req.user.role !== 'ceo') {
            return res.status(403).json({ success: false, message: 'CEO only' });
        }
        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' })
            .select('_id name pharmacyName branchName')
            .lean();
        if (managers.length === 0) {
            return res.json({ success: true, data: { branches: [], totalExposure: 0, highestRiskBranchId: null } });
        }

        const rows = await Customer.aggregate([
            { $match: { pharmacistId: { $in: managers.map((m) => m._id) } } },
            {
                $group: {
                    _id: '$pharmacistId',
                    outstanding: { $sum: '$currentBalance' },
                    // Only customers who actually owe something count as
                    // exposure; a registered customer at zero is not a risk.
                    customersOwing: { $sum: { $cond: [{ $gt: ['$currentBalance', 0] }, 1, 0] } },
                    creditLimitTotal: { $sum: '$creditLimit' },
                },
            },
        ]);
        const byBranch = new Map(rows.map((r) => [String(r._id), r]));

        const branches = managers.map((m) => {
            const r = byBranch.get(String(m._id)) || {};
            return {
                branchId: String(m._id),
                branchName: m.branchName || m.pharmacyName || m.name,
                outstanding: round2(r.outstanding || 0),
                customersOwing: r.customersOwing || 0,
                creditLimitTotal: round2(r.creditLimitTotal || 0),
            };
        }).sort((a, b) => b.outstanding - a.outstanding);

        res.json({
            success: true,
            data: {
                branches,
                totalExposure: round2(branches.reduce((sum, b) => sum + b.outstanding, 0)),
                // Sorted descending, so the first row is the most exposed —
                // null when nobody owes anything anywhere.
                highestRiskBranchId: branches[0]?.outstanding > 0 ? branches[0].branchId : null,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to build the credit exposure report' });
    }
});

// ─── Manager-only from here down ─────────────────────────────────────────────
router.use(authorize('pharmacist'));
router.use(checkApproval);

/**
 * @swagger
 * /api/customers:
 *   get:
 *     summary: Credit customers for this pharmacy
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Customers plus the total outstanding }
 */
router.get('/', async (req, res) => {
    try {
        const filter = { pharmacistId: req.user.id };
        // Backs the dashboard widget's click-through.
        if (asString(req.query.owing) === 'true') filter.currentBalance = { $gt: 0 };

        const customers = await Customer.find(filter).sort({ currentBalance: -1, name: 1 }).lean();
        const totalOutstanding = round2(
            customers.reduce((sum, c) => sum + (c.currentBalance || 0), 0)
        );
        res.json({ success: true, count: customers.length, totalOutstanding, data: customers });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch customers' });
    }
});

/**
 * @swagger
 * /api/customers:
 *   post:
 *     summary: Create a credit customer
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Customer created }
 *       409: { description: Phone already registered }
 */
router.post('/', async (req, res) => {
    try {
        const name = asString(req.body.name)?.trim();
        const phone = asString(req.body.phone)?.trim();
        if (!name || !phone) {
            return res.status(400).json({ success: false, message: 'Name and phone number are both required' });
        }
        const creditLimit = Number(req.body.creditLimit ?? 0);
        if (!Number.isFinite(creditLimit) || creditLimit < 0) {
            return res.status(400).json({ success: false, message: 'Credit limit must be zero or more' });
        }

        if (await Customer.findOne({ pharmacistId: req.user.id, phone })) {
            return res.status(409).json({ success: false, message: 'A customer with that phone number already exists' });
        }

        const customer = await Customer.create({
            name,
            phone,
            cnic: asString(req.body.cnic)?.trim() || '',
            address: asString(req.body.address)?.trim() || '',
            creditLimit,
            // currentBalance is NOT accepted from the client. It is a derived
            // ledger figure that only a credit sale or a recorded payment may
            // move; letting it be set here would make the debt editable.
            pharmacistId: req.user.id,
        });
        res.status(201).json({ success: true, data: customer, message: 'Customer added' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to add customer' });
    }
});

/**
 * @swagger
 * /api/customers/{id}:
 *   put:
 *     summary: Update a credit customer
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Customer updated }
 *       404: { description: Not found }
 */
router.put('/:id', async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }
        const updates = {};
        if (req.body.name !== undefined) {
            const name = asString(req.body.name)?.trim();
            if (!name) return res.status(400).json({ success: false, message: 'Name is required' });
            updates.name = name;
        }
        if (req.body.phone !== undefined) {
            const phone = asString(req.body.phone)?.trim();
            if (!phone) return res.status(400).json({ success: false, message: 'Phone number is required' });
            const clash = await Customer.findOne({
                pharmacistId: req.user.id,
                phone,
                _id: { $ne: req.params.id },
            });
            if (clash) {
                return res.status(409).json({ success: false, message: 'Another customer already uses that phone number' });
            }
            updates.phone = phone;
        }
        for (const field of ['cnic', 'address']) {
            if (req.body[field] !== undefined) updates[field] = asString(req.body[field])?.trim() || '';
        }
        if (req.body.creditLimit !== undefined) {
            const creditLimit = Number(req.body.creditLimit);
            if (!Number.isFinite(creditLimit) || creditLimit < 0) {
                return res.status(400).json({ success: false, message: 'Credit limit must be zero or more' });
            }
            updates.creditLimit = creditLimit;
        }
        if (req.body.isActive !== undefined) updates.isActive = !!req.body.isActive;
        // currentBalance deliberately absent — see POST above.

        // Ownership is part of the FILTER, not a check afterwards.
        const customer = await Customer.findOneAndUpdate(
            { _id: req.params.id, pharmacistId: req.user.id },
            updates,
            { new: true, runValidators: true }
        );
        if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
        res.json({ success: true, data: customer, message: 'Customer updated' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update customer' });
    }
});

/**
 * @swagger
 * /api/customers/{id}:
 *   delete:
 *     summary: Disable a customer (soft delete — never removed)
 *     description: >
 *       Sets isActive false. A customer with ledger history is never hard
 *       deleted: doing so would orphan every credit sale and payment that
 *       references them.
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Customer disabled }
 *       404: { description: Not found }
 */
router.delete('/:id', async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }
        const customer = await Customer.findOneAndUpdate(
            { _id: req.params.id, pharmacistId: req.user.id },
            { isActive: false },
            { new: true }
        );
        if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

        res.json({
            success: true,
            data: customer,
            // Disabling stops new credit; it does not forgive the debt, and
            // saying so prevents a manager assuming the khata is settled.
            message: customer.currentBalance > 0
                ? `${customer.name} disabled. Their outstanding balance of Rs ${customer.currentBalance} still stands.`
                : `${customer.name} disabled.`,
        });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to disable customer' });
    }
});

/**
 * @swagger
 * /api/customers/{id}/ledger:
 *   get:
 *     summary: Full transaction history with a server-computed running balance
 *     description: >
 *       Credit sales and payments merged into one chronological list. The
 *       running balance is computed HERE, not on the client: it is the number a
 *       customer argues about, and two clients recomputing it from partial data
 *       is how two different answers appear.
 *     tags: [Customers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Merged ledger, oldest first }
 *       404: { description: Not found }
 */
router.get('/:id/ledger', async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }
        const customer = await Customer.findOne({ _id: req.params.id, pharmacistId: req.user.id }).lean();
        if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

        const [sales, payments] = await Promise.all([
            Order.find({ creditCustomerId: customer._id, isCreditSale: true })
                .select('_id orderId totalAmount createdAt paymentStatus creditOverrideId overriddenBy items')
                .populate('overriddenBy', 'name')
                .sort({ createdAt: 1 })
                .lean(),
            CreditPayment.find({ customerId: customer._id })
                .populate('collectedBy', 'name')
                .sort({ createdAt: 1 })
                .lean(),
        ]);

        const entries = [
            ...sales.map((o) => ({
                type: 'sale',
                id: String(o._id),
                reference: o.orderId,
                createdAt: o.createdAt,
                // A sale INCREASES what is owed.
                amount: round2(o.totalAmount),
                paymentStatus: o.paymentStatus,
                itemCount: (o.items || []).length,
                hasOverride: !!o.creditOverrideId,
                overriddenByName: o.overriddenBy?.name || '',
            })),
            ...payments.map((p) => ({
                type: 'payment',
                id: String(p._id),
                reference: p.referenceNumber || '',
                createdAt: p.createdAt,
                // A payment DECREASES it.
                amount: round2(p.amount),
                paymentMethod: p.paymentMethod,
                isOverpayment: !!p.isOverpayment,
                collectedByName: p.collectedBy?.name || '',
                notes: p.notes || '',
            })),
        ].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        // Replayed forward from zero. The running total is floored at 0 for the
        // same reason Customer.currentBalance is: an overpayment writes off the
        // remaining debt and the excess is flagged on the payment, rather than
        // the ledger drifting into a negative that reads as "we owe them".
        let running = 0;
        const ledger = entries.map((e) => {
            running = e.type === 'sale'
                ? round2(running + e.amount)
                : Math.max(0, round2(running - e.amount));
            return { ...e, runningBalance: running };
        });

        res.json({
            success: true,
            data: {
                customer,
                ledger,
                // Exposed so the UI can show it if the replayed total and the
                // stored balance ever disagree, rather than quietly showing one.
                storedBalance: round2(customer.currentBalance),
                computedBalance: running,
                inSync: Math.abs(running - round2(customer.currentBalance)) < 0.01,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to build the ledger' });
    }
});

export default router;

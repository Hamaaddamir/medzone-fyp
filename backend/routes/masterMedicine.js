import express from 'express';
import MasterMedicine from '../models/MasterMedicine.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { asString } from '../utils/sanitize.js';

const router = express.Router();

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Reference-data catalogue: admin browses it, pharmacists (managers) search it
// to add stock, CEOs read it for the same reason a pharmacist would. No role
// here ever writes to this collection — it is seeded once, offline, by
// scripts/seedMasterMedicines.js.
router.use(protect);
router.use(authorize('admin', 'pharmacist', 'ceo'));
// No-ops for admin/ceo (it only checks role === 'pharmacist'); kept so an
// unapproved pharmacist account can't browse the catalogue before approval,
// same as every other pharmacist-facing route in the app.
router.use(checkApproval);

/**
 * @swagger
 * /api/master-medicines:
 *   get:
 *     summary: Search the shared medicine master catalogue (paginated)
 *     tags: [MasterMedicines]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: q
 *         schema: { type: string }
 *         description: Partial brand name, generic name, or manufacturer (prefix match)
 *       - in: query
 *         name: category
 *         schema: { type: string }
 *       - in: query
 *         name: dosageForm
 *         schema: { type: string }
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 25 }
 *         description: Capped at 100 — this collection has 18,706 rows and is never returned unpaginated.
 *     responses:
 *       200:
 *         description: Paginated catalogue results
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/', async (req, res) => {
    try {
        // Records dropped by a newer dataset are archived rather than deleted,
        // so pharmacy stock that already references one keeps resolving. They
        // must not show up as something new to add. `$ne: true` rather than
        // `false` so records seeded before the field existed still count as
        // active.
        const query = { isArchived: { $ne: true } };

        // Prefix search against three pre-lowercased, individually indexed
        // fields. Anchored (^) and case-matched rather than case-insensitive so
        // MongoDB can actually use the index instead of scanning all 18,706
        // rows — a case-insensitive regex can't, index or not. This is why the
        // seed script derives genericNameSearch/manufacturerSearch: the raw
        // genericName/manufacturer fields keep their display casing.
        const qStr = asString(req.query.q);
        if (qStr && qStr.trim()) {
            const term = escapeRegex(qStr.trim().toLowerCase().slice(0, 100));
            const prefix = new RegExp(`^${term}`);
            query.$or = [
                { searchName: prefix },
                { genericNameSearch: prefix },
                { manufacturerSearch: prefix },
            ];
        }

        // Exact-match dropdown filters. asString() rejects an operator object
        // like `category[$ne]=X` up front rather than splicing it into the
        // query (see utils/sanitize.js — this bit a public route before).
        const categoryStr = asString(req.query.category);
        if (categoryStr) query.category = categoryStr;

        const dosageFormStr = asString(req.query.dosageForm);
        if (dosageFormStr) query.dosageForm = dosageFormStr;

        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        // Never return all 18,706 rows at once — capped regardless of what a
        // caller asks for.
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
        const skip = (page - 1) * limit;

        const [data, total] = await Promise.all([
            MasterMedicine.find(query).sort({ name: 1 }).skip(skip).limit(limit).lean(),
            MasterMedicine.countDocuments(query),
        ]);

        res.json({
            success: true,
            count: total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
            data,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to search master catalogue' });
    }
});

/**
 * @swagger
 * /api/master-medicines/{id}:
 *   get:
 *     summary: Get a single master catalogue record
 *     tags: [MasterMedicines]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Master catalogue record
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/:id', async (req, res) => {
    try {
        const medicine = await MasterMedicine.findOne({
            _id: req.params.id,
            isArchived: { $ne: true },
        }).lean();
        if (!medicine) {
            return res.status(404).json({ success: false, message: 'Master medicine not found' });
        }
        res.json({ success: true, data: medicine });
    } catch (error) {
        // A malformed ObjectId throws a CastError — that's a bad id, not a
        // server fault.
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Master medicine not found' });
        }
        res.status(500).json({ success: false, message: 'Failed to fetch master medicine' });
    }
});

export default router;

import express from 'express';
import mongoose from 'mongoose';

import ControlledDrugLog, { normalizeCnic } from '../models/ControlledDrugLog.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { asString } from '../utils/sanitize.js';

const router = express.Router();

// Manager-only, matching routes/medicine.js and routes/purchases.js. No
// requireSubscription: a compliance register must stay readable even on a
// lapsed subscription — a DRAP inspector does not care about billing status,
// and this endpoint only ever reads.
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/**
 * Local start/end of day for a YYYY-MM-DD string.
 *
 * Components are read out rather than letting Date parse the string, because
 * `new Date('2026-09-18')` is defined to parse a bare date as UTC midnight —
 * which in UTC+5 starts the window at 05:00 local and silently drops every row
 * logged earlier that morning. The profit analytics endpoint had to be fixed
 * for exactly this.
 */
const toLocalBound = (value, endOfDay) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
    if (m) {
        const [, y, mo, da] = m;
        return endOfDay
            ? new Date(Number(y), Number(mo) - 1, Number(da), 23, 59, 59, 999)
            : new Date(Number(y), Number(mo) - 1, Number(da), 0, 0, 0, 0);
    }
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
};

/**
 * @swagger
 * /api/controlled-drugs:
 *   get:
 *     summary: The controlled drug register for this pharmacy
 *     description: >
 *       DRAP audit view. Filterable by date range, medicine and patient CNIC.
 *       CNIC filtering normalises the input first, so a search typed without
 *       dashes still matches the stored dashed form.
 *     tags: [Controlled Drugs]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: endDate
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: medicineId
 *         schema: { type: string }
 *       - in: query
 *         name: cnic
 *         schema: { type: string }
 *     responses:
 *       200: { description: Register rows, newest first }
 *       403: { description: Manager only }
 */
router.get('/', async (req, res) => {
    try {
        const filter = { sellingPharmacistId: req.user.id };

        const startDate = asString(req.query.startDate);
        const endDate = asString(req.query.endDate);
        const range = {};
        if (startDate) {
            const d = toLocalBound(startDate, false);
            if (d) range.$gte = d;
        }
        if (endDate) {
            const d = toLocalBound(endDate, true);
            if (d) range.$lte = d;
        }
        if (Object.keys(range).length) filter.soldAt = range;

        const medicineId = asString(req.query.medicineId);
        if (medicineId && isObjectId(medicineId)) filter.medicineId = medicineId;

        // Normalised before matching so "4220112345671" finds rows stored as
        // "42201-1234567-1". A partial entry that isn't a full CNIC falls back
        // to a prefix match, which is what a half-typed search should do.
        const cnicRaw = asString(req.query.cnic)?.trim();
        if (cnicRaw) {
            const normalised = normalizeCnic(cnicRaw);
            if (normalised) {
                filter.patientCNIC = normalised;
            } else {
                // Escaped: a CNIC search box must not accept regex syntax.
                const digits = cnicRaw.replace(/[^\d-]/g, '');
                if (digits) filter.patientCNIC = new RegExp('^' + digits.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
            }
        }

        const rows = await ControlledDrugLog.find(filter)
            .populate('cashierId', 'name')
            .sort({ soldAt: -1 })
            .limit(1000)
            .lean();

        res.json({ success: true, count: rows.length, data: rows });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch the controlled drug register' });
    }
});

export default router;

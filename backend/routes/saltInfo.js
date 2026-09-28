import express from 'express';
import mongoose from 'mongoose';
import Medicine from '../models/Medicine.js';
import SaltDictionary from '../models/SaltDictionary.js';
import { protect, authorize } from '../middleware/auth.js';
import { lookupSalt, toSaltInfo } from '../utils/saltLookup.js';
import { classInfo } from '../utils/classDescriptions.js';
import { asString } from '../utils/sanitize.js';

/**
 * Patient-facing medicine information from the MedZone salt dictionary.
 *
 * Mounted at /api/salt-info. The specific paths (/names, /lookup) are
 * registered BEFORE /:medicineId, or Express would read "names" as an id.
 */
const router = express.Router();

/**
 * @swagger
 * /api/salt-info/names:
 *   get:
 *     summary: Every salt name and alias, for the manager's Generic Name suggestions
 *     tags: [Salt Info]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Sorted list of names }
 */
router.get('/names', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const rows = await SaltDictionary.find({}).select('saltName aliases').lean();
        // The canonical saltName is what gets saved; aliases are offered so a
        // pharmacist typing "Acetaminophen" still finds Paracetamol.
        const names = rows.map((r) => ({ saltName: r.saltName, aliases: r.aliases || [] }))
            .sort((a, b) => a.saltName.localeCompare(b.saltName));
        res.json({ success: true, count: names.length, data: names });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load salt names' });
    }
});

/**
 * @swagger
 * /api/salt-info/lookup:
 *   get:
 *     summary: Salt information for a generic name, as the Edit Medicine form types it
 *     tags: [Salt Info]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: genericName, required: true, schema: { type: string } }
 *       - { in: query, name: medicineName, schema: { type: string }, description: Brand name placed in front of the description }
 *     responses:
 *       200: { description: The match, or data null when there is none }
 */
// By name rather than by medicine id: the form looks this up while the
// pharmacist is still editing, before anything is saved, and on a brand-new
// medicine that has no id at all.
router.get('/lookup', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const genericName = asString(req.query.genericName)?.trim();
        const medicineName = asString(req.query.medicineName)?.trim().slice(0, 120) || '';
        if (!genericName) return res.json({ success: true, data: null });

        const salt = await lookupSalt(genericName);
        res.json({ success: true, data: toSaltInfo(medicineName, salt) });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to look up salt information' });
    }
});

/**
 * @swagger
 * /api/salt-info/{medicineId}:
 *   get:
 *     summary: Salt information for one medicine, for the customer detail page
 *     tags: [Salt Info]
 *     security: []
 *     responses:
 *       200: { description: The salt entry, or data null when the medicine has no verified match }
 *       404: { description: Medicine not found }
 */
router.get('/:medicineId', async (req, res) => {
    try {
        const { medicineId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(medicineId)) {
            return res.status(404).json({ success: false, message: 'Medicine not found' });
        }

        const medicine = await Medicine.findById(medicineId)
            .select('name genericName drugClass pharmacistId')
            .populate({ path: 'pharmacistId', select: '_id', match: { role: 'pharmacist', isApproved: true } })
            .lean();
        // An unapproved pharmacy's stock is not on the storefront, so it has no
        // detail page to feed either.
        if (!medicine || !medicine.pharmacistId) {
            return res.status(404).json({ success: false, message: 'Medicine not found' });
        }

        // No generic name, or one the dictionary does not know: a 200 with no
        // data, not an error. The page shows its "not verified yet" message.
        const salt = medicine.genericName ? await lookupSalt(medicine.genericName) : null;
        // No dictionary entry: fall back to a general statement about the drug
        // class, when the class is one of the ten this app can speak for. That
        // answer is marked 'class-level' so the page never presents it as a
        // verified description.
        const data = toSaltInfo(medicine.name, salt)
            || classInfo(medicine.name, medicine.drugClass);
        res.json({
            success: true,
            medicineName: medicine.name,
            data,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load medicine information' });
    }
});

export default router;

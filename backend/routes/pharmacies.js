import express from 'express';
import User from '../models/User.js';
import Medicine from '../models/Medicine.js';

const router = express.Router();

// @route   GET /api/pharmacies
// @desc    Get all approved pharmacies (registered & selling medicines)
// @access  Public
router.get('/', async (req, res) => {
    try {
        const pharmacies = await User.find({
            role: 'pharmacist',
            isApproved: true,
        })
            .select('name email pharmacyName licenseNumber address phone latitude longitude openingTime closingTime role isApproved createdAt')
            .sort({ createdAt: -1 });

        console.log('Found pharmacies:', pharmacies.length);
        console.log('Pharmacy names:', pharmacies.map(p => ({ name: p.pharmacyName, role: p.role, isApproved: p.isApproved })));

        res.json({
            success: true,
            count: pharmacies.length,
            data: pharmacies,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch pharmacies', error: error.message });
    }
});

// @route   GET /api/pharmacies/:id/medicines
// @desc    Get all medicines for a specific pharmacy
// @access  Public
router.get('/:id/medicines', async (req, res) => {
    try {
        const pharmacy = await User.findOne({
            _id: req.params.id,
            role: 'pharmacist',
            isApproved: true,
        }).select('name pharmacyName licenseNumber');

        if (!pharmacy) {
            return res.status(404).json({ success: false, message: 'Pharmacy not found' });
        }

        const medicines = await Medicine.find({ pharmacistId: req.params.id }).sort({ createdAt: -1 });

        res.json({
            success: true,
            pharmacy,
            count: medicines.length,
            data: medicines,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch pharmacy medicines', error: error.message });
    }
});

export default router;

import express from 'express';
import Medicine from '../models/Medicine.js';
import { protect, authorize } from '../middleware/auth.js';


const router = express.Router();

// @route   GET /api/medicines/search
// @desc    Search medicines (Public)
// @access  Public
router.get('/search', async (req, res) => {
    try {
        const { q } = req.query;
        let query = {};

        if (q) {
            query = {
                isEmergency: { $ne: true },
                $or: [
                    { name: { $regex: q, $options: 'i' } },
                    { category: { $regex: q, $options: 'i' } },
                    { description: { $regex: q, $options: 'i' } }
                ]
            };
        } else {
            query = { isEmergency: { $ne: true } };
        }

        const medicines = await Medicine.find(query)
            .populate('pharmacistId', 'pharmacyName')
            .sort({ createdAt: -1 });

        res.json({
            success: true,
            count: medicines.length,
            data: medicines,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to search medicines',
            error: error.message,
        });
    }
});

// @route   GET /api/medicines/emergency
// @desc    Get all emergency medicines (Public)
// @access  Public
router.get('/emergency', async (req, res) => {
    try {
        const medicines = await Medicine.find({ isEmergency: true, stockQuantity: { $gt: 0 } })
            .populate('pharmacistId', 'pharmacyName name')
            .sort({ createdAt: -1 });

        res.json({
            success: true,
            count: medicines.length,
            data: medicines,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch emergency medicines',
            error: error.message,
        });
    }
});


// All routes require authentication and pharmacist role
router.use(protect);
router.use(authorize('pharmacist'));

// @route   GET /api/medicines
// @desc    Get all medicines for logged-in pharmacist
// @access  Private (Pharmacist)
router.get('/', async (req, res) => {
    try {
        const medicines = await Medicine.find({ pharmacistId: req.user.id }).sort({ createdAt: -1 });
        res.json({
            success: true,
            count: medicines.length,
            data: medicines,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch medicines',
            error: error.message,
        });
    }
});

// @route   POST /api/medicines
// @desc    Add new medicine
// @access  Private (Pharmacist)
router.post('/', async (req, res) => {
    try {
        const medicineData = {
            ...req.body,
            pharmacistId: req.user.id,
        };

        const medicine = await Medicine.create(medicineData);

        res.status(201).json({
            success: true,
            data: medicine,
            message: 'Medicine added successfully',
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: 'Failed to add medicine',
            error: error.message,
        });
    }
});

// @route   PUT /api/medicines/:id
// @desc    Update medicine
// @access  Private (Pharmacist)
router.put('/:id', async (req, res) => {
    try {
        let medicine = await Medicine.findById(req.params.id);

        if (!medicine) {
            return res.status(404).json({
                success: false,
                message: 'Medicine not found',
            });
        }

        // Make sure pharmacist owns this medicine
        if (medicine.pharmacistId.toString() !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to update this medicine',
            });
        }

        medicine = await Medicine.findByIdAndUpdate(req.params.id, req.body, {
            new: true,
            runValidators: true,
        });

        res.json({
            success: true,
            data: medicine,
            message: 'Medicine updated successfully',
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: 'Failed to update medicine',
            error: error.message,
        });
    }
});

// @route   DELETE /api/medicines/:id
// @desc    Delete medicine
// @access  Private (Pharmacist)
router.delete('/:id', async (req, res) => {
    try {
        const medicine = await Medicine.findById(req.params.id);

        if (!medicine) {
            return res.status(404).json({
                success: false,
                message: 'Medicine not found',
            });
        }

        // Make sure pharmacist owns this medicine
        if (medicine.pharmacistId.toString() !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to delete this medicine',
            });
        }

        await medicine.deleteOne();

        res.json({
            success: true,
            message: 'Medicine deleted successfully',
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to delete medicine',
            error: error.message,
        });
    }
});

export default router;

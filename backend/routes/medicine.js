import express from 'express';
import Medicine from '../models/Medicine.js';
import { protect, authorize } from '../middleware/auth.js';
import { uploadMedicineImage } from '../middleware/upload.js';

const router = express.Router();

const parseBoolean = (value, fallback = false) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.toLowerCase() === 'true';
    return fallback;
};

const toImageUrl = (file) => (file ? `/uploads/medicines/${file.filename}` : '');

// ─── PUBLIC ROUTES ────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/medicines/search:
 *   get:
 *     summary: Search medicines (public)
 *     description: Returns all non-emergency medicines. Optionally filter by name, category, or description using the `q` query parameter.
 *     tags: [Medicines]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: q
 *         schema:
 *           type: string
 *         required: false
 *         description: Search term (name, category, or description)
 *         example: panadol
 *     responses:
 *       200:
 *         description: List of matching medicines
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 3
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Medicine'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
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
                    { description: { $regex: q, $options: 'i' } },
                ],
            };
        } else {
            query = { isEmergency: { $ne: true } };
        }

        const medicines = await Medicine.find(query)
            .populate('pharmacistId', 'pharmacyName')
            .sort({ createdAt: -1 });

        res.json({ success: true, count: medicines.length, data: medicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to search medicines', error: error.message });
    }
});

/**
 * @swagger
 * /api/medicines/emergency:
 *   get:
 *     summary: Get all emergency medicines (public)
 *     description: Returns all medicines flagged as emergency with stock > 0.
 *     tags: [Medicines]
 *     security: []
 *     responses:
 *       200:
 *         description: List of emergency medicines
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 2
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Medicine'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/emergency', async (req, res) => {
    try {
        const medicines = await Medicine.find({ isEmergency: true, stockQuantity: { $gt: 0 } })
            .populate('pharmacistId', 'pharmacyName name')
            .sort({ createdAt: -1 });
        res.json({ success: true, count: medicines.length, data: medicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch emergency medicines', error: error.message });
    }
});

// ─── PHARMACIST-ONLY ROUTES (require auth) ────────────────────────────────────
router.use(protect);
router.use(authorize('pharmacist'));

/**
 * @swagger
 * /api/medicines:
 *   get:
 *     summary: Get all medicines for the logged-in pharmacist
 *     tags: [Medicines]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of the pharmacist's medicines
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 5
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Medicine'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/', async (req, res) => {
    try {
        const medicines = await Medicine.find({ pharmacistId: req.user.id }).sort({ createdAt: -1 });
        res.json({ success: true, count: medicines.length, data: medicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch medicines', error: error.message });
    }
});

/**
 * @swagger
 * /api/medicines:
 *   post:
 *     summary: Add a new medicine (with optional image upload)
 *     tags: [Medicines]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [name, price, stockQuantity, category, expiryDate]
 *             properties:
 *               name:
 *                 type: string
 *                 example: Panadol Extra
 *               price:
 *                 type: number
 *                 example: 120.5
 *               stockQuantity:
 *                 type: integer
 *                 example: 50
 *               prescriptionRequired:
 *                 type: boolean
 *                 example: false
 *               isEmergency:
 *                 type: boolean
 *                 example: false
 *               category:
 *                 type: string
 *                 example: Pain Relief
 *               expiryDate:
 *                 type: string
 *                 format: date
 *                 example: "2026-12-31"
 *               description:
 *                 type: string
 *                 example: Fast-acting pain reliever with caffeine
 *               image:
 *                 type: string
 *                 format: binary
 *                 description: Optional medicine image (JPG, PNG, WebP)
 *     responses:
 *       201:
 *         description: Medicine added successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Medicine added successfully
 *                 data:
 *                   $ref: '#/components/schemas/Medicine'
 *       400:
 *         description: Validation error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               success: false
 *               message: Failed to add medicine
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.post('/', uploadMedicineImage.single('image'), async (req, res) => {
    try {
        const medicineData = {
            name: req.body.name,
            price: Number(req.body.price),
            stockQuantity: Number(req.body.stockQuantity),
            prescriptionRequired: parseBoolean(req.body.prescriptionRequired),
            isEmergency: parseBoolean(req.body.isEmergency),
            category: req.body.category,
            expiryDate: req.body.expiryDate,
            description: req.body.description || '',
            image: toImageUrl(req.file),
            pharmacistId: req.user.id,
        };
        const medicine = await Medicine.create(medicineData);
        res.status(201).json({ success: true, data: medicine, message: 'Medicine added successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to add medicine', error: error.message });
    }
});

/**
 * @swagger
 * /api/medicines/{id}:
 *   put:
 *     summary: Update an existing medicine
 *     tags: [Medicines]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Medicine MongoDB ObjectId
 *         example: 64f1a2b3c4d5e6f7a8b9c0d2
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 example: Panadol Extra Updated
 *               price:
 *                 type: number
 *                 example: 130
 *               stockQuantity:
 *                 type: integer
 *                 example: 40
 *               prescriptionRequired:
 *                 type: boolean
 *                 example: false
 *               isEmergency:
 *                 type: boolean
 *                 example: false
 *               category:
 *                 type: string
 *                 example: Pain Relief
 *               expiryDate:
 *                 type: string
 *                 format: date
 *                 example: "2027-06-30"
 *               description:
 *                 type: string
 *                 example: Updated description
 *               image:
 *                 type: string
 *                 format: binary
 *                 description: New image (optional — omit to keep existing)
 *     responses:
 *       200:
 *         description: Medicine updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Medicine updated successfully
 *                 data:
 *                   $ref: '#/components/schemas/Medicine'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.put('/:id', uploadMedicineImage.single('image'), async (req, res) => {
    try {
        let medicine = await Medicine.findById(req.params.id);
        if (!medicine) return res.status(404).json({ success: false, message: 'Medicine not found' });
        if (medicine.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized to update this medicine' });

        const updatePayload = {
            name: req.body.name ?? medicine.name,
            price: req.body.price !== undefined ? Number(req.body.price) : medicine.price,
            stockQuantity: req.body.stockQuantity !== undefined ? Number(req.body.stockQuantity) : medicine.stockQuantity,
            prescriptionRequired: req.body.prescriptionRequired !== undefined ? parseBoolean(req.body.prescriptionRequired) : medicine.prescriptionRequired,
            isEmergency: req.body.isEmergency !== undefined ? parseBoolean(req.body.isEmergency) : medicine.isEmergency,
            category: req.body.category ?? medicine.category,
            expiryDate: req.body.expiryDate ?? medicine.expiryDate,
            description: req.body.description ?? medicine.description,
            image: req.file ? toImageUrl(req.file) : medicine.image,
        };

        medicine = await Medicine.findByIdAndUpdate(req.params.id, updatePayload, { new: true, runValidators: true });
        res.json({ success: true, data: medicine, message: 'Medicine updated successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update medicine', error: error.message });
    }
});

/**
 * @swagger
 * /api/medicines/{id}:
 *   delete:
 *     summary: Delete a medicine
 *     tags: [Medicines]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Medicine MongoDB ObjectId
 *         example: 64f1a2b3c4d5e6f7a8b9c0d2
 *     responses:
 *       200:
 *         description: Medicine deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessResponse'
 *             example:
 *               success: true
 *               message: Medicine deleted successfully
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.delete('/:id', async (req, res) => {
    try {
        const medicine = await Medicine.findById(req.params.id);
        if (!medicine) return res.status(404).json({ success: false, message: 'Medicine not found' });
        if (medicine.pharmacistId.toString() !== req.user.id)
            return res.status(403).json({ success: false, message: 'Not authorized to delete this medicine' });

        await medicine.deleteOne();
        res.json({ success: true, message: 'Medicine deleted successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to delete medicine', error: error.message });
    }
});

export default router;

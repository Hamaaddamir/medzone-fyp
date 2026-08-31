import express from 'express';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { uploadMedicineImage } from '../middleware/upload.js';
import { customerExpiryCutoff } from '../utils/expiryChecker.js';
import { asString } from '../utils/sanitize.js';

const router = express.Router();

const parseBoolean = (value, fallback = false) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.toLowerCase() === 'true';
    return fallback;
};

const toImageUrl = (file) => (file ? `/uploads/medicines/${file.filename}` : '');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Haversine distance between two coordinates (returns km)
const haversineKm = (lat1, lon1, lat2, lon2) => {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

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
        const { q, sort, inStock, category } = req.query;
        let query = {
            isEmergency: { $ne: true },
            expiryDate: { $gte: customerExpiryCutoff() },
        };

        // Text search
        if (typeof q === 'string' && q.trim()) {
            const searchTerm = escapeRegex(q.trim().slice(0, 100));
            query.$or = [
                { name: { $regex: searchTerm, $options: 'i' } },
                { category: { $regex: searchTerm, $options: 'i' } },
                { description: { $regex: searchTerm, $options: 'i' } },
            ];
        }

        // Category filter. Coerced to a string because Express parses
        // `?category[$ne]=Vitamins` into an object, which went straight into the
        // query as an operator and inverted the filter.
        const categoryName = asString(category);
        if (categoryName) {
            query.category = categoryName;
        }

        // Stock filter
        if (inStock === 'true') {
            query.stockQuantity = { $gt: 0 };
        }

        // Build sort
        let sortOption = {};
        if (sort === 'price') sortOption = { price: 1 };           // Cheapest first
        else if (sort === 'priceDesc') sortOption = { price: -1 };  // Expensive first
        else if (sort === 'stock') sortOption = { stockQuantity: -1 }; // Most stock first
        else sortOption = { createdAt: -1 };                     // Newest first

        const medicines = await Medicine.find(query)
            .populate({ path: 'pharmacistId', select: 'pharmacyName name licenseNumber', match: { role: 'pharmacist', isApproved: true } })
            .sort(sortOption);

        // Add availability flag
        const enriched = medicines.filter((med) => med.pharmacistId).map(med => ({
            ...med.toObject(),
            inStock: med.stockQuantity > 0,
            stockStatus: med.stockQuantity > 10 ? 'In Stock' : 
                        med.stockQuantity > 0 ? 'Low Stock' : 'Out of Stock'
        }));

        res.json({ 
            success: true, 
            count: enriched.length, 
            data: enriched 
        });

    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to search medicines', error: error.message });
    }
});

/**
 * GET /api/medicines/compare/:name
 * Compare prices across pharmacies for a specific medicine
 */
router.get('/compare/:name', async (req, res) => {
    try {
        const medicineName = escapeRegex(req.params.name.trim().slice(0, 100));
        
        const medicines = await Medicine.find({
            name: { $regex: medicineName, $options: 'i' },
            stockQuantity: { $gt: 0 },
            expiryDate: { $gte: customerExpiryCutoff() },
        })
        .populate({ path: 'pharmacistId', select: 'pharmacyName name licenseNumber address', match: { role: 'pharmacist', isApproved: true } })
        .sort({ price: 1 }); // Cheapest first

        if (medicines.length === 0) {
            return res.json({ 
                success: true, 
                message: `No pharmacies currently have ${medicineName} in stock.`,
                data: [],
                cheapest: null,
                totalPharmacies: 0
            });
        }

        // Group by pharmacy
        const pharmacyMap = {};
        medicines.forEach(med => {
            const pharmaId = med.pharmacistId?._id?.toString();
            if (!pharmaId) return;
            
            if (!pharmacyMap[pharmaId]) {
                pharmacyMap[pharmaId] = {
                    pharmacy: med.pharmacistId,
                    medicines: []
                };
            }
            pharmacyMap[pharmaId].medicines.push({
                name: med.name,
                price: med.price,
                stockQuantity: med.stockQuantity,
                stockStatus: med.stockQuantity > 10 ? 'In Stock' : 'Low Stock',
                prescriptionRequired: med.prescriptionRequired || false
            });
        });

        const results = Object.values(pharmacyMap);

        res.json({
            success: true,
            medicineName,
            cheapest: results[0]?.medicines[0] || null,
            cheapestPharmacy: results[0]?.pharmacy || null,
            totalPharmacies: results.length,
            data: results
        });

    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to compare prices', error: error.message });
    }
});

/**
 * GET /api/medicines/best-deals
 * Smart "Best Deals" ranking — computes distance, fuel cost, and effective cost
 * for a medicine across all approved pharmacies, sorted by cheapest total.
 */
router.get('/best-deals', async (req, res) => {
    try {
        const { q, lat, lon } = req.query;

        // Validate required params
        if (!q || lat === undefined || lon === undefined) {
            return res.status(400).json({ success: false, message: 'q, lat, and lon query params are required' });
        }

        const userLat = parseFloat(lat);
        const userLon = parseFloat(lon);
        if (Number.isNaN(userLat) || Number.isNaN(userLon)) {
            return res.status(400).json({ success: false, message: 'lat and lon must be valid numbers' });
        }

        const searchTerm = escapeRegex(q.trim().slice(0, 100));

        console.log('>>> /best-deals called with:', { q, lat, lon });

        // STEP 1: Find all approved pharmacist IDs
        const pharmacists = await User.find({ role: 'pharmacist', isApproved: true }).select('_id');
        const validIds = pharmacists.map(p => p._id.toString());
        console.log('>>> Approved pharmacist IDs found:', validIds.length);

        // STEP 2: Find medicines WITHOUT populate, filtered by approved pharmacist IDs
        const medicines = await Medicine.find({
            name: { $regex: searchTerm, $options: 'i' },
            pharmacistId: { $in: validIds },
            expiryDate: { $gte: customerExpiryCutoff() },
        });
        console.log('>>> Medicines found (no populate):', medicines.length);

        // STEP 3: For each medicine, manually fetch the pharmacy
        const deals = [];
        for (const med of medicines) {
            const pharmacy = await User.findById(med.pharmacistId).select(
                'pharmacyName name address latitude longitude openingTime closingTime'
            );
            if (!pharmacy) continue;

            const distanceKm = haversineKm(
                userLat,
                userLon,
                pharmacy.latitude,
                pharmacy.longitude
            );
            const fuelCost = Math.round(distanceKm * 10); // Rs 10/km bike rate
            const effectiveCost = med.price + fuelCost;
            const timeMinutes = Math.round(distanceKm * 3); // ~20km/h city speed

            deals.push({
                pharmacyId: pharmacy._id,
                pharmacyName: pharmacy.pharmacyName,
                address: pharmacy.address,
                price: med.price,
                distanceKm: Math.round(distanceKm * 10) / 10,
                fuelCost,
                effectiveCost,
                timeMinutes,
                inStock: med.stockQuantity > 0,
                prescriptionRequired: !!med.prescriptionRequired,
                openingTime: pharmacy.openingTime,
                closingTime: pharmacy.closingTime,
                latitude: pharmacy.latitude,
                longitude: pharmacy.longitude,
            });
        }

        // Sort by effective cost ascending (cheapest total first), take top 4
        deals.sort((a, b) => a.effectiveCost - b.effectiveCost);
        const topDeals = deals.slice(0, 4);

        console.log('>>> Final scored results:', deals.map(s => ({ name: s.pharmacyName, price: s.price, stockField: s.inStock })));

        res.json({
            success: true,
            medicine: q.trim(),
            fuelRate: 10,
            results: topDeals,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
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
        const medicines = await Medicine.find({
            isEmergency: true,
            stockQuantity: { $gt: 0 },
            expiryDate: { $gte: customerExpiryCutoff() },
        })
            .populate({ path: 'pharmacistId', select: 'pharmacyName name', match: { role: 'pharmacist', isApproved: true } })
            .sort({ createdAt: -1 });
        const availableMedicines = medicines.filter((medicine) => medicine.pharmacistId);
        res.json({ success: true, count: availableMedicines.length, data: availableMedicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch emergency medicines', error: error.message });
    }
});

// ─── PHARMACIST-ONLY ROUTES (require auth) ────────────────────────────────────
router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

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
router.post('/', requireSubscription, uploadMedicineImage.single('image'), async (req, res) => {
    try {
        const medicineData = {
            name: req.body.name,
            price: Number(req.body.price),
            stockQuantity: Number(req.body.stockQuantity),
            prescriptionRequired: parseBoolean(req.body.prescriptionRequired),
            isEmergency: parseBoolean(req.body.isEmergency),
            category: req.body.category,
            expiryDate: req.body.expiryDate,
            batchNumber: req.body.batchNumber,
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
 * /api/medicines/expiry-alerts:
 *   get:
 *     summary: Medicines nearing expiry for this pharmacist's own branch
 *     tags: [Medicines]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: days
 *         schema: { type: integer, enum: [30, 60, 90] }
 *     responses:
 *       200:
 *         description: Expiring medicines for the manager's branch
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/expiry-alerts', protect, authorize('pharmacist'), async (req, res) => {
    try {
        const allowed = [30, 60, 90];
        const days = allowed.includes(Number(req.query.days)) ? Number(req.query.days) : 90;
        const now = new Date();
        const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
        const DAY = 24 * 60 * 60 * 1000;

        const medicines = await Medicine.find({
            pharmacistId: req.user.id,
            expiryDate: { $exists: true, $gte: now, $lte: end },
        })
            .sort({ expiryDate: 1 })
            .select('_id name batchNumber stockQuantity expiryDate');

        const data = medicines.map((med) => ({
            _id: med._id,
            name: med.name,
            batchNumber: med.batchNumber || null,
            stockQuantity: med.stockQuantity,
            expiryDate: med.expiryDate,
            daysLeft: Math.ceil(((new Date(med.expiryDate)).getTime() - now.getTime()) / DAY),
        }));

        res.json({ success: true, count: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch expiry alerts', error: error.message });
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
router.put('/:id', requireSubscription, uploadMedicineImage.single('image'), async (req, res) => {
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
            batchNumber: req.body.batchNumber ?? medicine.batchNumber,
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
router.delete('/:id', requireSubscription, async (req, res) => {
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

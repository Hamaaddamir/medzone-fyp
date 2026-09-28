import express from 'express';
import mongoose from 'mongoose';
import Medicine from '../models/Medicine.js';
import MedicineBatch from '../models/MedicineBatch.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import MasterMedicine from '../models/MasterMedicine.js';
import { deriveBaseUnit, buildPackLevelsFromLegacy, parsePackLevels, toBaseUnits } from '../utils/baseUnits.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { uploadMedicineImage } from '../middleware/upload.js';
import { customerExpiryCutoff } from '../utils/expiryChecker.js';
import { asString } from '../utils/sanitize.js';
import { mapToMedicineCategory, MEDICINE_CATEGORIES } from '../utils/categoryMap.js';
import { effectiveStripPrice } from '../utils/medicinePricing.js';

const router = express.Router();

const parseBoolean = (value, fallback = false) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.toLowerCase() === 'true';
    return fallback;
};

// Unlike parseBoolean above (which silently falls back on anything
// unrecognised), the §5 review-confirmation fields must be an explicit
// yes/no. A missing or malformed value here has to fail the request, not
// quietly default to false and skip a safety confirmation the pharmacist
// never actually made.
const parseStrictBoolean = (value) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return null;
};

const toImageUrl = (file) => (file ? `/uploads/medicines/${file.filename}` : '');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Batch A — Loose + Strip. Derives the two real stock fields and keeps the
 * legacy `stockQuantity` in perfect sync with them (stockInStrips *
 * unitsPerStrip + stockLoose) — the exact same invariant
 * routes/cashier.js /sale maintains on every POS deduction, so the
 * storefront/CEO dashboards/low-stock alerts that still read stockQuantity
 * directly keep working with zero code touched there.
 *
 * `existing` is the current medicine document on an update (omitted on
 * create), so a PUT that only touches, say, `price` doesn't reset the strip/
 * loose counts to 0 — and a legacy caller that still only sends the old
 * `stockQuantity` field is treated as whole strips, the same backward-compat
 * rule scripts/migrateLooseStripStock.js applies to pre-existing documents.
 */
const resolveStockFields = (body, existing = {}) => {
    const unitsPerStrip = body.unitsPerStrip !== undefined
        ? Math.max(1, parseInt(body.unitsPerStrip, 10) || 1)
        : (existing.unitsPerStrip ?? 1);

    let stockInStrips;
    let stockLoose;
    if (body.stockInStrips !== undefined || body.stockLoose !== undefined) {
        stockInStrips = Math.max(0, parseInt(body.stockInStrips, 10) || 0);
        stockLoose = Math.max(0, parseInt(body.stockLoose, 10) || 0);
    } else if (body.stockQuantity !== undefined) {
        stockInStrips = Math.max(0, parseInt(body.stockQuantity, 10) || 0);
        stockLoose = 0;
    } else {
        stockInStrips = existing.stockInStrips ?? 0;
        stockLoose = existing.stockLoose ?? 0;
    }

    return {
        unitsPerStrip,
        stockInStrips,
        stockLoose,
        stockQuantity: stockInStrips * unitsPerStrip + stockLoose,
    };
};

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
            // Batch G2 — a bulk-imported medicine whose catalogue match was
            // only fuzzy/normalized-approved, or one created with no match at
            // all, is not customer-facing until a pharmacist opens it and
            // confirms it (see the note on PUT /medicines/:id below). Every
            // medicine added by hand or via Add-from-Catalogue already has
            // needsReview: false by schema default, so this excludes nothing
            // that was visible before this batch.
            needsReview: { $ne: true },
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
        res.status(500).json({ success: false, message: 'Failed to search medicines' });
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
            // Batch G2 — a bulk-imported medicine whose catalogue match was
            // only fuzzy/normalized-approved, or one created with no match at
            // all, is not customer-facing until a pharmacist opens it and
            // confirms it (see the note on PUT /medicines/:id below). Every
            // medicine added by hand or via Add-from-Catalogue already has
            // needsReview: false by schema default, so this excludes nothing
            // that was visible before this batch.
            needsReview: { $ne: true },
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
        res.status(500).json({ success: false, message: 'Failed to compare prices' });
    }
});

/**
 * GET /api/medicines/best-deals
 * Smart "Best Deals" ranking — computes distance, fuel cost, and effective cost
 * for a medicine across all approved pharmacies, sorted by cheapest total.
 */
router.get('/best-deals', async (req, res) => {
    try {
        const q = asString(req.query.q);
        const { lat, lon } = req.query;

        if (!q || !q.trim()) {
            return res.status(400).json({ success: false, message: 'q query param is required' });
        }

        // lat/lon are sent together or not at all. Without them the ranking
        // falls back to price alone rather than refusing: the PharmaBot asks
        // for location, and a customer who declines should still see where the
        // medicine is sold — just without distances. Sending only one of the
        // two is still an error.
        const hasLocation = lat !== undefined || lon !== undefined;
        const userLat = parseFloat(lat);
        const userLon = parseFloat(lon);
        if (hasLocation && (Number.isNaN(userLat) || Number.isNaN(userLon))) {
            return res.status(400).json({ success: false, message: 'lat and lon must be valid numbers' });
        }

        // Optional, all additive — the defaults reproduce the previous
        // behaviour exactly for existing callers.
        //   exact=true        match the medicine name exactly (case-insensitive),
        //                     so "Panadol" does not also rank "Panadol Extra"
        //   inStockOnly=true  leave out stock that has run out
        //   limit             how many to return (1-10, default 4)
        const exact = req.query.exact === 'true';
        const inStockOnly = req.query.inStockOnly === 'true';
        const limit = Math.min(10, Math.max(1, parseInt(req.query.limit, 10) || 4));

        const escaped = escapeRegex(q.trim().slice(0, 100));
        const searchTerm = exact ? `^${escaped}$` : escaped;


        // STEP 1: Find all approved pharmacist IDs
        const pharmacists = await User.find({ role: 'pharmacist', isApproved: true }).select('_id');
        const validIds = pharmacists.map(p => p._id.toString());

        // STEP 2: Find medicines WITHOUT populate, filtered by approved pharmacist IDs
        const medicines = await Medicine.find({
            name: { $regex: searchTerm, $options: 'i' },
            pharmacistId: { $in: validIds },
            expiryDate: { $gte: customerExpiryCutoff() },
            // Batch G2 — a bulk-imported medicine whose catalogue match was
            // only fuzzy/normalized-approved, or one created with no match at
            // all, is not customer-facing until a pharmacist opens it and
            // confirms it (see the note on PUT /medicines/:id below). Every
            // medicine added by hand or via Add-from-Catalogue already has
            // needsReview: false by schema default, so this excludes nothing
            // that was visible before this batch.
            needsReview: { $ne: true },
            // Batch F3 — checked directly against stockInBase, the
            // authoritative figure since Batch F2, rather than its legacy
            // stockQuantity mirror. This is the PharmaBot's "nearest 3
            // pharmacies" step (product_flow.py's _best_deals).
            ...(inStockOnly ? { stockInBase: { $gt: 0 } } : {}),
        });

        // STEP 3: Resolve every pharmacy in ONE query and index it by id.
        // This was a User.findById per medicine — a search matching 40 rows made
        // 40 round trips on a public, unauthenticated endpoint.
        const pharmacies = await User.find({ _id: { $in: medicines.map((m) => m.pharmacistId) } })
            .select('pharmacyName name address latitude longitude openingTime closingTime');
        const pharmacyById = new Map(pharmacies.map((p) => [String(p._id), p]));

        const deals = [];
        for (const med of medicines) {
            const pharmacy = pharmacyById.get(String(med.pharmacistId));
            if (!pharmacy) continue;

            // A pharmacy with no coordinates on file used to produce NaN here,
            // which then poisoned the sort below (NaN comparisons are
            // unordered, so the "cheapest first" ranking silently became
            // arbitrary). It now reports an unknown distance instead, and is
            // ranked after every pharmacy whose distance is known.
            const pharmacyHasCoords = Number.isFinite(pharmacy.latitude) && Number.isFinite(pharmacy.longitude);
            const distanceKm = hasLocation && pharmacyHasCoords
                ? haversineKm(userLat, userLon, pharmacy.latitude, pharmacy.longitude)
                : null;

            // What a strip actually costs at checkout. `price` alone is wrong on
            // records whose legacy price is per unit (e.g. 10.30 against a
            // 103.00 strip) — the card would advertise a tenth of the real cost.
            const price = effectiveStripPrice(med);
            const fuelCost = distanceKm === null ? null : Math.round(distanceKm * 10); // Rs 10/km bike rate
            const effectiveCost = fuelCost === null ? price : price + fuelCost;
            const timeMinutes = distanceKm === null ? null : Math.round(distanceKm * 3); // ~20km/h city speed

            deals.push({
                pharmacyId: pharmacy._id,
                pharmacyName: pharmacy.pharmacyName,
                // The exact listing, so a caller can link straight to it.
                medicineId: med._id,
                medicineName: med.name,
                address: pharmacy.address,
                price,
                distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
                fuelCost,
                effectiveCost,
                timeMinutes,
                inStock: med.stockInBase > 0,
                prescriptionRequired: !!med.prescriptionRequired,
                openingTime: pharmacy.openingTime,
                closingTime: pharmacy.closingTime,
                latitude: pharmacy.latitude,
                longitude: pharmacy.longitude,
            });
        }

        // Cheapest total first among pharmacies whose distance is known, then
        // the rest by price. Previously the unknown-distance ones carried NaN
        // and landed wherever the sort happened to leave them.
        deals.sort((a, b) => {
            const aKnown = a.distanceKm !== null;
            const bKnown = b.distanceKm !== null;
            if (aKnown !== bKnown) return aKnown ? -1 : 1;
            return a.effectiveCost - b.effectiveCost;
        });
        const topDeals = deals.slice(0, limit);


        res.json({
            success: true,
            medicine: q.trim(),
            fuelRate: 10,
            hasLocation,
            results: topDeals,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * @swagger
 * /api/medicines/availability:
 *   get:
 *     summary: How many pharmacies have each named medicine in stock (public)
 *     description: >
 *       Exact, case-insensitive name match, same visibility rules as the
 *       storefront. Lets the PharmaBot put brands a customer can actually buy
 *       at the top of its list, instead of offering dead ends.
 *     tags: [Medicines]
 *     security: []
 *     parameters:
 *       - { in: query, name: names, required: true, schema: { type: string }, description: Comma-separated, up to 50 }
 *     responses:
 *       200: { description: "Map of name to number of pharmacies stocking it" }
 */
// Registered here, with the other public routes, BEFORE the public GET /:id
// below — that route passes any non-ObjectId path on with next(), and past it
// sits router.use(protect), which would put this behind a login.
router.get('/availability', async (req, res) => {
    try {
        const raw = asString(req.query.names) || '';
        const names = [...new Set(
            raw.split(',').map((n) => n.trim()).filter((n) => n && n.length <= 80)
        )].slice(0, 50);
        if (names.length === 0) return res.json({ success: true, data: {} });

        const pharmacists = await User.find({ role: 'pharmacist', isApproved: true }).select('_id');
        const rows = await Medicine.find({
            name: { $in: names.map((n) => new RegExp(`^${escapeRegex(n)}$`, 'i')) },
            pharmacistId: { $in: pharmacists.map((p) => p._id) },
            // Batch F3 — stockInBase directly, the authoritative figure since
            // Batch F2. This is the PharmaBot's brand-ranking step
            // (product_flow.py's _availability / _brand_list): in-stock
            // brands must keep ranking ahead of out-of-stock ones.
            stockInBase: { $gt: 0 },
            expiryDate: { $gte: customerExpiryCutoff() },
            // Batch G2 — a bulk-imported medicine whose catalogue match was
            // only fuzzy/normalized-approved, or one created with no match at
            // all, is not customer-facing until a pharmacist opens it and
            // confirms it (see the note on PUT /medicines/:id below). Every
            // medicine added by hand or via Add-from-Catalogue already has
            // needsReview: false by schema default, so this excludes nothing
            // that was visible before this batch.
            needsReview: { $ne: true },
        }).select('name pharmacistId').lean();

        // Distinct pharmacies per name, reported under the name as it was asked.
        const byName = new Map(names.map((n) => [n.toLowerCase(), new Set()]));
        for (const row of rows) {
            byName.get(String(row.name).toLowerCase())?.add(String(row.pharmacistId));
        }
        const data = Object.fromEntries(names.map((n) => [n, byName.get(n.toLowerCase())?.size || 0]));
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to check availability' });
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
            // Batch G2 — a bulk-imported medicine whose catalogue match was
            // only fuzzy/normalized-approved, or one created with no match at
            // all, is not customer-facing until a pharmacist opens it and
            // confirms it (see the note on PUT /medicines/:id below). Every
            // medicine added by hand or via Add-from-Catalogue already has
            // needsReview: false by schema default, so this excludes nothing
            // that was visible before this batch.
            needsReview: { $ne: true },
        })
            .populate({ path: 'pharmacistId', select: 'pharmacyName name', match: { role: 'pharmacist', isApproved: true } })
            .sort({ createdAt: -1 });
        const availableMedicines = medicines.filter((medicine) => medicine.pharmacistId);
        res.json({ success: true, count: availableMedicines.length, data: availableMedicines });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch emergency medicines' });
    }
});

/**
 * @swagger
 * /api/medicines/{id}:
 *   get:
 *     summary: One medicine, for the customer detail page (public)
 *     description: >
 *       Same visibility rules as search — approved pharmacy only, and nothing
 *       inside the 7-day customer expiry cutoff.
 *     tags: [Medicines]
 *     security: []
 *     responses:
 *       200: { description: The medicine }
 *       404: { description: Not found, or not visible to customers }
 */
// Registered here, BEFORE router.use(protect), because customers open it. Any
// path that is not an ObjectId falls through with next() instead of 404ing —
// otherwise this would swallow the pharmacist-only GET /expiry-alerts below,
// which Express would otherwise read as an id.
//
// medicineService.getMedicineById has called this path for a long time with
// no route behind it; Checkout's stock re-check depended on it and has been
// silently doing nothing. It works now.
router.get('/:id', async (req, res, next) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return next();
    try {
        const medicine = await Medicine.findOne({
            _id: req.params.id,
            expiryDate: { $gte: customerExpiryCutoff() },
            // Batch G2 — a bulk-imported medicine whose catalogue match was
            // only fuzzy/normalized-approved, or one created with no match at
            // all, is not customer-facing until a pharmacist opens it and
            // confirms it (see the note on PUT /medicines/:id below). Every
            // medicine added by hand or via Add-from-Catalogue already has
            // needsReview: false by schema default, so this excludes nothing
            // that was visible before this batch.
            needsReview: { $ne: true },
        })
            .populate({
                path: 'pharmacistId',
                select: 'pharmacyName name licenseNumber',
                match: { role: 'pharmacist', isApproved: true },
            })
            .lean();

        if (!medicine || !medicine.pharmacistId) {
            return res.status(404).json({ success: false, message: 'Medicine not found' });
        }
        // Purchase cost is the pharmacy's own business, not the customer's.
        delete medicine.purchaseCost;

        res.json({
            success: true,
            data: {
                ...medicine,
                inStock: medicine.stockQuantity > 0,
                stockStatus: medicine.stockQuantity > 10 ? 'In Stock'
                    : medicine.stockQuantity > 0 ? 'Low Stock' : 'Out of Stock',
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch medicine' });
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
        res.status(500).json({ success: false, message: 'Failed to fetch medicines' });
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
        const price = Number(req.body.price);
        const { unitsPerStrip, stockInStrips, stockLoose, stockQuantity } = resolveStockFields(req.body);

        const medicineData = {
            name: req.body.name,
            price,
            stockQuantity,
            prescriptionRequired: parseBoolean(req.body.prescriptionRequired),
            isEmergency: parseBoolean(req.body.isEmergency),
            // The manual Add form gained a Controlled Drug toggle alongside
            // Rx (Add-Medicine-simplification pass) — the from-master route
            // already read this; the manual one never did, so the toggle
            // would have silently done nothing without this.
            isControlledDrug: parseBoolean(req.body.isControlledDrug),
            category: req.body.category,
            expiryDate: req.body.expiryDate,
            batchNumber: req.body.batchNumber,
            description: req.body.description || '',
            image: toImageUrl(req.file),
            pharmacistId: req.user.id,

            // The salt this medicine contains — what utils/saltLookup.js keys
            // on. A manually added medicine had no way to carry one before.
            genericName: asString(req.body.genericName)?.trim().slice(0, 200) || '',
            // Only ever true when the pharmacist confirmed a description the
            // form auto-filled from the salt dictionary.
            infoVerified: parseBoolean(req.body.infoVerified, false),

            // Batch A — Loose + Strip. stripPrice defaults to the legacy price
            // so a manager who hasn't touched these new fields yet still gets
            // a sellable strip price (mirrors the migration script's own rule).
            unitsPerStrip,
            stockInStrips,
            stockLoose,
            stripPrice: req.body.stripPrice !== undefined ? Number(req.body.stripPrice) : price,
            loosePrice: req.body.loosePrice !== undefined ? Number(req.body.loosePrice) : null,
            sellableLoose: parseBoolean(req.body.sellableLoose),

            // Where it physically sits on the shelf. The field has existed on
            // the model since the catalogue batch but nothing ever wrote it,
            // so it was always ''. The POS shows it under the medicine name.
            rackLocation: asString(req.body.rackLocation)?.trim() || '',
        };

        // Batch F1 — the base-unit model. The form sends baseUnit and
        // packLevels; anything that does not (an older client, a script) still
        // saves, because both are derived from the legacy fields rather than
        // rejected. `baseUnit` is required on new documents, so without this
        // fallback every such caller would start failing validation.
        medicineData.baseUnit = deriveBaseUnit({
            baseUnit: req.body.baseUnit,
            dosageForm: req.body.dosageForm,
            packSize: req.body.packSize,
        });
        medicineData.packLevels = parsePackLevels(req.body.packLevels)
            || buildPackLevelsFromLegacy({
                baseUnit: medicineData.baseUnit,
                unitsPerStrip: medicineData.unitsPerStrip,
                price: medicineData.price,
                stripPrice: medicineData.stripPrice,
                loosePrice: medicineData.loosePrice,
            });
        medicineData.stockInBase = req.body.stockInBase !== undefined
            ? toBaseUnits(req.body.stockInBase, 1)
            : (medicineData.stockInStrips * medicineData.unitsPerStrip) + medicineData.stockLoose;
        if (req.body.reorderThresholdBase !== undefined) {
            medicineData.reorderThresholdBase = toBaseUnits(req.body.reorderThresholdBase, 1);
        }

        const medicine = await Medicine.create(medicineData);
        res.status(201).json({ success: true, data: medicine, message: 'Medicine added successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to add medicine' });
    }
});

/**
 * @swagger
 * /api/medicines/from-master:
 *   post:
 *     summary: Copy a shared master catalogue record into the pharmacist's own inventory
 *     description: >
 *       Server re-reads the MasterMedicine record by masterId — name, pack
 *       structure and safety flags always come from there, never from the
 *       request body. When the source row is `needsReview`, genericName,
 *       category and prescriptionRequired must be explicitly confirmed or
 *       the request is rejected with 400 (code REVIEW_REQUIRED). Returns 409
 *       if this pharmacist already has a Medicine copied from this masterId.
 *     tags: [Medicines]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [masterId, stockQuantity, expiryDate, price]
 *             properties:
 *               masterId: { type: string }
 *               stockQuantity: { type: integer, description: Loose units on the shelf }
 *               unitsPerStrip: { type: integer, description: Required only when the catalogue packaging is unconfirmed }
 *               price: { type: number, description: Selling price per unit — the pharmacist's own choice, never trusted from the master record }
 *               stripPrice: { type: number }
 *               loosePrice: { type: number }
 *               purchaseCost: { type: number }
 *               batchNumber: { type: string }
 *               expiryDate: { type: string, format: date }
 *               description: { type: string }
 *               isEmergency: { type: boolean }
 *               isControlledDrug: { type: boolean, description: Overrides the catalogue flag — the dataset under-represents narcotics }
 *               genericName: { type: string, description: Required when the catalogue row is needsReview }
 *               category: { type: string, description: Required when the catalogue row is needsReview; must be one of the 9 storefront categories }
 *               prescriptionRequired: { type: boolean, description: Required when the catalogue row is needsReview }
 *     responses:
 *       201:
 *         description: Medicine created from the catalogue record
 *       400:
 *         description: Validation error, or a required confirmation field is missing on a needsReview record
 *       404:
 *         description: Master medicine not found
 *       409:
 *         description: This catalogue record is already in the pharmacist's inventory
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
// `uploadMedicineImage` is added so the catalogue form can carry a photo, the
// same as the manual Add Medicine form. multer passes a non-multipart request
// straight through to express.json(), so existing JSON callers of this
// endpoint keep working unchanged.
router.post('/from-master', requireSubscription, uploadMedicineImage.single('image'), async (req, res) => {
    try {
        const masterId = req.body.masterId;
        if (!masterId || typeof masterId !== 'string') {
            return res.status(400).json({ success: false, message: 'masterId is required' });
        }

        // Re-read the catalogue record — name, pack structure and safety flags
        // all come from here, never from whatever the client claims about them.
        let master;
        try {
            // Archived records stay readable for stock that already points at
            // them, but cannot be copied into inventory as something new.
            master = await MasterMedicine.findOne({ _id: masterId, isArchived: { $ne: true } });
        } catch (err) {
            if (err.name === 'CastError') {
                return res.status(404).json({ success: false, message: 'Master medicine not found' });
            }
            throw err;
        }
        if (!master) {
            return res.status(404).json({ success: false, message: 'Master medicine not found' });
        }

        // One catalogue row per pharmacy — a clear conflict, not a silent copy.
        const existing = await Medicine.findOne({ pharmacistId: req.user.id, masterId: master._id });
        if (existing) {
            return res.status(409).json({
                success: false,
                message: 'This medicine is already in your inventory.',
                code: 'ALREADY_IN_INVENTORY',
                data: { medicineId: existing._id },
            });
        }

        // ── §5: a needsReview row requires the pharmacist to confirm/edit
        // generic name, category and prescription-required before it can save.
        let genericName = master.genericName || '';
        let category;
        let prescriptionRequired = master.prescriptionRequired;

        if (master.needsReview) {
            const genericOverride = typeof req.body.genericName === 'string' ? req.body.genericName.trim() : '';
            if (!genericOverride) {
                return res.status(400).json({
                    success: false,
                    message: "We couldn't verify what this medicine contains. Please confirm its generic name before adding it.",
                    code: 'REVIEW_REQUIRED',
                    field: 'genericName',
                });
            }
            genericName = genericOverride;

            const categoryOverride = asString(req.body.category);
            if (!categoryOverride || !MEDICINE_CATEGORIES.includes(categoryOverride)) {
                return res.status(400).json({
                    success: false,
                    message: 'Please confirm a category before adding this medicine.',
                    code: 'REVIEW_REQUIRED',
                    field: 'category',
                });
            }
            category = categoryOverride;

            const rxOverride = parseStrictBoolean(req.body.prescriptionRequired);
            if (rxOverride === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Please confirm whether this medicine requires a prescription.',
                    code: 'REVIEW_REQUIRED',
                    field: 'prescriptionRequired',
                });
            }
            prescriptionRequired = rxOverride;
        } else {
            category = mapToMedicineCategory(master.category);

            // The catalogue flag is a PREFILL, not a verdict. A pharmacist
            // holding the physical pack can see what the dataset got wrong, and
            // on a `needsReview` row above they are already required to say.
            // Only an explicit true/false is honoured — anything unparseable
            // leaves the catalogue's own value standing rather than silently
            // flipping a prescription-only medicine to over-the-counter.
            const rxOverride = parseStrictBoolean(req.body.prescriptionRequired);
            if (rxOverride !== null) prescriptionRequired = rxOverride;
        }

        // ── Packaging: if the catalogue couldn't confirm units-per-strip (or
        // the number on file is nonsensical, e.g. 0), require it from the
        // pharmacist rather than prefilling a guess or dividing by zero below.
        const packagingUnreliable = master.packagingConfident === false || !(master.unitsPerStrip >= 1);
        let unitsPerStrip = master.unitsPerStrip;
        if (packagingUnreliable) {
            const entered = Number(req.body.unitsPerStrip);
            if (!Number.isInteger(entered) || entered < 1) {
                return res.status(400).json({
                    success: false,
                    message: "This medicine's packaging could not be confirmed — please enter units per strip.",
                    code: 'REVIEW_REQUIRED',
                    field: 'unitsPerStrip',
                });
            }
            unitsPerStrip = entered;
        } else if (req.body.unitsPerStrip !== undefined) {
            // The pharmacist may still correct even a "confident" reading.
            const entered = Number(req.body.unitsPerStrip);
            if (Number.isInteger(entered) && entered >= 1) unitsPerStrip = entered;
        }

        // ── Stock is entered in loose units, same as the manual Add Medicine
        // form — strips/loose-remainder are derived, not a second input.
        const stockQuantity = Number(req.body.stockQuantity);
        if (!Number.isInteger(stockQuantity) || stockQuantity < 0) {
            return res.status(400).json({ success: false, message: 'Stock quantity must be a whole number' });
        }
        const stockInStrips = Math.floor(stockQuantity / unitsPerStrip);
        const stockLoose = stockQuantity % unitsPerStrip;

        // ── Selling price is the pharmacist's own price for their own
        // inventory — same as the manual path. The catalogue price is only
        // ever a frontend prefill suggestion, never authoritative here.
        const price = Number(req.body.price);
        if (!Number.isFinite(price) || price <= 0) {
            return res.status(400).json({ success: false, message: 'Price must be greater than 0' });
        }

        const expiryDate = req.body.expiryDate;
        if (!expiryDate) {
            return res.status(400).json({ success: false, message: 'Expiry date is required' });
        }

        const stripPriceInput = req.body.stripPrice !== undefined ? Number(req.body.stripPrice) : master.pricePerStrip;
        const loosePriceInput = req.body.loosePrice !== undefined ? Number(req.body.loosePrice) : master.suggestedLoosePrice;
        const purchaseCostInput = req.body.purchaseCost !== undefined && req.body.purchaseCost !== ''
            ? Number(req.body.purchaseCost)
            : null;

        const medicineData = {
            name: master.name,
            price,
            stockQuantity,
            prescriptionRequired,
            isEmergency: parseBoolean(req.body.isEmergency, false),
            category,
            expiryDate,
            batchNumber: req.body.batchNumber || '',
            description: req.body.description || '',
            // True only when the pharmacist confirmed an auto-filled
            // description in the Add-from-Catalogue popup, the same contract
            // the manual form uses.
            infoVerified: parseBoolean(req.body.infoVerified, false),
            image: toImageUrl(req.file),
            // Where it physically sits on the shelf — the catalogue cannot know
            // this, it is a fact about this pharmacy's own racking. The POS
            // shows it under the medicine name.
            rackLocation: asString(req.body.rackLocation)?.trim() || '',
            pharmacistId: req.user.id,

            masterId: master._id,
            externalId: master.externalId,
            genericName,
            drugClass: master.drugClass || '',
            manufacturer: master.manufacturer || '',
            strength: master.strength || '',
            dosageForm: master.dosageForm || '',
            packagingType: master.packagingType || '',
            catalogueCategory: master.category || '',

            // Batch F1 — the catalogue knows the dosage form and how many
            // units a strip holds, so both are a real suggestion rather than
            // a guess. The form may override either; if it sends nothing,
            // these are what gets saved.
            baseUnit: deriveBaseUnit({
                baseUnit: req.body.baseUnit,
                dosageForm: master.dosageForm,
                packSize: master.packSize,
            }),

            unitsPerStrip,
            stockInStrips,
            stockLoose,
            stripPrice: Number.isFinite(stripPriceInput) ? stripPriceInput : null,
            loosePrice: Number.isFinite(loosePriceInput) ? loosePriceInput : null,
            sellableLoose: master.sellableLoose,
            purchaseCost: Number.isFinite(purchaseCostInput) ? purchaseCostInput : null,

            // README: "the controlled-drug register must let pharmacists flag
            // their own items; it cannot rely on this dataset alone" — always
            // overridable, not gated behind needsReview like the three fields above.
            isControlledDrug: req.body.isControlledDrug !== undefined
                ? parseBoolean(req.body.isControlledDrug, master.isControlledDrug)
                : master.isControlledDrug,

            // Either nothing needed confirming, or it was just confirmed above —
            // by this point there is nothing left unverified on this record.
            verifiedByPharmacist: true,
            masterNeedsReview: master.needsReview,
        };

        // Same derivation as the manual form, from the catalogue's own numbers.
        medicineData.packLevels = parsePackLevels(req.body.packLevels)
            || buildPackLevelsFromLegacy({
                baseUnit: medicineData.baseUnit,
                unitsPerStrip: medicineData.unitsPerStrip,
                price: medicineData.price,
                stripPrice: medicineData.stripPrice,
                loosePrice: medicineData.loosePrice,
            });
        medicineData.stockInBase = req.body.stockInBase !== undefined
            ? toBaseUnits(req.body.stockInBase, 1)
            : (medicineData.stockInStrips * medicineData.unitsPerStrip) + medicineData.stockLoose;

        const medicine = await Medicine.create(medicineData);
        res.status(201).json({ success: true, data: medicine, message: 'Medicine added to your inventory' });
    } catch (error) {
        if (error.code === 11000) {
            // The unique (pharmacistId, masterId) index catching a race the
            // findOne check above missed — a double-click or two open tabs.
            return res.status(409).json({
                success: false,
                message: 'This medicine is already in your inventory.',
                code: 'ALREADY_IN_INVENTORY',
            });
        }
        if (error.name === 'ValidationError' || error.name === 'CastError') {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Failed to add medicine from catalogue' });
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
        res.status(500).json({ success: false, message: 'Failed to fetch expiry alerts' });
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

        const price = req.body.price !== undefined ? Number(req.body.price) : medicine.price;
        const { unitsPerStrip, stockInStrips, stockLoose, stockQuantity } = resolveStockFields(req.body, medicine);

        const updatePayload = {
            name: req.body.name ?? medicine.name,
            price,
            stockQuantity,
            prescriptionRequired: req.body.prescriptionRequired !== undefined ? parseBoolean(req.body.prescriptionRequired) : medicine.prescriptionRequired,
            isEmergency: req.body.isEmergency !== undefined ? parseBoolean(req.body.isEmergency) : medicine.isEmergency,
            category: req.body.category ?? medicine.category,
            expiryDate: req.body.expiryDate ?? medicine.expiryDate,
            batchNumber: req.body.batchNumber ?? medicine.batchNumber,
            description: req.body.description ?? medicine.description,
            image: req.file ? toImageUrl(req.file) : medicine.image,

            // Batch A — Loose + Strip. Falls back to whatever this medicine
            // already had (e.g. a catalogue-sourced medicine's Feature #1
            // values) rather than resetting to a default on an edit that
            // doesn't touch these fields at all.
            unitsPerStrip,
            stockInStrips,
            stockLoose,
            stripPrice: req.body.stripPrice !== undefined ? Number(req.body.stripPrice) : (medicine.stripPrice ?? price),
            loosePrice: req.body.loosePrice !== undefined ? Number(req.body.loosePrice) : medicine.loosePrice,
            sellableLoose: req.body.sellableLoose !== undefined ? parseBoolean(req.body.sellableLoose) : medicine.sellableLoose,

            // Left untouched when the request doesn't mention it, so an edit
            // that only changes price can't silently blank the shelf location.
            rackLocation: req.body.rackLocation !== undefined
                ? (asString(req.body.rackLocation)?.trim() || '')
                : medicine.rackLocation,

            // Same rule: an edit that does not send these leaves them alone.
            genericName: req.body.genericName !== undefined
                ? (asString(req.body.genericName)?.trim().slice(0, 200) || '')
                : medicine.genericName,
            infoVerified: req.body.infoVerified !== undefined
                ? parseBoolean(req.body.infoVerified, false)
                : medicine.infoVerified,

            isControlledDrug: req.body.isControlledDrug !== undefined
                ? parseBoolean(req.body.isControlledDrug)
                : medicine.isControlledDrug,
        };

        // The base-unit model. Missing from this route since Batch F1 — the
        // two CREATE routes derive baseUnit/packLevels/stockInBase, but this
        // one never did, so editing a medicine's price or stock through the
        // form never actually touched them. Same fallback rule as everything
        // above: only overwritten when the request actually sends it,
        // otherwise the medicine keeps what it already had.
        if (req.body.baseUnit !== undefined || req.body.packLevels !== undefined) {
            updatePayload.baseUnit = deriveBaseUnit({
                baseUnit: req.body.baseUnit ?? medicine.baseUnit,
                dosageForm: req.body.dosageForm ?? medicine.dosageForm,
                packSize: req.body.packSize ?? medicine.packSize,
            });
            updatePayload.packLevels = parsePackLevels(req.body.packLevels)
                || buildPackLevelsFromLegacy({
                    baseUnit: updatePayload.baseUnit,
                    unitsPerStrip: updatePayload.unitsPerStrip,
                    price: updatePayload.price,
                    stripPrice: updatePayload.stripPrice,
                    loosePrice: updatePayload.loosePrice,
                });
        }
        if (req.body.stockInBase !== undefined) {
            updatePayload.stockInBase = toBaseUnits(req.body.stockInBase, 1);
        }
        if (req.body.reorderThresholdBase !== undefined) {
            updatePayload.reorderThresholdBase = toBaseUnits(req.body.reorderThresholdBase, 1);
        }

        // Batch G2 — a bulk-imported medicine that still needs review (an
        // approved fuzzy match, or a custom row) clears that flag the same
        // way any other unverified record gets confirmed: the pharmacist
        // opens Edit Medicine and saves. There is no separate "confirm"
        // endpoint for an existing medicine, so this save IS the
        // confirmation gesture — a no-op for the vast majority of medicines,
        // which already have needsReview: false.
        if (medicine.needsReview) {
            updatePayload.needsReview = false;
        }

        medicine = await Medicine.findByIdAndUpdate(req.params.id, updatePayload, { new: true, runValidators: true });
        res.json({ success: true, data: medicine, message: 'Medicine updated successfully' });
    } catch (error) {
        res.status(400).json({ success: false, message: 'Failed to update medicine' });
    }
});

/**
 * @swagger
 * /api/medicines/bulk-delete:
 *   post:
 *     summary: Delete many medicines at once (up to 200), skipping any with sales history
 *     tags: [Medicines]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: '{ deletedCount, excludedCount, excludedIds }' }
 *       400: { description: No ids given, or more than 200 given }
 */
// A medicine that has ever appeared on an order is never deleted here — doing
// so would leave that order's line (and every profit/COGS figure computed
// from it) pointing at nothing. This is a hard rule, not a warning: such a
// medicine is always moved to the excluded list, never deleted, regardless
// of what the caller asks for.
router.post('/bulk-delete', requireSubscription, async (req, res) => {
    try {
        const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
        if (ids.length === 0) {
            return res.status(400).json({ success: false, message: 'No medicine IDs provided' });
        }
        if (ids.length > 200) {
            return res.status(400).json({ success: false, message: 'Cannot delete more than 200 medicines in one request' });
        }

        const validIds = ids.filter((id) => mongoose.isValidObjectId(id));

        // Ownership is checked here, not trusted from the request — an id
        // belonging to another pharmacist is silently dropped rather than
        // deleted or reported, the same as the single-delete route's 403
        // achieves for one id at a time.
        const owned = await Medicine.find({ _id: { $in: validIds }, pharmacistId: req.user.id })
            .select('_id')
            .lean();
        const ownedIds = owned.map((m) => m._id);

        const soldMedicineIds = new Set(
            (await Order.find({ 'items.medicineId': { $in: ownedIds } })
                .select('items.medicineId')
                .lean())
                .flatMap((o) => (o.items || []).map((i) => String(i.medicineId)))
        );

        const toDelete = ownedIds.filter((id) => !soldMedicineIds.has(String(id)));
        const excludedIds = ownedIds.filter((id) => soldMedicineIds.has(String(id))).map(String);

        if (toDelete.length > 0) {
            const session = await mongoose.startSession();
            try {
                await session.withTransaction(async () => {
                    // Batches are cascade-deleted for a medicine that IS being
                    // deleted; an excluded (sold) medicine's batches are never
                    // touched — they still back that medicine's FEFO history.
                    await MedicineBatch.deleteMany({ medicineId: { $in: toDelete } }, { session });
                    await Medicine.deleteMany({ _id: { $in: toDelete } }, { session });
                });
            } finally {
                await session.endSession();
            }
        }

        res.json({
            success: true,
            data: {
                deletedCount: toDelete.length,
                excludedCount: excludedIds.length,
                excludedIds,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to delete medicines' });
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
        res.status(500).json({ success: false, message: 'Failed to delete medicine' });
    }
});

export default router; 

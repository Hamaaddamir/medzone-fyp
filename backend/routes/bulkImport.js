import express from 'express';
import mongoose from 'mongoose';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { uploadImportFile } from '../middleware/upload.js';
import ImportSession from '../models/ImportSession.js';
import Medicine from '../models/Medicine.js';
import MedicineBatch from '../models/MedicineBatch.js';
import MasterMedicine from '../models/MasterMedicine.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { parseImportFile, detectColumns, parseImportDate } from '../utils/bulkImportParse.js';
import { getMatchIndex, matchName, simpleKey, normalizeForDedup } from '../utils/bulkImportMatch.js';
import { deriveBaseUnit, buildPackLevelsFromLegacy } from '../utils/baseUnits.js';
import { mapToMedicineCategory, categorizeByKeyword } from '../utils/categoryMap.js';
import { loadSaltIndex, lookupSaltFromIndex, toSaltInfo } from '../utils/saltLookup.js';

const router = express.Router();

router.use(protect);
router.use(authorize('pharmacist'));
router.use(checkApproval);

const UNDO_WINDOW_MS = 30 * 60 * 1000;
const MAX_ROWS = 20000;
// A row with a schema-required field this feature has no safe default for
// (price — see buildCommitDoc) fails the WHOLE commit rather than guessing.
// One with a defensible default (stock, expiry) gets that default instead,
// per the same reasoning: an unparseable cell is a data problem to fix and
// re-upload for, not a mid-loop skip (see the ATOMIC COMMIT note on POST
// /:sessionId/commit below).
const PLACEHOLDER_EXPIRY_MS = 2 * 365 * 24 * 60 * 60 * 1000; // 2 years

const FIELDS = ['name', 'price', 'stock', 'batch', 'expiry'];

const cellAt = (row, colIndex) => {
    if (colIndex === null || colIndex === undefined || colIndex < 0) return '';
    const v = row?.[colIndex];
    return v === undefined || v === null ? '' : String(v).trim();
};

/** Same calendar day, tolerant of the time-of-day / format noise between a
 * raw spreadsheet cell and a stored Date — used only to decide a duplicate
 * warning, never to write anything. */
// `b` is always a raw import-file cell here (rawExpiry) — parsed the same
// Excel-artifact-aware way as everywhere else in this file, not with a bare
// `new Date()` that a stray Excel serial or time component would corrupt.
const sameDay = (a, b) => {
    if (!a || !b) return false;
    const da = new Date(a);
    const db = parseImportDate(b);
    if (!db || Number.isNaN(da.getTime())) return false;
    return da.toISOString().slice(0, 10) === db.toISOString().slice(0, 10);
};

// ── Batch G2: turning one ImportSession row into Medicine/MedicineBatch data ─

/** No safe default — a blank or unparseable price would silently give a
 * medicine away for free (0) or block on nothing being sellable (null). */
const parsePositivePrice = (raw) => {
    const n = Number(String(raw ?? '').trim());
    return Number.isFinite(n) && n > 0 ? n : null;
};

/** Blank stock defaults to 0 — a safe "we don't know how much yet" answer
 * that never guesses a magnitude. Garbage text (not blank, not a number) is
 * still an error: a cell that clearly tried to say something numeric and
 * failed is a data problem, not an absence. */
const parseStockCount = (raw) => {
    const s = String(raw ?? '').trim();
    if (!s) return 0;
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.floor(n);
};

/** A blank/unparseable expiry gets a conservative placeholder rather than
 * blocking the whole commit — Medicine.expiryDate is schema-required and an
 * import file may simply not have carried one for every row. Far enough out
 * that it never trips an expiry alert on its own; the pharmacist corrects it
 * via Edit Medicine once they notice. Actually interpreting a PRESENT value
 * (Excel serial, a stray time component, a plain ISO date, ...) is
 * utils/bulkImportParse.js's job, not this route's. */
const parseExpiry = (raw) => parseImportDate(raw) || new Date(Date.now() + PLACEHOLDER_EXPIRY_MS);

/** "dettol antiseptic" -> "Dettol Antiseptic" — a custom row (no catalogue
 * match, so nothing canonical to copy) still deserves a name that doesn't
 * read as a raw spreadsheet dump. Small words aren't lowercased back down
 * (no "of"/"and" special-casing) — over-engineering a title-case rule for
 * medicine names buys nothing a pharmacist can't trivially fix by hand, and
 * a wrong guess there is no better than ALL-CAPS was. */
const titleCase = (name) => String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word))
    .join(' ');

/**
 * An EXACT or APPROVED row — linked to a MasterMedicine. Mirrors
 * POST /medicines/from-master's own derivation (same baseUnits.js calls, same
 * categoryMap, same salt-lookup autofill) so a bulk-imported medicine is
 * structurally identical to one added by hand from the catalogue — the only
 * differences are the two fields this batch adds for its own bookkeeping
 * (importSessionId, needsReview).
 */
function buildMatchedMedicineDoc(row, master, pharmacistId, importSessionId) {
    const price = parsePositivePrice(row.rawPrice);
    if (price === null) {
        throw new Error(`Row ${row.rowIndex} ("${row.rawName}"): a valid price is required to import this medicine.`);
    }
    const stockQuantity = parseStockCount(row.rawStock);
    if (stockQuantity === null) {
        throw new Error(`Row ${row.rowIndex} ("${row.rawName}"): "${row.rawStock}" is not a usable stock quantity.`);
    }

    const unitsPerStrip = Number.isFinite(master.unitsPerStrip) && master.unitsPerStrip >= 1 ? master.unitsPerStrip : 1;
    const baseUnit = deriveBaseUnit({ baseUnit: undefined, dosageForm: master.dosageForm, packSize: master.packSize });
    const stripPrice = Number.isFinite(master.pricePerStrip) ? master.pricePerStrip : null;
    const loosePrice = Number.isFinite(master.suggestedLoosePrice) ? master.suggestedLoosePrice : null;

    const doc = {
        name: master.name,
        price,
        stockQuantity,
        category: mapToMedicineCategory(master.category),
        expiryDate: parseExpiry(row.rawExpiry),
        batchNumber: row.rawBatch || '',
        prescriptionRequired: !!master.prescriptionRequired,
        isControlledDrug: !!master.isControlledDrug,
        pharmacistId,

        masterId: master._id,
        externalId: master.externalId,
        genericName: master.genericName || '',
        drugClass: master.drugClass || '',
        manufacturer: master.manufacturer || '',
        strength: master.strength || '',
        dosageForm: master.dosageForm || '',
        packagingType: master.packagingType || '',
        catalogueCategory: master.category || '',

        baseUnit,
        unitsPerStrip,
        stockInStrips: Math.floor(stockQuantity / unitsPerStrip),
        stockLoose: stockQuantity % unitsPerStrip,
        stockInBase: stockQuantity,
        stripPrice,
        loosePrice,
        sellableLoose: !!master.sellableLoose,

        verifiedByPharmacist: true,
        masterNeedsReview: !!master.needsReview,
        // An exact match needed no confirmation; an approved fuzzy/normalized
        // one was only confirmed AS A MATCH — the record itself still shows
        // its "unverified" marker until a pharmacist opens it.
        needsReview: row.reviewStatus === 'approved',
        importSessionId,
    };

    doc.packLevels = buildPackLevelsFromLegacy({
        baseUnit: doc.baseUnit,
        unitsPerStrip: doc.unitsPerStrip,
        price: doc.price,
        stripPrice: doc.stripPrice,
        loosePrice: doc.loosePrice,
    });

    return doc;
}

/** A CUSTOM row — nothing to inherit, only what the import file carried.
 * category has no MasterMedicine to translate (mapToMedicineCategory), so it
 * runs the brand-name keyword categoriser instead — see
 * utils/categoryMap.js's categorizeByKeyword. Only genuinely falls to the
 * schema's catch-all when the name matches nothing there (niche herbal
 * brands — Qarshi, Hamdard, Hakeem — are the expected residents of 'Other'
 * now, not every unmatched row). needsReview stays true regardless, so a
 * pharmacist still confirms the category (or corrects a wrong keyword
 * guess) via Edit Medicine before it goes live either way. */
function buildCustomMedicineDoc(row, pharmacistId, importSessionId) {
    const price = parsePositivePrice(row.rawPrice);
    if (price === null) {
        throw new Error(`Row ${row.rowIndex} ("${row.rawName}"): a valid price is required to import this medicine.`);
    }
    const stockQuantity = parseStockCount(row.rawStock);
    if (stockQuantity === null) {
        throw new Error(`Row ${row.rowIndex} ("${row.rawName}"): "${row.rawStock}" is not a usable stock quantity.`);
    }

    const baseUnit = 'Unit'; // nothing in a custom row implies a dosage form
    return {
        name: titleCase(row.rawName),
        price,
        stockQuantity,
        category: categorizeByKeyword(row.rawName) || 'Other',
        expiryDate: parseExpiry(row.rawExpiry),
        batchNumber: row.rawBatch || '',
        pharmacistId,
        baseUnit,
        unitsPerStrip: 1,
        stockInStrips: stockQuantity,
        stockLoose: 0,
        stockInBase: stockQuantity,
        packLevels: buildPackLevelsFromLegacy({ baseUnit, unitsPerStrip: 1, price, stripPrice: null, loosePrice: null }),
        needsReview: true,
        importSessionId,
    };
}

/** Runs saltLookup the same way Edit Medicine's auto-fill does — only when
 * there is a genericName to look up and description is still empty (always
 * true here, since the import file has no description column at all).
 * Takes a pre-loaded saltIndex (loadSaltIndex()) rather than querying per
 * row — a DB round trip per row is exactly what made a 500-row commit take
 * 50 seconds instead of 2 (see the commit handler below). Mutates and
 * returns doc for convenient chaining. */
function applySaltAutofill(doc, saltIndex) {
    if (!doc.genericName || doc.description) return doc;
    const salt = lookupSaltFromIndex(saltIndex, doc.genericName);
    const info = toSaltInfo(doc.name, salt);
    if (info?.description) {
        doc.description = info.description;
        doc.infoSource = info.infoSource; // 'salt-exact'
        // The pharmacist confirmed the CATALOGUE MATCH, not this specific
        // patient-facing wording — same distinction Part 1's Edit Medicine
        // popup draws between verifiedByPharmacist and infoVerified.
        doc.infoVerified = false;
    }
    return doc;
}

/**
 * @swagger
 * /api/import/upload:
 *   post:
 *     summary: Upload a CSV/Excel export from another PMS and match it against the catalogue (Batch G1)
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: ImportSession created — match summary returned }
 *       400: { description: Bad file, too many rows, or no usable name column }
 */
router.post('/upload', uploadImportFile.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded.' });
        }

        let parsed;
        try {
            parsed = parseImportFile(req.file.buffer, req.file.originalname);
        } catch (err) {
            return res.status(400).json({ success: false, message: err.message || 'Could not read this file.' });
        }

        const { headers, rows: rawRows } = parsed;
        if (!headers.length) {
            return res.status(400).json({ success: false, message: 'The file has no header row.' });
        }

        // Trailing blank lines are common in spreadsheet exports — a row with
        // every cell empty carries nothing to import and is not counted.
        const nonBlankRows = rawRows.filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
        if (nonBlankRows.length > MAX_ROWS) {
            return res.status(400).json({
                success: false,
                message: `This file has ${nonBlankRows.length} rows; the limit is ${MAX_ROWS}.`,
            });
        }

        // An explicit mapping (the pharmacist correcting auto-detection) comes
        // as a JSON string alongside the file; otherwise auto-detect.
        let columnMap;
        if (req.body.columnMap) {
            try {
                const provided = JSON.parse(req.body.columnMap);
                columnMap = FIELDS.reduce((acc, f) => {
                    acc[f] = provided[f] && headers.includes(provided[f]) ? provided[f] : null;
                    return acc;
                }, {});
            } catch {
                return res.status(400).json({ success: false, message: 'columnMap was not valid JSON.' });
            }
        } else {
            columnMap = detectColumns(headers);
        }

        if (!columnMap.name) {
            return res.status(400).json({
                success: false,
                message: 'Could not identify a medicine name column. Map it manually and try again.',
                headers,
                columnMap,
            });
        }

        const colIndex = FIELDS.reduce((acc, f) => {
            acc[f] = columnMap[f] ? headers.indexOf(columnMap[f]) : -1;
            return acc;
        }, {});

        const idx = await getMatchIndex();

        // For the duplicate-detection warnings — read-only, advisory only in
        // this batch (see brief: enforcement is Batch G2). Keyed by the same
        // case/space-insensitive key the exact-match tier uses.
        const existingMeds = await Medicine.find({ pharmacistId: req.user.id })
            .select('name batchNumber expiryDate')
            .lean();
        const existingByName = new Map();
        for (const m of existingMeds) {
            const key = simpleKey(m.name);
            if (!existingByName.has(key)) existingByName.set(key, []);
            existingByName.get(key).push(m);
        }

        let exactMatches = 0;
        let normalizedMatches = 0;
        let fuzzyMatches = 0;
        let noMatches = 0;

        const rows = [];
        let rowIndex = 0;
        for (const raw of nonBlankRows) {
            const rawName = cellAt(raw, colIndex.name);
            if (!rawName) continue; // no name, nothing to match or import

            const rawPrice = cellAt(raw, colIndex.price);
            const rawStock = cellAt(raw, colIndex.stock);
            const rawBatch = cellAt(raw, colIndex.batch);
            const rawExpiry = cellAt(raw, colIndex.expiry);

            const match = matchName(rawName, idx);
            if (match.matchTier === 'exact') exactMatches += 1;
            else if (match.matchTier === 'normalized') normalizedMatches += 1;
            else if (match.matchTier === 'fuzzy') fuzzyMatches += 1;
            else noMatches += 1;

            let duplicateFlag = null;
            const existingHits = existingByName.get(simpleKey(rawName));
            if (existingHits?.length) {
                if (rawBatch) {
                    const sameBatchAndExpiry = existingHits.some((m) => simpleKey(m.batchNumber) === simpleKey(rawBatch)
                        && sameDay(m.expiryDate, rawExpiry));
                    duplicateFlag = sameBatchAndExpiry ? 'probable' : 'new_batch';
                } else {
                    duplicateFlag = 'possible';
                }
            }

            // A probable duplicate (same name, batch AND expiry as stock this
            // pharmacist already has) defaults to Skip regardless of match
            // tier — even an otherwise-silent exact match should not import
            // a second time without the pharmacist looking at it. Reusing
            // 'rejected' here is deliberate: it is already the "excluded,
            // shows in Not Found, overridable" state, so a probable duplicate
            // gets exactly that UI for free rather than a fourth code path.
            const reviewStatus = duplicateFlag === 'probable' ? 'rejected'
                : match.matchTier === 'exact' ? 'auto'
                    : match.matchTier === 'none' ? 'custom'
                        : 'pending';

            rows.push({
                rowIndex,
                rawName, rawPrice, rawStock, rawBatch, rawExpiry,
                matchTier: match.matchTier,
                matchedMasterId: match.matchedMasterId,
                matchScore: match.matchScore,
                matchedName: match.matchedName,
                reviewStatus,
                duplicateFlag,
            });
            rowIndex += 1;
        }

        const uploadedAt = new Date();
        const session = await ImportSession.create({
            pharmacistId: req.user.id,
            status: 'pending_review',
            filename: req.file.originalname,
            uploadedAt,
            expiresAt: new Date(uploadedAt.getTime() + UNDO_WINDOW_MS),
            columnMap,
            rows,
        });

        res.status(201).json({
            success: true,
            data: {
                sessionId: session._id,
                totalRows: rows.length,
                exactMatches,
                // Section 2 of the review UI ("Needs Review") is fuzzy AND
                // normalized together — neither ever imports silently.
                fuzzyMatches: normalizedMatches + fuzzyMatches,
                noMatches,
                headers,
                columnMap,
            },
        });
    } catch (error) {
        console.error('Bulk import upload error:', error);
        res.status(500).json({ success: false, message: 'Failed to process the uploaded file.' });
    }
});

/**
 * @swagger
 * /api/import/{sessionId}:
 *   get:
 *     summary: Fetch a bulk-import session for the review UI
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: The full ImportSession document }
 *       404: { description: No such session for this pharmacist }
 */
router.get('/:sessionId', async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.sessionId)) {
            return res.status(404).json({ success: false, message: 'Import session not found.' });
        }
        const session = await ImportSession.findOne({
            _id: req.params.sessionId,
            pharmacistId: req.user.id,
        }).lean();
        if (!session) {
            return res.status(404).json({ success: false, message: 'Import session not found.' });
        }
        res.json({ success: true, data: session });
    } catch (error) {
        console.error('Bulk import fetch error:', error);
        res.status(500).json({ success: false, message: 'Failed to load the import session.' });
    }
});

/**
 * @swagger
 * /api/import/{sessionId}/rows:
 *   patch:
 *     summary: Apply review decisions to one or many rows of a bulk-import session
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: The updated ImportSession document }
 *       400: { description: An update was malformed }
 *       404: { description: No such session for this pharmacist }
 */
router.patch('/:sessionId/rows', async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.sessionId)) {
            return res.status(404).json({ success: false, message: 'Import session not found.' });
        }
        const updates = Array.isArray(req.body) ? req.body : req.body?.updates;
        if (!Array.isArray(updates) || updates.length === 0) {
            return res.status(400).json({ success: false, message: 'Expected a non-empty array of row updates.' });
        }

        const session = await ImportSession.findOne({
            _id: req.params.sessionId,
            pharmacistId: req.user.id,
        });
        if (!session) {
            return res.status(404).json({ success: false, message: 'Import session not found.' });
        }
        if (session.status !== 'pending_review') {
            return res.status(400).json({ success: false, message: `This session is already ${session.status} and can no longer be edited.` });
        }

        const rowsByIndex = new Map(session.rows.map((r) => [r.rowIndex, r]));
        for (const update of updates) {
            const row = rowsByIndex.get(update?.rowIndex);
            if (!row) continue; // an unknown rowIndex is silently ignored rather than failing the whole batch

            if (update.reviewStatus === 'approved') {
                const masterId = update.matchedMasterId || row.matchedMasterId;
                if (!masterId || !mongoose.isValidObjectId(masterId)) {
                    return res.status(400).json({
                        success: false,
                        message: `Row ${update.rowIndex}: 'approved' requires a matchedMasterId.`,
                    });
                }
                row.matchedMasterId = masterId;
                row.reviewStatus = 'approved';
            } else if (update.reviewStatus === 'rejected') {
                row.matchedMasterId = null;
                row.reviewStatus = 'rejected';
            } else if (update.reviewStatus === 'custom') {
                row.matchedMasterId = null;
                row.reviewStatus = 'custom';
            } else if (update.reviewStatus === 'pending') {
                row.reviewStatus = 'pending';
            } else {
                return res.status(400).json({
                    success: false,
                    message: `Row ${update.rowIndex}: unrecognised reviewStatus '${update.reviewStatus}'.`,
                });
            }
        }

        await session.save();
        res.json({ success: true, data: session });
    } catch (error) {
        console.error('Bulk import row update error:', error);
        res.status(500).json({ success: false, message: 'Failed to update review decisions.' });
    }
});

/**
 * @swagger
 * /api/import/{sessionId}:
 *   delete:
 *     summary: Cancel and remove a bulk-import session
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Deleted }
 *       404: { description: No such session for this pharmacist }
 */
router.delete('/:sessionId', async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.sessionId)) {
            return res.status(404).json({ success: false, message: 'Import session not found.' });
        }
        const result = await ImportSession.deleteOne({
            _id: req.params.sessionId,
            pharmacistId: req.user.id,
        });
        if (result.deletedCount === 0) {
            return res.status(404).json({ success: false, message: 'Import session not found.' });
        }
        res.json({ success: true, message: 'Import session cancelled.' });
    } catch (error) {
        console.error('Bulk import delete error:', error);
        res.status(500).json({ success: false, message: 'Failed to cancel the import session.' });
    }
});

/**
 * @swagger
 * /api/import/{sessionId}/commit:
 *   post:
 *     summary: Write a fully-reviewed bulk-import session to real inventory (Batch G2)
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: '{ created, skipped, errors, expiresAt } — the whole session was written, or nothing was' }
 *       400: { description: 'Session not pending_review, or rows still need review' }
 *       404: { description: No such session for this pharmacist }
 *       500: { description: The transaction aborted — nothing was written }
 */
// ATOMIC COMMIT: the whole loop below runs inside session.withTransaction —
// mongoose's own abort-on-throw mechanism, the same one every other
// multi-write route in this app uses (routes/purchases.js, cashier.js,
// stockAdjustments.js, ...). Throwing anywhere inside it aborts every write
// made so far in this call; there is no per-row try/catch here on purpose.
// The only rows skipped mid-loop are deliberate ones (reviewStatus
// 'rejected' — including a probable duplicate nobody moved off Skip during
// review); anything else that goes wrong is an error, and an error aborts
// everything rather than leaving some medicines created and others not.
router.post('/:sessionId/commit', async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.sessionId)) {
        return res.status(404).json({ success: false, message: 'Import session not found.' });
    }
    const importSession = await ImportSession.findOne({
        _id: req.params.sessionId,
        pharmacistId: req.user.id,
    });
    if (!importSession) {
        return res.status(404).json({ success: false, message: 'Import session not found.' });
    }
    if (importSession.status !== 'pending_review') {
        return res.status(400).json({
            success: false,
            message: `This session is already ${importSession.status} and cannot be imported again.`,
        });
    }
    const stillPending = importSession.rows.filter((r) => r.reviewStatus === 'pending');
    if (stillPending.length > 0) {
        return res.status(400).json({
            success: false,
            message: `${stillPending.length} row(s) still need your review before this can be imported.`,
        });
    }

    // One query for every matched catalogue row, not one per row.
    const masterIds = [...new Set(
        importSession.rows.filter((r) => r.matchedMasterId).map((r) => String(r.matchedMasterId))
    )];
    const masters = await MasterMedicine.find({ _id: { $in: masterIds } }).lean();
    const mastersById = new Map(masters.map((m) => [String(m._id), m]));

    // Multiple rows resolving to the SAME catalogue entry (e.g. two lines in
    // the pharmacist's old export for "Xanax 0.5mg" — almost always two
    // separate batches of the SAME product, not two different products) are
    // grouped here and become ONE Medicine with one MedicineBatch per row —
    // exactly the identity/lot distinction this app's own data model already
    // draws everywhere else. An earlier version of this route treated this
    // as an error requiring the pharmacist to reject one row; that was
    // wrong — it is the ordinary, common case, not a mistake, and there was
    // no way to act on the error once both rows had already been approved
    // (neither was still visible in "Needs Review" to reject).
    const committingRows = importSession.rows.filter((r) => r.reviewStatus === 'auto' || r.reviewStatus === 'approved');
    const rowsByMasterId = new Map();
    for (const row of committingRows) {
        const key = String(row.matchedMasterId);
        if (!rowsByMasterId.has(key)) rowsByMasterId.set(key, []);
        rowsByMasterId.get(key).push(row);
    }

    // Post-G2 hardening: everything a NEW medicine (matched or custom) might
    // turn out to be the same product as, already sitting in this
    // pharmacist's inventory — keyed by normalizeForDedup(name), the same
    // "case/space/punctuation only" rule the pharmacist-facing behaviour
    // describes. Loaded once, not per row: a masterId match against
    // existing inventory used to hard-refuse the whole commit here; it now
    // merges (adds a batch, or skips a genuine duplicate) exactly like a
    // same-masterId collision within the file itself does above.
    const existingMeds = await Medicine.find({ pharmacistId: req.user.id }).lean();
    const existingByDedupKey = new Map();
    for (const m of existingMeds) {
        const key = normalizeForDedup(m.name);
        // First one wins if more than one already shares a name — the
        // cleanup script (scripts/mergeDuplicateMedicines.js) is what
        // resolves pre-existing duplicates; this import never creates new
        // ones, but also isn't the tool for un-duplicating old ones.
        if (!existingByDedupKey.has(key)) existingByDedupKey.set(key, m);
    }
    const existingMedIds = existingMeds.map((m) => m._id);
    const existingBatches = existingMedIds.length
        ? await MedicineBatch.find({ medicineId: { $in: existingMedIds } }).select('medicineId batchNumber expiryDate').lean()
        : [];
    const existingBatchesByMedId = new Map();
    for (const b of existingBatches) {
        const key = String(b.medicineId);
        if (!existingBatchesByMedId.has(key)) existingBatchesByMedId.set(key, []);
        existingBatchesByMedId.get(key).push(b);
    }

    /** A non-empty batch number, equal after normalizeForDedup, AND the same
     * calendar day of expiry. A blank batch number on either side is never
     * "the same batch" — two rows that both simply omitted one are not
     * thereby the same lot. */
    const isDuplicateBatch = (batchA, expiryA, batchB, expiryB) => {
        const a = normalizeForDedup(batchA);
        const b = normalizeForDedup(batchB);
        if (!a || !b || a !== b) return false;
        const da = new Date(expiryA);
        const db = new Date(expiryB);
        if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return false;
        return da.toISOString().slice(0, 10) === db.toISOString().slice(0, 10);
    };

    // Loaded once, not per row — see the note on applySaltAutofill.
    const saltIndex = await loadSaltIndex();

    const dbSession = await mongoose.startSession();
    let created = 0;
    let skipped = 0;
    let merged = 0;
    // Not part of the stored commitSummary schema (created/skipped/errors,
    // exactly as specified) — computed alongside it purely so the results
    // screen can show "exact / needs review / custom" separately, the same
    // breakdown the review screen itself already used.
    const breakdown = { exact: 0, approved: 0, custom: 0 };
    try {
        await dbSession.withTransaction(async () => {
            // Two bulk writes for the whole commit, not one round trip per
            // row: a 500-row commit written as Medicine.create() +
            // MedicineBatch.create() in a loop measured at 50+ seconds
            // against this app's remote Atlas cluster — every row was its
            // own network round trip. Building every document here first,
            // in memory, and inserting each collection once with
            // insertMany() is the same data, the same validation
            // (insertMany runs Medicine's pre('validate') packLevels check
            // same as create() does — neither model has a pre('save') hook,
            // so nothing is skipped), and the same all-or-nothing guarantee
            // (still inside this one transaction) — just not one round trip
            // per row to pay for it.
            const medicineDocs = [];
            const batchSpecs = [];
            const medicineUpdates = [];

            // 'rejected' is the only deliberate mid-loop skip (Batch G1
            // already defaults a probable duplicate to it); a duplicate
            // batch caught below (same batch number AND expiry as one this
            // medicine already has) is the other. Anything else
            // unrecognised is a bug, not a data problem, and aborts same as
            // any other error here.
            skipped = importSession.rows.filter((r) => r.reviewStatus === 'rejected').length;
            const unexpected = importSession.rows.find(
                (r) => !['rejected', 'auto', 'approved', 'custom'].includes(r.reviewStatus)
            );
            if (unexpected) {
                throw new Error(`Row ${unexpected.rowIndex}: unexpected reviewStatus '${unexpected.reviewStatus}'.`);
            }

            // Every row that will produce a Medicine, as a { doc, rows,
            // isMatched } candidate — matched rows grouped by masterId first
            // (see rowsByMasterId above), each custom row on its own. Built
            // BEFORE the name-dedup pass below so a matched candidate and a
            // differently-spelled custom row for the SAME product (one
            // exact match plus one row the matcher couldn't place) can be
            // folded together by name, not just by masterId.
            const candidates = [];
            for (const [, rows] of rowsByMasterId) {
                // An exact match, if the group has one, is the most
                // trustworthy source for the merged record's identity
                // fields; otherwise the first approved row.
                const primary = rows.find((r) => r.reviewStatus === 'auto') || rows[0];
                const master = mastersById.get(String(primary.matchedMasterId));
                if (!master) {
                    throw new Error(`Row ${primary.rowIndex} ("${primary.rawName}"): its matched catalogue entry no longer exists.`);
                }
                const doc = applySaltAutofill(
                    buildMatchedMedicineDoc(primary, master, req.user.id, importSession._id),
                    saltIndex
                );
                candidates.push({ doc, rows, isMatched: true });
            }
            for (const row of importSession.rows.filter((r) => r.reviewStatus === 'custom')) {
                candidates.push({ doc: buildCustomMedicineDoc(row, req.user.id, importSession._id), rows: [row], isMatched: false });
            }

            // Fold every candidate sharing a normalizeForDedup(name) into
            // ONE outcome — never a second Medicine for the same product.
            const byDedupKey = new Map();
            for (const candidate of candidates) {
                const key = normalizeForDedup(candidate.doc.name);
                if (!byDedupKey.has(key)) byDedupKey.set(key, []);
                byDedupKey.get(key).push(candidate);
            }

            for (const [dedupKey, group] of byDedupKey) {
                const allRows = group.flatMap((c) => c.rows);
                // A matched candidate's doc (real category/genericName/...)
                // is always the better identity source than a custom one's
                // placeholders.
                const primaryCandidate = group.find((c) => c.isMatched) || group[0];
                const existingMed = existingByDedupKey.get(dedupKey);

                if (existingMed) {
                    // ── MERGE into an existing Medicine: add stock and a
                    // batch per row, never a new Medicine document. ──────
                    const medKey = String(existingMed._id);
                    if (!medicineUpdates.some((u) => u.medKey === medKey)) {
                        medicineUpdates.push({ medKey, existingMed, additionalStock: 0, stagedBatches: [] });
                    }
                    const acc = medicineUpdates.find((u) => u.medKey === medKey);
                    const priorBatches = existingBatchesByMedId.get(medKey) || [];

                    for (const row of allRows) {
                        const stock = parseStockCount(row.rawStock);
                        if (stock === null) {
                            throw new Error(`Row ${row.rowIndex} ("${row.rawName}"): "${row.rawStock}" is not a usable stock quantity.`);
                        }
                        if (row.rawBatch || row.rawExpiry) {
                            const rowExpiry = parseExpiry(row.rawExpiry);
                            const isDup = priorBatches.some((b) => isDuplicateBatch(row.rawBatch, rowExpiry, b.batchNumber, b.expiryDate))
                                || acc.stagedBatches.some((b) => isDuplicateBatch(row.rawBatch, rowExpiry, b.batchNumber, b.expiryDate));
                            if (isDup) {
                                // Same batch number AND same expiry as a lot
                                // this medicine already has — a genuine
                                // duplicate, not new stock.
                                skipped += 1;
                                continue;
                            }
                            const batchSpec = {
                                medicineId: existingMed._id,
                                pharmacistId: req.user.id,
                                batchNumber: row.rawBatch || '',
                                expiryDate: rowExpiry,
                                quantityReceived: stock,
                                quantityRemaining: stock,
                                landedCostPerUnit: 0,
                                costKnown: false,
                                baseUnitsConverted: true,
                            };
                            acc.stagedBatches.push(batchSpec);
                            batchSpecs.push(batchSpec);
                            acc.additionalStock += stock;
                        } else {
                            // No batch/expiry at all — more stock, no lot to track.
                            acc.additionalStock += stock;
                        }
                    }
                } else {
                    // ── Brand-new Medicine ──────────────────────────────
                    const doc = { ...primaryCandidate.doc };
                    let totalStock = 0;
                    let earliestExpiry = null;
                    for (const row of allRows) {
                        const stock = parseStockCount(row.rawStock);
                        if (stock === null) {
                            throw new Error(`Row ${row.rowIndex} ("${row.rawName}"): "${row.rawStock}" is not a usable stock quantity.`);
                        }
                        totalStock += stock;
                        const expiry = parseImportDate(row.rawExpiry);
                        if (expiry && (!earliestExpiry || expiry < earliestExpiry)) earliestExpiry = expiry;
                    }
                    doc.stockQuantity = totalStock;
                    doc.stockInStrips = Math.floor(totalStock / doc.unitsPerStrip);
                    doc.stockLoose = totalStock % doc.unitsPerStrip;
                    doc.stockInBase = totalStock;
                    // The soonest-expiring batch is what Medicine.expiryDate
                    // (the legacy single-value field the expiry-alert query
                    // still reads) should say, not just whichever row/
                    // candidate happened to be "primary".
                    if (earliestExpiry) doc.expiryDate = earliestExpiry;
                    // Confirmed as a match only if EVERY contributing row
                    // was exact — one uncertain or unmatched row in the
                    // group means the merged record is only as confirmed as
                    // its weakest one.
                    doc.needsReview = !allRows.every((r) => r.reviewStatus === 'auto');

                    doc._id = new mongoose.Types.ObjectId();
                    medicineDocs.push(doc);
                    if (!primaryCandidate.isMatched) breakdown.custom += 1;
                    else if (doc.needsReview) breakdown.approved += 1;
                    else breakdown.exact += 1;
                    created += 1;

                    // One MedicineBatch per row that carried lot-tracking
                    // data — a row with neither a batch number nor an
                    // expiry gets no MedicineBatch, same as any medicine
                    // added by hand without one (the legacy aggregate stock
                    // fields remain authoritative for it, exactly as
                    // utils/batchConsumption.js already expects).
                    for (const row of allRows) {
                        if (row.rawBatch || row.rawExpiry) {
                            const rowStock = parseStockCount(row.rawStock) || 0;
                            batchSpecs.push({
                                medicineId: doc._id,
                                pharmacistId: req.user.id,
                                batchNumber: row.rawBatch || '',
                                expiryDate: parseExpiry(row.rawExpiry),
                                quantityReceived: rowStock,
                                quantityRemaining: rowStock,
                                landedCostPerUnit: 0,
                                // The import file carries no purchase cost —
                                // this lot's cost is genuinely unknown until
                                // a purchase order sets it, not zero. See the
                                // note on MedicineBatch.costKnown.
                                costKnown: false,
                                baseUnitsConverted: true,
                            });
                        }
                    }
                }
            }

            // Stock/batch updates for existing medicines this import added
            // to — never touches name/category/price/masterId on the
            // existing document, only the stock this new data actually adds.
            for (const acc of medicineUpdates) {
                // Every row targeting it was a duplicate — nothing to apply.
                if (acc.additionalStock > 0 || acc.stagedBatches.length > 0) merged += 1;
            }
            const stockUpdateOps = medicineUpdates
                .filter((acc) => acc.additionalStock > 0)
                .map((acc) => {
                    const existing = acc.existingMed;
                    const newStockQuantity = existing.stockQuantity + acc.additionalStock;
                    const unitsPerStrip = existing.unitsPerStrip || 1;
                    return {
                        updateOne: {
                            filter: { _id: existing._id },
                            update: {
                                $set: {
                                    stockQuantity: newStockQuantity,
                                    stockInStrips: Math.floor(newStockQuantity / unitsPerStrip),
                                    stockLoose: newStockQuantity % unitsPerStrip,
                                    stockInBase: newStockQuantity,
                                },
                            },
                        },
                    };
                });
            if (stockUpdateOps.length > 0) {
                await Medicine.bulkWrite(stockUpdateOps, { session: dbSession });
            }

            if (medicineDocs.length > 0) {
                await Medicine.insertMany(medicineDocs, { session: dbSession, ordered: true });
            }
            if (batchSpecs.length > 0) {
                await MedicineBatch.insertMany(batchSpecs, { session: dbSession, ordered: true });
            }

            importSession.status = 'committed';
            importSession.committedAt = new Date();
            importSession.expiresAt = new Date(importSession.committedAt.getTime() + UNDO_WINDOW_MS);
            importSession.commitSummary = { created, skipped, errors: 0 };
            await importSession.save({ session: dbSession });
        });
    } catch (error) {
        console.error('Bulk import commit error — transaction aborted, nothing was written:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to import. Nothing was changed — fix the issue and try again.',
        });
    } finally {
        await dbSession.endSession();
    }

    res.json({
        success: true,
        data: {
            sessionId: importSession._id,
            created,
            skipped,
            errors: 0,
            merged,
            breakdown,
            expiresAt: importSession.expiresAt,
        },
    });
});

/**
 * @swagger
 * /api/import/{sessionId}/committed:
 *   delete:
 *     summary: Undo a committed bulk import within its 30-minute window (Batch G2)
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: '{ undone, skipped_sold }' }
 *       400: { description: The undo window has passed, or the session was never committed }
 *       404: { description: No such session for this pharmacist }
 */
router.delete('/:sessionId/committed', async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.sessionId)) {
        return res.status(404).json({ success: false, message: 'Import session not found.' });
    }
    const importSession = await ImportSession.findOne({
        _id: req.params.sessionId,
        pharmacistId: req.user.id,
    });
    if (!importSession) {
        return res.status(404).json({ success: false, message: 'Import session not found.' });
    }
    if (importSession.status !== 'committed') {
        return res.status(400).json({ success: false, message: 'This import was never committed, or has already been undone.' });
    }
    if (!importSession.expiresAt || importSession.expiresAt.getTime() < Date.now()) {
        return res.status(400).json({ success: false, message: 'The 30-minute undo window for this import has passed.' });
    }

    const medicines = await Medicine.find({ importSessionId: importSession._id }).select('_id').lean();
    const medicineIds = medicines.map((m) => m._id);

    // Never cascades to orders. A medicine sold in the undo window keeps its
    // order intact and is reported back rather than removed out from under it.
    const ordersWithTheseMedicines = await Order.find({ 'items.medicineId': { $in: medicineIds } })
        .select('items.medicineId')
        .lean();
    const soldMedicineIds = new Set(
        ordersWithTheseMedicines.flatMap((o) => (o.items || []).map((i) => String(i.medicineId)))
    );
    const toDelete = medicineIds.filter((id) => !soldMedicineIds.has(String(id)));
    const skippedSold = medicineIds.length - toDelete.length;

    const dbSession = await mongoose.startSession();
    try {
        await dbSession.withTransaction(async () => {
            await MedicineBatch.deleteMany({ medicineId: { $in: toDelete } }, { session: dbSession });
            await Medicine.deleteMany({ _id: { $in: toDelete } }, { session: dbSession });
            importSession.status = 'cancelled';
            await importSession.save({ session: dbSession });
        });
    } catch (error) {
        console.error('Bulk import undo error:', error);
        return res.status(500).json({ success: false, message: 'Failed to undo the import.' });
    } finally {
        await dbSession.endSession();
    }

    res.json({ success: true, data: { undone: toDelete.length, skipped_sold: skippedSold } });
});

/**
 * @swagger
 * /api/import/nudge-dismiss:
 *   patch:
 *     summary: Permanently dismiss the "Import your inventory" onboarding banner
 *     tags: [BulkImport]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Dismissed }
 */
router.patch('/nudge-dismiss', async (req, res) => {
    try {
        await User.updateOne({ _id: req.user.id }, { $set: { importNudgeDismissed: true } });
        res.json({ success: true });
    } catch (error) {
        console.error('Bulk import nudge-dismiss error:', error);
        res.status(500).json({ success: false, message: 'Failed to save your preference.' });
    }
});

export default router;

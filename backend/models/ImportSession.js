import mongoose from 'mongoose';

/**
 * A pending bulk-import upload (Batch G1) — the parsed file plus its
 * three-tier catalogue match results, held here until the pharmacist reviews
 * and confirms. No Medicine or MedicineBatch record is created from this
 * collection; that only happens in Batch G2, when `status` moves from
 * 'pending_review' to 'committed'. Until then this is the only new write
 * this feature makes — everything else (Medicine, MasterMedicine, ...)
 * stays read-only.
 *
 * Rows are embedded rather than a separate collection because they are never
 * queried independently of their session and never outlive it — the whole
 * document is either committed (G2) or discarded (cancelled / the 24h sweep
 * in utils/importSessionCleanup.js). At the stated cap of 20,000 rows this
 * stays well inside the 16MB document limit.
 */
const importRowSchema = new mongoose.Schema({
    rowIndex: { type: Number, required: true },

    // Exactly as they appeared in the uploaded file — never reformatted, so
    // the review UI and, later, G2's import can both show the pharmacist
    // precisely what their old system exported.
    rawName: { type: String, default: '', trim: true },
    rawPrice: { type: String, default: '' },
    rawStock: { type: String, default: '' },
    rawBatch: { type: String, default: '' },
    rawExpiry: { type: String, default: '' },

    matchTier: {
        type: String,
        enum: ['exact', 'normalized', 'fuzzy', 'none'],
        required: true,
    },
    matchedMasterId: { type: mongoose.Schema.Types.ObjectId, ref: 'MasterMedicine', default: null },
    // Levenshtein edit distance for a fuzzy match; null for every other tier
    // (an exact or normalized match has nothing to score — it either matched
    // or it didn't).
    matchScore: { type: Number, default: null },
    matchedName: { type: String, default: null },

    reviewStatus: {
        type: String,
        enum: ['auto', 'pending', 'approved', 'rejected', 'custom'],
        required: true,
    },

    // Advisory only in this batch — never blocks anything here. G2 is where
    // 'probable' actually gets skipped by default at commit time.
    duplicateFlag: {
        type: String,
        enum: ['probable', 'new_batch', 'possible', null],
        default: null,
    },
}, { _id: false });

const importSessionSchema = new mongoose.Schema({
    pharmacistId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
        type: String,
        enum: ['pending_review', 'committed', 'cancelled'],
        default: 'pending_review',
    },
    filename: { type: String, required: true },
    uploadedAt: { type: Date, default: Date.now },
    // Batch G1: the review window before commit — not otherwise enforced
    // (utils/importSessionCleanup.js sweeps on uploadedAt, not this), so a
    // session already open in the review UI keeps working right up to the
    // moment the sweep removes it.
    // Batch G2 repurposes this SAME field for the undo window: on commit it
    // is overwritten to committedAt + 30 minutes, and DELETE
    // /:sessionId/committed checks against that value. A session is never in
    // both windows at once — status is 'pending_review' for the first,
    // 'committed' for the second — so one field can serve both without
    // ambiguity.
    expiresAt: { type: Date, required: true },

    columnMap: {
        name: { type: String, default: null },
        price: { type: String, default: null },
        stock: { type: String, default: null },
        batch: { type: String, default: null },
        expiry: { type: String, default: null },
    },

    rows: { type: [importRowSchema], default: [] },

    // ─── Batch G2 — set only once commit runs ────────────────────────────────
    committedAt: { type: Date, default: null },
    commitSummary: {
        created: { type: Number, default: 0 },
        skipped: { type: Number, default: 0 },
        errors: { type: Number, default: 0 },
    },
}, { timestamps: true });

importSessionSchema.index({ pharmacistId: 1, status: 1 });
// The cleanup sweep's own query — status + an inequality on uploadedAt.
importSessionSchema.index({ status: 1, uploadedAt: 1 });

const ImportSession = mongoose.model('ImportSession', importSessionSchema);

export default ImportSession;

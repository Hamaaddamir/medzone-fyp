import mongoose from 'mongoose';

/**
 * Shared master CATALOGUE of Pakistani medicines — reference data, not stock.
 *
 * This collection is seeded once by an admin (scripts/seedMasterMedicines.js)
 * and is read-only to everyone else. It never holds a quantity, is never
 * decremented by a sale, and belongs to no pharmacy. A pharmacist searches it
 * and COPIES a row into their own `Medicine` document; their edits stay on
 * that copy and must never write back here.
 *
 * Pricing semantics — the one thing that is easy to get wrong:
 * `pricePerStrip` is the price of ONE STRIP (or one bottle / one vial), NOT
 * the price of the whole carton. `Disprin 10x10's` and `Disprin 60x10's` are
 * both Rs 27 in the source data, and 368 brand pairs repeat that pattern.
 * `pricePerUnit` is already derived as `pricePerStrip / unitsPerStrip`.
 * Never multiply by `stripsPerPack` to build a "pack price" — there isn't one.
 */
const masterMedicineSchema = new mongoose.Schema({
    // ─── Identity ────────────────────────────────────────────────────────────
    externalId: {
        type: String,
        required: true,
        unique: true,
        trim: true,
    },
    name: {
        type: String,
        required: true,
        trim: true,
    },
    // Pre-normalised lowercase form of `name` supplied by the dataset
    // ("acylex acyclovir 200mg 5ml 60 ml suspension"). Queried with a
    // case-SENSITIVE anchored regex so the index below can actually serve it —
    // a case-insensitive regex cannot use an index, collation or not.
    searchName: {
        type: String,
        required: true,
        trim: true,
    },

    // ─── Classification (sparse by design — see README_DATASET.md) ───────────
    genericName: { type: String, default: null, trim: true },
    drugClass: { type: String, default: null, trim: true },
    manufacturer: { type: String, default: 'Unknown', trim: true },
    strength: { type: String, default: '', trim: true },
    category: { type: String, default: 'Unclassified', trim: true },
    dosageForm: { type: String, default: '', trim: true },

    // Lowercase mirrors of the two other searchable fields. The dataset ships
    // `searchName` already normalised but not these, and an index-backed prefix
    // search needs a case-normalised column to anchor against. Derived at seed
    // time; carries no information of its own.
    genericNameSearch: { type: String, default: null, trim: true },
    manufacturerSearch: { type: String, default: null, trim: true },

    // ─── Pack structure (feeds feature #3, Loose + Strip) ────────────────────
    packSize: { type: String, default: '', trim: true },
    packagingType: { type: String, default: 'single_or_unknown', trim: true },
    stripsPerPack: { type: Number, default: 1, min: 0 },
    unitsPerStrip: { type: Number, default: 1, min: 0 },
    volumeMl: { type: Number, default: null },
    weightG: { type: Number, default: null },

    // ─── Pricing (2025 snapshot — editable defaults, not authority) ──────────
    pricePerStrip: { type: Number, default: 0, min: 0 },
    pricePerUnit: { type: Number, default: 0, min: 0 },
    suggestedLoosePrice: { type: Number, default: 0, min: 0 },
    sellableLoose: { type: Boolean, default: false },

    // ─── Safety flags ────────────────────────────────────────────────────────
    // On a `needsReview` row this is a DEFAULT, not a finding. Cashiers run the
    // POS and customers order online — neither involves a pharmacist reviewing
    // the sale, so for those channels this flag is the only gate there is.
    prescriptionRequired: { type: Boolean, default: false },
    // The source is a retail catalogue and under-represents narcotics; a
    // pharmacist must be able to set this themselves on their own copy.
    isControlledDrug: { type: Boolean, default: false },

    // ─── Provenance / quality ────────────────────────────────────────────────
    barcode: { type: String, default: null, trim: true },
    classificationSource: {
        generic: { type: String, default: null },
        category: { type: String, default: null },
        prescription: { type: String, default: null },
    },
    // True when neither a generic name nor a drug class could be determined —
    // i.e. the dataset cannot say what the drug actually is. ~76% of rows.
    // Guessing a salt name in a dispensing system is unsafe, so the gap is
    // closed operationally: the pharmacist confirms it on the ~500 medicines
    // they actually stock, at the moment they add one.
    needsReview: { type: Boolean, default: false },
    priceSuspect: { type: Boolean, default: false },
    packagingConfident: { type: Boolean, default: true },
    // The pack structure was derived from the pack size rather than stated
    // outright — kept apart from `packagingConfident`, which says the derived
    // answer is unreliable.
    packagingInferred: { type: Boolean, default: false },
    // The dataset gave no usable strength, so the pharmacist has to read it off
    // the pack. Surfaced on the Add to My Inventory form.
    strengthAmbiguous: { type: Boolean, default: false },
    // Flagged for a check against the DRAP register; advisory only, nothing in
    // the app gates on it yet.
    needsDrapCheck: { type: Boolean, default: false },
    dataQuality: { type: String, default: 'B', trim: true },
    sourceUrl: { type: String, default: '', trim: true },

    // ─── DRAP (Drug Regulatory Authority of Pakistan) ────────────────────────
    // Filled by scripts/applyDrapEnrichment.js from a matched DRAP register
    // entry. `drapVerified` means the brand, company and composition were
    // matched against the official register — it is the difference between a
    // salt name scraped from a retail listing and one the regulator confirms.
    drapRegistrationNumber: { type: String, default: null, trim: true },
    drapVerified: { type: Boolean, default: false },
    // e.g. "Provisionally Active" — the registration's standing on the
    // register at the time it was matched, kept as provenance.
    drapRegistrationStatus: { type: String, default: null, trim: true },
    // Every GTIN the register lists for this product. `barcode` above holds
    // the first of them as the primary code; the rest are kept here because a
    // pack can legitimately carry more than one, and a scan may present any.
    // Note these are NOT unique across the catalogue: one GTIN is often
    // shared by several pack sizes of the same brand.
    drapGtins: { type: [String], default: [] },

    // ─── Catalogue lifecycle ─────────────────────────────────────────────────
    // A record dropped by a later, cleaner dataset is archived, never deleted:
    // a pharmacy may already have copied it into inventory, and that Medicine
    // keeps its `masterId` pointing here. Archiving hides the row from
    // catalogue search while leaving every existing reference resolvable.
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
}, {
    timestamps: true,
});

// externalId's own `unique: true` above already creates its index — this is
// the traceability key the seed script upserts on and every copied Medicine
// keeps. (A second explicit .index() call here previously duplicated it.)

// Prefix search. Anchored case-sensitive regex against these lowercase fields
// uses the index instead of scanning all 18,706 documents.
masterMedicineSchema.index({ searchName: 1 });
masterMedicineSchema.index({ genericNameSearch: 1 });
masterMedicineSchema.index({ manufacturerSearch: 1 });

// Catalogue filter dropdowns.
masterMedicineSchema.index({ category: 1, dosageForm: 1 });

const MasterMedicine = mongoose.model('MasterMedicine', masterMedicineSchema);

export default MasterMedicine;

import mongoose from 'mongoose';

const medicineSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, 'Medicine name is required'],
        trim: true,
    },
    price: {
        type: Number,
        required: [true, 'Price is required'],
        min: [0, 'Price cannot be negative'],
    },
    stockQuantity: {
        type: Number,
        required: [true, 'Stock quantity is required'],
        min: [0, 'Stock cannot be negative'],
        // Units on a shelf are countable. Without this a pharmacist could store
        // 4.5, and the routes only coerce with Number() — the floor and the
        // atomic $gte guard both accepted a fraction happily.
        validate: {
            validator: Number.isInteger,
            message: 'Stock must be a whole number',
        },
        default: 0,
    },
    prescriptionRequired: {
        type: Boolean,
        default: false,
    },
    category: {
        type: String,
        required: [true, 'Category is required'],
        enum: ['Pain Relief', 'Antibiotics', 'Vitamins', 'First Aid', 'Diabetes', 'Heart', 'Digestive', 'Respiratory', 'Other'],
    },
    expiryDate: {
        type: Date,
        required: [true, 'Expiry date is required'],
    },
    batchNumber: {
        type: String,
        trim: true,
    },
    image: {
        type: String,
        default: '',
    },
    description: {
        type: String,
        default: '',
    },
    isEmergency: {
        type: Boolean,
        default: false,
    },
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },

    // ─── Master catalogue link (feature #1) ──────────────────────────────────
    // Null on every record created before the catalogue existed, and on
    // anything added through the manual "Add Medicine" path. Nothing below is
    // required and everything has a default, so existing documents stay valid
    // and untouched — there is no migration.
    masterId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MasterMedicine',
        default: null,
    },
    externalId: {
        type: String,
        default: null,
        trim: true,
    },

    // Copied from the catalogue as editable defaults. `genericName` and
    // `manufacturer` are already selected by the POS (routes/cashier.js) but
    // were never defined on this schema, so both came back undefined there.
    genericName: { type: String, default: '', trim: true },
    drugClass: { type: String, default: '', trim: true },
    manufacturer: { type: String, default: '', trim: true },
    strength: { type: String, default: '', trim: true },
    dosageForm: { type: String, default: '', trim: true },
    packagingType: { type: String, default: '', trim: true },

    // The catalogue's own fine-grained category (44 values, e.g. "Painkiller /
    // Anti-inflammatory"). `category` above keeps its 9-value enum because the
    // customer storefront filters on it; utils/categoryMap.js maps one to the
    // other on copy. Analytics that want the detail read this field.
    catalogueCategory: { type: String, default: '', trim: true },

    // ─── Loose + Strip (Batch A — POS quantity management) ───────────────────
    // Two tiers only: Strip and Loose. There is no third "Pack" tier — a whole
    // box is just N strips, not a separate sellable unit.
    //
    // `stockQuantity` above is kept as a SYNCED MIRROR of
    // stockInStrips*unitsPerStrip + stockLoose, written in the same update
    // every time the in-person POS (routes/cashier.js /sale) or this medicine's
    // own create/update route touches stock. It is not deprecated: the
    // storefront, online-order deduction (routes/order.js), the CEO dashboards
    // and every low-stock alert still read it directly and are unchanged by
    // this batch — keeping it in sync is what lets all of that keep working
    // with zero code touched there. `totalBaseUnits` below is the same number
    // exposed as a computed virtual for any NEW code (the receipt, future
    // batches) that wants it without re-deriving the arithmetic inline.
    //
    // Every Medicine document created before this batch has stockInStrips: 0,
    // stockLoose: 0 (schema defaults) with its real count sitting only in
    // stockQuantity — see scripts/migrateLooseStripStock.js, which backfills
    // stockInStrips = stockQuantity (and stripPrice = price where unset) for
    // exactly those untouched documents, one time, idempotently.
    unitsPerStrip: { type: Number, default: 1, min: 1 },
    stockInStrips: { type: Number, default: 0, min: 0 },
    stockLoose: { type: Number, default: 0, min: 0 },
    stripPrice: { type: Number, default: null, min: 0 },
    loosePrice: { type: Number, default: null, min: 0 },
    sellableLoose: { type: Boolean, default: false },

    // What the pharmacy paid per unit, for the profit-analytics feature this
    // schema is prepping for (#4/#5 — logic is out of scope, the field isn't).
    // Not in the brief's §3 field list, but §4.D's own POST /medicines/from-master
    // contract names "purchase cost" as part of the request body; without a
    // field to hold it, that input would be silently discarded.
    purchaseCost: { type: Number, default: null, min: 0 },

    // ─── Compliance / operations ─────────────────────────────────────────────
    isControlledDrug: { type: Boolean, default: false },
    rackLocation: { type: String, default: '', trim: true },

    // Set true once the pharmacist has confirmed generic name, category and
    // prescription status on a record copied from an unverified catalogue row.
    verifiedByPharmacist: { type: Boolean, default: false },
    // Whether the master row this was copied from was flagged `needsReview`.
    // Stored rather than joined so the POS can show its "unverified" marker
    // without a lookup into the catalogue on every sale.
    masterNeedsReview: { type: Boolean, default: false },
}, {
    timestamps: true,
    // totalBaseUnits below is read through the API (receipt, low-stock UI), so
    // it needs to actually appear in both serialisation shapes — a virtual is
    // invisible in either by default.
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
});

// Display/low-stock convenience only — NOT a third stock field. The two real
// numbers stockInStrips and stockLoose remain what every write touches; this
// just adds them up in the one unit they share (loose units) so a caller
// doesn't have to re-multiply by unitsPerStrip inline every time. Kept in
// step with stockQuantity by construction, since both are the same formula.
medicineSchema.virtual('totalBaseUnits').get(function () {
    return (this.stockInStrips || 0) * (this.unitsPerStrip || 1) + (this.stockLoose || 0);
});

// Index for faster queries
medicineSchema.index({ pharmacistId: 1 });
medicineSchema.index({ category: 1 });

// The public catalogue searches by name with an unanchored case-insensitive
// regex (routes/medicine.js /search, /compare/:name, /best-deals), which was a
// full collection scan on every anonymous request.
medicineSchema.index({ name: 1 });

// customerExpiryCutoff() filters EVERY public medicine query, so this is part of
// the same hot path rather than a reporting index.
medicineSchema.index({ expiryDate: 1 });

// The CEO dashboard's low-stock count per branch.
medicineSchema.index({ pharmacistId: 1, stockQuantity: 1 });

// POST /medicines/from-master refuses to add the same catalogue row twice to
// one pharmacy. A partial index, not `sparse` — sparse only excludes a
// document where the field is entirely ABSENT, and every pre-catalogue record
// has masterId explicitly set to `null` (its schema default), which sparse
// still indexes. That collided across every existing medicine for the same
// pharmacist the first time this was tried as `sparse: true` + `unique: true`.
// The partialFilterExpression below matches only a real ObjectId, so old data
// (masterId: null) can't collide, while `unique` still makes the no-duplicate
// rule an atomic DB guarantee rather than just an app-level check-then-insert
// (which would race under a double-click or two open tabs). MongoDB partial
// indexes don't support $ne/$not, which is why this is $type rather than the
// more obvious `{ $exists: true, $ne: null }`.
medicineSchema.index(
    { pharmacistId: 1, masterId: 1 },
    { unique: true, partialFilterExpression: { masterId: { $type: 'objectId' } } }
);

const Medicine = mongoose.model('Medicine', medicineSchema);

export default Medicine;

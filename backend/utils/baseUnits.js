/**
 * Base-unit derivation (Batch F1), shared by the migration and both add
 * routes so the two can never drift apart.
 *
 * The mapping is read off the 10,001-record catalogue rather than invented.
 * `packagingType` adds nothing — Syrup, Drops and Topical are all
 * "liquid_or_tube" — so the dosage form carries it, except for injections
 * where the pack size text is what separates an ampoule from a vial.
 */

export const BASE_UNITS = ['Tablet', 'Capsule', 'Bottle', 'Ampoule', 'Sachet', 'Vial', 'Tube', 'Unit'];

export const DOSAGE_FORM_TO_BASE_UNIT = {
    Tablet: 'Tablet',
    Capsule: 'Capsule',
    Syrup: 'Bottle',        // 1,917 rows, all liquid_or_tube, sized in ml
    Drops: 'Bottle',        // 288 rows, same
    Topical: 'Tube',        // 237 rows, liquid_or_tube but sized in GRAMS
    Sachet: 'Sachet',
    Inhalation: 'Unit',     // the enum has no inhaler
    Suppository: 'Unit',    // nor a suppository
};

/** Injections split on the pack size text: "10 Ampx1ml" vs "5 Vial". */
export function injectionBaseUnit(packSize) {
    const text = String(packSize || '').toLowerCase();
    if (/\bamp/.test(text)) return 'Ampoule';                   // 14.3% of injections
    if (/\bvial/.test(text)) return 'Vial';                     // 82.9%
    if (/\bpfs\b|pre.?fill|syringe/.test(text)) return 'Unit';  // 2.0%, no enum value
    return 'Vial';                                              // 0.9% unmarked
}

/**
 * The base unit for a dosage form, or null when the form says nothing.
 * Callers that must produce a value (the create routes) fall back to 'Unit'.
 */
export function baseUnitFromDosageForm(dosageForm, packSize) {
    const form = String(dosageForm || '').trim();
    if (!form) return null;
    if (form === 'Injection') return injectionBaseUnit(packSize);
    return DOSAGE_FORM_TO_BASE_UNIT[form] || null;
}

/**
 * Never returns null. Used by POST /medicines and POST /medicines/from-master
 * so a medicine can always be saved even when the form has not sent a base
 * unit — 'Unit' is honest about knowing nothing, and the pharmacist can
 * correct it. Without this the create routes would reject every medicine the
 * moment `baseUnit` became required.
 */
export function deriveBaseUnit({ baseUnit, dosageForm, packSize } = {}) {
    const explicit = String(baseUnit || '').trim();
    if (BASE_UNITS.includes(explicit)) return explicit;
    return baseUnitFromDosageForm(dosageForm, packSize) || 'Unit';
}

const positive = (...candidates) => {
    for (const value of candidates) {
        const n = Number(value);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
};

/**
 * The pack levels implied by the legacy strip/loose fields: always a base
 * level, plus a Strip level only when a strip actually holds more than one.
 * No Box level — nothing in existing data describes one, so it stays manual.
 */
export function buildPackLevelsFromLegacy({ baseUnit, unitsPerStrip, price, stripPrice, loosePrice } = {}) {
    const units = Math.max(1, Number(unitsPerStrip) || 1);
    const levels = [{
        unitName: baseUnit,
        factorFromBase: 1,
        // What one base unit sells for. With no strip, the single price field
        // IS the price of one.
        price: positive(loosePrice, units === 1 ? stripPrice : null, units === 1 ? price : null),
        isPurchaseUnit: false,
        isSellingUnit: true,
    }];
    if (units > 1) {
        levels.push({
            unitName: 'Strip',
            factorFromBase: units,
            price: positive(stripPrice, price),
            isPurchaseUnit: true,
            isSellingUnit: true,
        });
    }
    return levels;
}

/**
 * Normalise pack levels submitted by a form. Returns null when nothing usable
 * was sent, so the caller can fall back to the legacy-derived shape. Shape
 * errors are left to the schema's own validation, which is the single place
 * the anchor rule is enforced.
 */
export function parsePackLevels(raw) {
    let list = raw;
    if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch { return null; }
    }
    if (!Array.isArray(list) || list.length === 0) return null;

    const levels = list
        .map((l) => ({
            unitName: String(l?.unitName || '').trim(),
            factorFromBase: Number(l?.factorFromBase),
            price: Number(l?.price),
            isPurchaseUnit: l?.isPurchaseUnit === true || l?.isPurchaseUnit === 'true',
            isSellingUnit: !(l?.isSellingUnit === false || l?.isSellingUnit === 'false'),
        }))
        .filter((l) => l.unitName
            && Number.isFinite(l.factorFromBase) && l.factorFromBase >= 1
            && Number.isFinite(l.price) && l.price >= 0);

    if (levels.length === 0) return null;
    return levels.sort((a, b) => a.factorFromBase - b.factorFromBase);
}

/** Stock in base units, from whichever unit the pharmacist counted in. */
export function toBaseUnits(quantity, factorFromBase) {
    const q = Number(quantity) || 0;
    const f = Math.max(1, Number(factorFromBase) || 1);
    return Math.max(0, Math.round(q * f));
}

/**
 * Batch F2 — the sellable levels for a medicine, whether or not it has ever
 * been through the F1 migration.
 *
 * A medicine with real `packLevels` (migrated, or created through the new Add
 * form) returns them as-is. One without (only Suprax, deliberately left
 * unmigrated — see migrateToBaseUnits.js) gets the same base+Strip shape the
 * migration itself would have produced, computed fresh rather than stored.
 * This is what lets the sale/adjustment endpoints and the POS unit dropdown
 * treat every medicine identically, regardless of migration status.
 */
export function effectivePackLevels(medicine) {
    if (Array.isArray(medicine?.packLevels) && medicine.packLevels.length > 0) {
        return medicine.packLevels;
    }
    const baseUnit = deriveBaseUnit({
        baseUnit: medicine?.baseUnit,
        dosageForm: medicine?.dosageForm,
        packSize: medicine?.packSize,
    });
    return buildPackLevelsFromLegacy({
        baseUnit,
        unitsPerStrip: medicine?.unitsPerStrip,
        price: medicine?.price,
        stripPrice: medicine?.stripPrice,
        loosePrice: medicine?.loosePrice,
    });
}

/** A named selling level off a medicine's (possibly synthesised) pack levels. */
export function findSellingLevel(medicine, unitName) {
    const name = String(unitName || '').trim();
    if (!name) return null;
    return effectivePackLevels(medicine).find((l) => l.unitName === name && l.isSellingUnit !== false) || null;
}

/**
 * The atomic filter+pipeline for a base-unit stock deduction — the F2
 * replacement for stripLooseConversion.js's buildStripLooseMongoUpdate.
 *
 * One `findOneAndUpdate` still does the whole job: the filter re-derives
 * "is there enough?" from the document's OWN current `stockInBase`, so two
 * concurrent sales can never both succeed against the same units. The
 * pipeline then dual-writes the legacy strip/loose/quantity fields in the
 * SAME operation, in a second $set stage that reads the just-written
 * stockInBase — every existing reader of stockInStrips/stockLoose/
 * stockQuantity (the storefront, CEO dashboards, low-stock alerts) keeps
 * seeing a correct number without a second write and without F3's cutover.
 */
export function buildBaseUnitMongoUpdate(wantedBaseUnits) {
    const wanted = Math.max(0, Math.floor(Number(wantedBaseUnits) || 0));
    const filterExpr = { $gte: [{ $ifNull: ['$stockInBase', 0] }, wanted] };
    const updatePipeline = [
        { $set: { stockInBase: { $subtract: [{ $ifNull: ['$stockInBase', 0] }, wanted] } } },
        { $set: {
            stockInStrips: { $floor: { $divide: ['$stockInBase', { $ifNull: ['$unitsPerStrip', 1] }] } },
            stockLoose: { $mod: ['$stockInBase', { $ifNull: ['$unitsPerStrip', 1] }] },
            stockQuantity: '$stockInBase',
        } },
    ];
    return { filterExpr, updatePipeline, wanted };
}

/**
 * Backfills `stockInBase` from the legacy strip/loose fields for any medicine
 * where the two have drifted apart — chiefly a medicine F1 could not derive a
 * base unit for (Suprax), or one added since without going through the base-
 * unit form. Only ever reads legacy -> writes stockInBase: once a record is in
 * sync, every write path in this file derives legacy FROM stockInBase instead,
 * so the two cannot drift back apart on their own.
 *
 * Idempotent and cheap to call unconditionally — the $expr in the filter only
 * matches rows that are actually out of sync, so a record already in step
 * costs one no-op query. Call this immediately before any base-unit deduction
 * or receipt, exactly where normalizeLegacyStock() already runs, and after it
 * (that one repairs stockInStrips/stockLoose from pre-strip-era stockQuantity
 * first, which this then has correct inputs to derive from).
 */
export async function syncBaseStockFromLegacy(MedicineModel, medicineIds, session) {
    if (!medicineIds?.length) return { modifiedCount: 0 };
    const legacyTotalExpr = {
        $add: [
            { $multiply: [{ $ifNull: ['$stockInStrips', 0] }, { $ifNull: ['$unitsPerStrip', 1] }] },
            { $ifNull: ['$stockLoose', 0] },
        ],
    };
    return MedicineModel.updateMany(
        {
            _id: { $in: medicineIds },
            $expr: { $ne: [{ $ifNull: ['$stockInBase', 0] }, legacyTotalExpr] },
        },
        [{ $set: { stockInBase: legacyTotalExpr } }],
        session ? { session } : {}
    );
}

/** The legacy strip/loose/quantity mirror of a base-unit stock figure. */
export function deriveLegacyFromBase(stockInBase, unitsPerStrip) {
    const base = Math.max(0, Math.floor(Number(stockInBase) || 0));
    const units = Math.max(1, Number(unitsPerStrip) || 1);
    return {
        stockInStrips: Math.floor(base / units),
        stockLoose: base % units,
        stockQuantity: base,
    };
}

/** Box -> Boxes, Strip -> Strips, Bottle -> Bottles, Ampoule -> Ampoules. */
function pluralize(unitName, count) {
    if (count === 1) return unitName;
    if (/[xsz]$|[cs]h$/i.test(unitName)) return `${unitName}es`;
    if (/[^aeiou]y$/i.test(unitName)) return `${unitName.slice(0, -1)}ies`;
    return `${unitName}s`;
}

/**
 * The clearest combination of a stock figure a pharmacist would actually say
 * out loud — largest unit first, computed fresh from stockInBase and
 * packLevels every time so it can never drift the way a stored second figure
 * could. Used everywhere stock currently shows as strips-and-loose: the
 * medicine list, the POS grid, low-stock alerts.
 *
 *   300 base units, Box(60)/Strip(10)/Tablet(1) -> "5 Boxes"
 *   48  base units, same medicine                -> "4 Strips + 8 Tablets"
 *   39  base units, Bottle-only medicine          -> "39 Bottles"
 */
export function formatStock(stockInBase, packLevels) {
    const total = Math.max(0, Math.floor(Number(stockInBase) || 0));
    const levels = Array.isArray(packLevels) && packLevels.length > 0
        ? [...packLevels].sort((a, b) => b.factorFromBase - a.factorFromBase)
        : [{ unitName: 'Unit', factorFromBase: 1 }];

    let remaining = total;
    const parts = [];
    for (const level of levels) {
        const factor = Math.max(1, Number(level.factorFromBase) || 1);
        const count = Math.floor(remaining / factor);
        if (count > 0) {
            parts.push(`${count} ${pluralize(level.unitName, count)}`);
            remaining -= count * factor;
        }
    }
    if (parts.length === 0) {
        const smallest = levels[levels.length - 1];
        return `0 ${pluralize(smallest.unitName, 0)}`;
    }
    return parts.join(' + ');
}

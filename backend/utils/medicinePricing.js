/**
 * Effective strip/loose prices and stock for a medicine.
 *
 * Every medicine is now sellable by strip AND by loose unit — `sellableLoose`
 * is no longer read as a gate anywhere. The field stays on the model and on
 * existing records for backward compatibility, but nothing decides anything
 * from it.
 *
 * That makes these fallbacks load-bearing rather than cosmetic. Most records
 * predate the strip/loose fields and carry no `loosePrice` at all; without a
 * fallback the POS and the storefront would offer a loose tablet at Rs 0 and
 * sell it for nothing. The rules:
 *
 *   stripPrice  → `stripPrice` when it is a real positive number, else the
 *                 legacy `price`, which is what that medicine has always sold
 *                 for.
 *   loosePrice  → `loosePrice` when set, else ceil(stripPrice / unitsPerStrip).
 *                 Rounded UP, because selling a tablet for less than its share
 *                 of a strip loses money on every single one. For the common
 *                 legacy record (unitsPerStrip = 1) this lands on the strip
 *                 price itself, which is correct: one "strip" IS one unit.
 *
 * The base for the loose calculation is the EFFECTIVE strip price, not the raw
 * `price` column. On a migrated record those differ — e.g. price 10.30 (per
 * unit) with stripPrice 103.00 and 10 per strip. Dividing the per-unit price
 * again would price a tablet at Rs 2 instead of Rs 11.
 *
 * medzone-fyp/src/utils/medicinePricing.js mirrors this file exactly. Keep the
 * two in step — the frontend shows the customer a price, this copy is the one
 * that charges them.
 */

/** At least 1, so nothing here can ever divide by zero. */
export function effectiveUnitsPerStrip(medicine) {
    const units = Number(medicine?.unitsPerStrip);
    return Number.isFinite(units) && units >= 1 ? Math.floor(units) : 1;
}

export function effectiveStripPrice(medicine) {
    const strip = Number(medicine?.stripPrice);
    if (Number.isFinite(strip) && strip > 0) return strip;
    const legacy = Number(medicine?.price);
    return Number.isFinite(legacy) && legacy > 0 ? legacy : 0;
}

export function effectiveLoosePrice(medicine) {
    const loose = Number(medicine?.loosePrice);
    if (Number.isFinite(loose) && loose > 0) return loose;
    const strip = effectiveStripPrice(medicine);
    if (strip <= 0) return 0;
    return Math.ceil(strip / effectiveUnitsPerStrip(medicine));
}

/**
 * Strips and loose units on the shelf, with the pre-strip-era fallback.
 *
 * A medicine added before the strip/loose fields existed has both of them at
 * 0 while its real stock sits in the legacy `stockQuantity`. Read literally
 * that is "nothing in stock", which would make every such medicine unsellable
 * the moment the loose input stopped being hidden. Those records have
 * unitsPerStrip = 1, so one strip IS one unit and reading stockQuantity as the
 * strip count is exact, not an approximation.
 *
 * Deliberately NOT applied when stockLoose is non-zero: a current medicine
 * sold down to loose-only units legitimately has stockInStrips = 0, and must
 * not have its loose remainder reinterpreted as whole strips.
 */
export function effectiveStock(medicine) {
    const strips = Number(medicine?.stockInStrips) || 0;
    const loose = Number(medicine?.stockLoose) || 0;
    const legacyTotal = Number(medicine?.stockQuantity) || 0;

    if (strips === 0 && loose === 0 && legacyTotal > 0) {
        // Only safe to call the legacy total a STRIP count when a strip is one
        // unit. A record with, say, 10 units per strip and 100 in stockQuantity
        // holds 100 units, not 100 strips — reading it as strips would invent
        // 900 units of stock that do not exist. In that case the total is
        // counted as loose units instead, which is conservative and keeps
        // stockQuantity = strips x unitsPerStrip + loose true either way.
        return effectiveUnitsPerStrip(medicine) === 1
            ? { stockInStrips: legacyTotal, stockLoose: 0, isLegacy: true }
            : { stockInStrips: 0, stockLoose: legacyTotal, isLegacy: true };
    }
    return { stockInStrips: strips, stockLoose: loose, isLegacy: false };
}

/** Total loose units a strip/loose request adds up to. */
export function totalBaseUnits(medicine, stripQty, looseQty) {
    return (Number(stripQty) || 0) * effectiveUnitsPerStrip(medicine) + (Number(looseQty) || 0);
}

/** What a strip/loose line costs, rounded to paisa. */
export function lineTotal(medicine, stripQty, looseQty) {
    const total =
        (Number(stripQty) || 0) * effectiveStripPrice(medicine) +
        (Number(looseQty) || 0) * effectiveLoosePrice(medicine);
    return Math.round(total * 100) / 100;
}

/**
 * Bring pre-strip-era records into the strip/loose shape, in place.
 *
 * `effectiveStock` above solves this for READS, but the atomic deduction in
 * routes/cashier.js and routes/order.js runs as a MongoDB pipeline that reads
 * `$stockInStrips`/`$stockLoose` straight off the document — it cannot consult
 * a JS fallback. A legacy record would therefore look like "0 strips, 0 loose"
 * to the filter and every sale of it would be refused for insufficient stock.
 *
 * So the records are repaired rather than worked around: same rule as
 * `effectiveStock`, written once, after which the medicine is an ordinary
 * strip/loose record forever. Idempotent — the filter only matches rows that
 * still need it, so re-running costs one no-op query.
 *
 * Call it immediately before a deduction, scoped to the ids in that basket.
 */
export async function normalizeLegacyStock(MedicineModel, medicineIds, session) {
    if (!medicineIds?.length) return { modifiedCount: 0 };
    const isSingleUnit = { $eq: [{ $ifNull: ['$unitsPerStrip', 1] }, 1] };
    return MedicineModel.updateMany(
        {
            _id: { $in: medicineIds },
            stockInStrips: 0,
            stockLoose: 0,
            stockQuantity: { $gt: 0 },
        },
        [{
            $set: {
                unitsPerStrip: { $max: [1, { $ifNull: ['$unitsPerStrip', 1] }] },
                stockInStrips: { $cond: [isSingleUnit, '$stockQuantity', 0] },
                stockLoose: { $cond: [isSingleUnit, 0, '$stockQuantity'] },
            },
        }],
        session ? { session } : {}
    );
}

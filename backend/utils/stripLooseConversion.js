/**
 * Batch A — Loose + Strip auto-conversion.
 *
 * Two tiers only: Strip and Loose. If a cashier asks for more loose units
 * than are currently broken out, this breaks whole strips to cover the
 * shortfall before refusing the sale — a real pharmacy counter does the same
 * thing by hand. There is no third "Pack" tier: a box is just N strips.
 *
 * This is the AUTHORITATIVE version, used by routes/cashier.js at the moment
 * stock is actually deducted. medzone-fyp/src/utils/stripLooseConversion.js
 * mirrors this exact algorithm for the POS's optimistic frontend check (so
 * the cashier sees the toast/block before submitting) — that copy is UX only
 * and is never trusted for the real deduction.
 *
 * Worked example (from the Batch A spec): unitsPerStrip=10, stockInStrips=5,
 * stockLoose=3, cashier sells stripQty=2 + looseQty=5.
 *   loose(3) < looseQty(5) → shortfall=2 → stripsToBreak=ceil(2/10)=1
 *   strips: 5-1=4, loose: 3+10=13
 *   4 >= stripQty(2) ✓, 13 >= looseQty(5) ✓
 *   final: strips=4-2=2, loose=13-5=8, convertedStrips=1
 *
 * @param {object} params
 * @param {number} params.stockInStrips - current whole strips on the shelf
 * @param {number} params.stockLoose    - current loose units on the shelf
 * @param {number} params.unitsPerStrip - loose units per strip (>= 1)
 * @param {number} params.stripQty      - strips requested for this sale (>= 0)
 * @param {number} params.looseQty      - loose units requested for this sale (>= 0)
 * @returns {{ ok: true, finalStrips: number, finalLoose: number, convertedStrips: number }
 *          | { ok: false, availableStrips: number, availableLoose: number }}
 */
export function resolveStripLooseDeduction({ stockInStrips, stockLoose, unitsPerStrip, stripQty, looseQty }) {
    const units = Math.max(1, unitsPerStrip || 1);
    let strips = stockInStrips;
    let loose = stockLoose;
    let convertedStrips = 0;

    if (looseQty > loose) {
        const shortfall = looseQty - loose;
        convertedStrips = Math.ceil(shortfall / units);
        strips -= convertedStrips;
        loose += convertedStrips * units;
    }

    // `strips` can go negative here if there weren't enough whole strips to
    // break in the first place — that, and "not enough strips left over for
    // the direct strip-sale portion", are the same failure and both trip this
    // one check. Reported against the ORIGINAL numbers, not the intermediate
    // (post-conversion, pre-deduction) ones, since that's what a cashier can
    // actually see on the shelf.
    if (strips < stripQty || loose < looseQty) {
        return { ok: false, availableStrips: stockInStrips, availableLoose: stockLoose };
    }

    return {
        ok: true,
        finalStrips: strips - stripQty,
        finalLoose: loose - looseQty,
        convertedStrips,
    };
}

/**
 * Whole-unit, non-negative integer check for a strip/loose quantity field.
 * Zero is valid (a line can be all-strip or all-loose); only "not a whole
 * number" or "negative" are rejected here — "both zero" is caught separately
 * by the caller, since 0+0 is a valid *value* but not a valid *sale line*.
 */
export function isValidStripLooseQty(value) {
    return Number.isInteger(value) && value >= 0;
}

/**
 * The same algorithm as resolveStripLooseDeduction, expressed as MongoDB
 * aggregation expressions instead of JS, so the whole read-check-convert-
 * write happens as ONE atomic per-document operation — no separate read, no
 * window for a second sale to interleave. This is what routes/cashier.js
 * /sale actually runs; resolveStripLooseDeduction above stays the plain-JS
 * reference version, used for the frontend's optimistic check and by tests
 * that want to assert on the arithmetic without a database.
 *
 * `filterExpr` goes in the query half of findOneAndUpdate (would this
 * succeed?) and `updatePipeline` in the update half (make it so) — both
 * re-derive the same intermediate values from the CURRENT document via `$let`
 * so the two can never disagree, and both read stockInStrips/stockLoose/
 * unitsPerStrip only from `$$ROOT`-relative field paths, never from a value
 * fetched a moment earlier in JS.
 *
 * @param {number} stripQty  strips requested for this line (validated integer >= 0)
 * @param {number} looseQty  loose units requested for this line (validated integer >= 0)
 */
export function buildStripLooseMongoUpdate(stripQty, looseQty) {
    // Nested (not sibling) $let blocks — each can only see its own vars plus
    // the outer scope, but nesting works on every MongoDB version, whereas a
    // single $let with one var referencing another in the same `vars` object
    // needs MongoDB 5.0+. This trades a little verbosity for not caring which
    // server version is behind the connection string.
    const withDerived = (resultExpr) => ({
        $let: {
            vars: { shortfall: { $max: [0, { $subtract: [looseQty, '$stockLoose'] }] } },
            in: {
                $let: {
                    vars: { convertedStrips: { $ceil: { $divide: ['$$shortfall', '$unitsPerStrip'] } } },
                    in: {
                        $let: {
                            vars: {
                                stripsAfter: { $subtract: ['$stockInStrips', '$$convertedStrips'] },
                                looseAfter: { $add: ['$stockLoose', { $multiply: ['$$convertedStrips', '$unitsPerStrip'] }] },
                            },
                            in: resultExpr,
                        },
                    },
                },
            },
        },
    });

    const filterExpr = withDerived({
        $and: [
            { $gte: ['$$stripsAfter', stripQty] },
            { $gte: ['$$looseAfter', looseQty] },
        ],
    });

    const updatePipeline = [
        {
            $set: {
                stockInStrips: withDerived({ $subtract: ['$$stripsAfter', stripQty] }),
                stockLoose: withDerived({ $subtract: ['$$looseAfter', looseQty] }),
            },
        },
        // A second stage: stockQuantity mirrors the two fields *just written*
        // above, not the pre-update ones — $set stages run in sequence within
        // one pipeline, so `$stockInStrips`/`$stockLoose` here already are the
        // new values.
        {
            $set: {
                stockQuantity: { $add: [{ $multiply: ['$stockInStrips', '$unitsPerStrip'] }, '$stockLoose'] },
            },
        },
    ];

    return { filterExpr, updatePipeline };
}

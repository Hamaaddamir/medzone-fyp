/**
 * Batch A — Loose + Strip auto-conversion, mirrored from
 * backend/utils/stripLooseConversion.js's resolveStripLooseDeduction.
 *
 * This copy is UX only: it drives the POS's live toast/error as the cashier
 * types, so they don't submit a sale that's already known to fail. It is
 * NEVER trusted for the actual deduction — the backend re-runs the identical
 * algorithm (as an atomic MongoDB pipeline update, so it can't race a second
 * sale) and is the only thing that ever writes stock.
 *
 * Two tiers only — Strip and Loose. There is no third "Pack" tier.
 *
 * @param {object} params
 * @param {number} params.stockInStrips
 * @param {number} params.stockLoose
 * @param {number} params.unitsPerStrip
 * @param {number} params.stripQty
 * @param {number} params.looseQty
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

import { sellingLevels, findLevel } from './packLevels';

/**
 * Batch F3 — helpers for a customer's { unitName, quantity } selection,
 * replacing utils/stripLooseSelection.js's { strip, loose } pair now that the
 * storefront picks from a medicine's own packLevels (Strip, Box, Bottle, ...)
 * the same way the POS cart does.
 *
 * Kept out of UnitQty.jsx so that component file exports only a component —
 * mixing the two breaks React Fast Refresh, which the lint rule
 * react-refresh/only-export-components enforces.
 */

/** Total base units a { unitName, quantity } selection comes to. */
export function unitsFor(medicine, value) {
  const level = findLevel(medicine, value?.unitName);
  return (value?.quantity || 0) * (level?.factorFromBase || 1);
}

/** What that selection costs, rounded to paisa — the unit's OWN price. */
export function priceFor(medicine, value) {
  const level = findLevel(medicine, value?.unitName);
  return Math.round((value?.quantity || 0) * (level?.price || 0) * 100) / 100;
}

/**
 * A sensible opening selection: the Strip level at quantity 1 when the
 * medicine has one, otherwise its base unit. Called with no medicine (a
 * component's initial state, before one is chosen) falls back to a plain
 * "Strip" guess that the first real render corrects.
 */
export function defaultQty(medicine) {
  if (!medicine) return { unitName: 'Strip', quantity: 1 };
  const levels = sellingLevels(medicine); // sorted descending by factor
  const level = levels.find((l) => l.unitName === 'Strip') || levels[levels.length - 1];
  return { unitName: level?.unitName || 'Unit', quantity: 1 };
}

/**
 * Batch F2 — frontend mirror of backend/utils/baseUnits.js's
 * effectivePackLevels/formatStock. Keep the two in step: this copy decides
 * what the cart, the adjustment form and the receive form OFFER and SHOW;
 * the backend copy is what actually prices and deducts.
 */

const BASE_UNIT_FALLBACK = 'Unit';

const DOSAGE_FORM_TO_BASE_UNIT = {
  Tablet: 'Tablet',
  Capsule: 'Capsule',
  Syrup: 'Bottle',
  Drops: 'Bottle',
  Topical: 'Tube',
  Sachet: 'Sachet',
  Inhalation: 'Unit',
  Suppository: 'Unit',
};

function injectionBaseUnit(packSize) {
  const text = String(packSize || '').toLowerCase();
  if (/\bamp/.test(text)) return 'Ampoule';
  if (/\bvial/.test(text)) return 'Vial';
  if (/\bpfs\b|pre.?fill|syringe/.test(text)) return 'Unit';
  return 'Vial';
}

function deriveBaseUnit(medicine) {
  const explicit = String(medicine?.baseUnit || '').trim();
  if (explicit) return explicit;
  const form = String(medicine?.dosageForm || '').trim();
  if (!form) return BASE_UNIT_FALLBACK;
  if (form === 'Injection') return injectionBaseUnit(medicine?.packSize);
  return DOSAGE_FORM_TO_BASE_UNIT[form] || BASE_UNIT_FALLBACK;
}

const positive = (...candidates) => {
  for (const value of candidates) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
};

/**
 * A medicine's own selling levels — real `packLevels` when it has them,
 * otherwise the same base+Strip shape the backend synthesises for a medicine
 * that hasn't been through Batch F1's migration (Suprax) so every medicine
 * offers a consistent unit dropdown.
 */
export function effectivePackLevels(medicine) {
  if (Array.isArray(medicine?.packLevels) && medicine.packLevels.length > 0) {
    return medicine.packLevels;
  }
  const baseUnit = deriveBaseUnit(medicine);
  const units = Math.max(1, Number(medicine?.unitsPerStrip) || 1);
  const levels = [{
    unitName: baseUnit,
    factorFromBase: 1,
    price: positive(medicine?.loosePrice, units === 1 ? medicine?.stripPrice : null, units === 1 ? medicine?.price : null),
    isPurchaseUnit: false,
    isSellingUnit: true,
  }];
  if (units > 1) {
    levels.push({
      unitName: 'Strip',
      factorFromBase: units,
      price: positive(medicine?.stripPrice, medicine?.price),
      isPurchaseUnit: true,
      isSellingUnit: true,
    });
  }
  return levels;
}

/** Only the levels a cart line may be sold in, largest factor first. */
export function sellingLevels(medicine) {
  return effectivePackLevels(medicine)
    .filter((l) => l.isSellingUnit !== false)
    .sort((a, b) => b.factorFromBase - a.factorFromBase);
}

/** Only the levels a goods receipt may be counted in, largest factor first. */
export function purchaseLevels(medicine) {
  const levels = effectivePackLevels(medicine);
  const purchasable = levels.filter((l) => l.isPurchaseUnit);
  return (purchasable.length > 0 ? purchasable : levels).sort((a, b) => b.factorFromBase - a.factorFromBase);
}

export function findLevel(medicine, unitName) {
  return effectivePackLevels(medicine).find((l) => l.unitName === unitName) || null;
}

function pluralize(unitName, count) {
  if (count === 1) return unitName;
  if (/[xsz]$|[cs]h$/i.test(unitName)) return `${unitName}es`;
  if (/[^aeiou]y$/i.test(unitName)) return `${unitName.slice(0, -1)}ies`;
  return `${unitName}s`;
}

/**
 * The clearest combination of a stock figure, largest unit first — mirrors
 * backend/utils/baseUnits.js's formatStock exactly. Computed fresh from
 * stockInBase and packLevels every render, never stored, so it can't drift.
 *
 *   300 base units, Box(60)/Strip(10)/Tablet(1) -> "5 Boxes"
 *   48  base units, same medicine                -> "4 Strips + 8 Tablets"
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

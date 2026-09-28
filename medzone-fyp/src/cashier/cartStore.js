// Module-level POS cart store, mirroring the shiftStore pattern so the cart
// survives tab switches inside the cashier layout (POS ↔ My Orders ↔
// Notifications all unmount their screen, which would otherwise drop useState).
//
// Deliberately in-memory only — no localStorage. A half-finished sale must not
// outlive the session: it is cleared on a completed sale, on clock-out and on
// logout, and it disappears with the tab.
//
// Batch F2 — a cart line is a list of (unit, quantity) pairs off that
// medicine's own selling levels (packLevels), replacing Batch A's fixed
// stripQty/looseQty pair. "2 Strip + 3 Tablet" in one line is now just two
// entries in that line's `units` array; a medicine with only one selling
// level (a syrup, a bottle-only medicine, or Suprax — see
// utils/packLevels.js's fallback) simply has one entry.

let state = {
  items: [],
  subtotal: 0,
  discountPercent: 0,
  discountAmount: 0,
  totalAmount: 0,
};

import { sellingLevels, findLevel } from '../utils/packLevels';

const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

// Sum of each unit's own quantity x its own price — never derived upward
// from a base-unit price, since a Box isn't guaranteed to be exactly N times
// the Tablet price. Mirrors backend/routes/cashier.js's per-line pricing.
const lineTotal = (i) => i.units.reduce((sum, u) => {
  const level = findLevel(i, u.unitName);
  return sum + u.quantity * (level?.price || 0);
}, 0);

/** Total base units a cart line resolves to — what the sale actually deducts. */
export function lineBaseQty(item) {
  return item.units.reduce((sum, u) => {
    const level = findLevel(item, u.unitName);
    return sum + u.quantity * (level?.factorFromBase || 1);
  }, 0);
}

// Rupees, to the paisa. Without this a 10% discount on Rs 550.10 produces
// 55.010000000000005 and the cart and the receipt disagree in the last digit.
const round2 = (n) => Math.round(n * 100) / 100;

// Recomputes the whole money breakdown so callers never have to keep any of it
// in sync themselves. The identity of `state` changes on every commit, which is
// what useSyncExternalStore relies on to detect a change.
//
// `totalAmount` keeps its original meaning — the amount to actually charge —
// so everything already reading it (the cash-tendered check, change due, the
// Complete Sale guard) respects the discount with no change. `subtotal` is the
// pre-discount line sum.
function commit(items, discountPercent = state.discountPercent) {
  const subtotal = round2(items.reduce((sum, i) => sum + lineTotal(i), 0));
  const pct = Math.min(100, Math.max(0, Number(discountPercent) || 0));
  const discountAmount = round2((subtotal * pct) / 100);
  state = {
    items,
    subtotal,
    discountPercent: pct,
    discountAmount,
    totalAmount: round2(subtotal - discountAmount),
  };
  emit();
}

/**
 * Set the cart-level discount percentage. Clamped to 0–100 in commit() above:
 * a negative percentage would silently turn a discount into a surcharge, and
 * anything over 100 would make the total negative.
 */
export function setDiscountPercent(discountPercent) {
  commit(state.items, discountPercent);
}

export function getCartState() {
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTotal() {
  return state.totalAmount;
}

// The unit a fresh line (or a repeat "add" of an existing medicine) bumps by
// 1 — the level named "Strip" when one exists, matching the old default of
// bumping the strip count, else the medicine's own base unit.
const defaultLevel = (levels) => levels.find((l) => l.unitName === 'Strip') || levels[levels.length - 1];

/**
 * Add a medicine to the cart. A fresh line gets ONE row per selling level
 * (Strip, Tablet, Box, ...) at quantity 0, with the default level bumped to
 * 1 — this is what lets a cart line hold "2 Strip + 3 Tablet" at once: both
 * rows are already there, editable independently, rather than added one at a
 * time. If the medicine is already in the cart, this just bumps the default
 * level's quantity by 1.
 */
export function addItem(medicine) {
  const id = medicine._id || medicine.medicineId;
  const existing = state.items.find((i) => i.medicineId === id);
  const levels = sellingLevels(medicine);
  const unitName = defaultLevel(levels).unitName;

  if (existing) {
    commit(
      state.items.map((i) => (i.medicineId === id
        ? { ...i, units: i.units.map((u) => (u.unitName === unitName ? { ...u, quantity: u.quantity + 1 } : u)) }
        : i))
    );
    return;
  }

  commit([
    ...state.items,
    {
      medicineId: id,
      name: medicine.name,
      unitsPerStrip: medicine.unitsPerStrip,
      packLevels: levels,
      // Pre-strip-era records keep their whole stock in the legacy
      // stockQuantity; the backend repairs such records in place before it
      // deducts, so this is only ever a display figure here.
      stockInBase: medicine.stockInBase ?? medicine.stockQuantity ?? 0,
      units: levels.map((l) => ({ unitName: l.unitName, quantity: l.unitName === unitName ? 1 : 0 })),
      requiresPrescription: !!medicine.prescriptionRequired,
    },
  ]);
}

/**
 * Set one unit row's quantity on a cart line — the POS cart panel's per-unit
 * number input writes here on every change. Every selling level is always
 * present as a row (seeded at 0 by addItem), so this only ever updates one,
 * never adds or removes a row.
 */
export function setLineUnitQty(medicineId, unitName, quantity) {
  const qty = Math.max(0, Math.floor(Number(quantity) || 0));
  commit(
    state.items.map((i) => (i.medicineId === medicineId
      ? { ...i, units: i.units.map((u) => (u.unitName === unitName ? { ...u, quantity: qty } : u)) }
      : i))
  );
}

/**
 * Refresh a line's stock snapshot from a real-time inventory_update — without
 * this, the cart's auto-conversion preview would keep checking against
 * whatever stock looked like at the moment the item was added, even after
 * another sale (at this till or another) has since changed it.
 */
export function updateLineStock(medicineId, { stockInBase }) {
  commit(
    state.items.map((i) => (i.medicineId === medicineId
      ? { ...i, stockInBase: stockInBase ?? i.stockInBase }
      : i))
  );
}

export function removeItem(medicineId) {
  commit(state.items.filter((i) => i.medicineId !== medicineId));
}

// Resets the discount too — it belongs to the sale that just ended, and
// carrying 10% silently into the next customer's basket would be a real
// money bug.
export function clearCart() {
  commit([], 0);
}

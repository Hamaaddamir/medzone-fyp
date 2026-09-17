// Module-level POS cart store, mirroring the shiftStore pattern so the cart
// survives tab switches inside the cashier layout (POS ↔ My Orders ↔
// Notifications all unmount their screen, which would otherwise drop useState).
//
// Deliberately in-memory only — no localStorage. A half-finished sale must not
// outlive the session: it is cleared on a completed sale, on clock-out and on
// logout, and it disappears with the tab.
//
// Batch A — Loose + Strip. Two tiers only, no third "Pack" tier. Each line
// carries stripQty/looseQty rather than a single quantity, plus a snapshot of
// that medicine's own pricing/stock so the cart panel can show live totals
// and an auto-conversion preview without a lookup back into the medicines list.

let state = {
  items: [],
  subtotal: 0,
  discountPercent: 0,
  discountAmount: 0,
  totalAmount: 0,
};

const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

const lineTotal = (i) => i.stripQty * i.stripPrice + i.looseQty * i.loosePrice;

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

/**
 * Add a medicine to the cart. If it's already there, bumps the strip count
 * by 1 (or, for a medicine that isn't sellable loose, the single quantity by
 * 1) — precise strip/loose amounts are then edited directly on the cart line.
 */
export function addItem(medicine) {
  const id = medicine._id || medicine.medicineId;
  const existing = state.items.find((i) => i.medicineId === id);

  if (existing) {
    commit(
      state.items.map((i) => (i.medicineId === id ? { ...i, stripQty: i.stripQty + 1 } : i))
    );
    return;
  }

  commit([
    ...state.items,
    {
      medicineId: id,
      name: medicine.name,
      unitsPerStrip: medicine.unitsPerStrip || 1,
      // stripPrice defaults to null on a medicine nobody has opened the
      // updated Add/Edit form for yet — fall back to the legacy `price` so it
      // still sells for the same amount it always did (mirrors the backend's
      // own fallback rule in routes/cashier.js and routes/medicine.js).
      stripPrice: medicine.stripPrice ?? medicine.price ?? 0,
      loosePrice: medicine.loosePrice ?? 0,
      sellableLoose: !!medicine.sellableLoose,
      stockInStrips: medicine.stockInStrips ?? 0,
      stockLoose: medicine.stockLoose ?? 0,
      stripQty: 1,
      looseQty: 0,
      requiresPrescription: !!medicine.prescriptionRequired,
    },
  ]);
}

/**
 * Set a cart line's strip and/or loose quantity directly — the POS cart
 * panel's two number inputs write here on every change. Either field may be
 * omitted to leave it as-is. Negative values clamp to 0; the line is never
 * removed automatically even if both end up 0 (the cashier removes a line
 * explicitly via removeItem), since a momentarily-empty field while typing
 * shouldn't make the row vanish out from under them.
 */
export function setLineQty(medicineId, { stripQty, looseQty }) {
  commit(
    state.items.map((i) => {
      if (i.medicineId !== medicineId) return i;
      const next = { ...i };
      if (stripQty !== undefined) next.stripQty = Math.max(0, stripQty);
      if (looseQty !== undefined) next.looseQty = Math.max(0, looseQty);
      return next;
    })
  );
}

/**
 * Refresh a line's stock snapshot from a real-time inventory_update — without
 * this, the cart's auto-conversion preview would keep checking against
 * whatever stock looked like at the moment the item was added, even after
 * another sale (at this till or another) has since changed it.
 */
export function updateLineStock(medicineId, { stockInStrips, stockLoose }) {
  commit(
    state.items.map((i) => {
      if (i.medicineId !== medicineId) return i;
      return {
        ...i,
        stockInStrips: stockInStrips ?? i.stockInStrips,
        stockLoose: stockLoose ?? i.stockLoose,
      };
    })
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

// Module-level POS cart store, mirroring the shiftStore pattern so the cart
// survives tab switches inside the cashier layout (POS ↔ My Orders ↔
// Notifications all unmount their screen, which would otherwise drop useState).
//
// Deliberately in-memory only — no localStorage. A half-finished sale must not
// outlive the session: it is cleared on a completed sale, on clock-out and on
// logout, and it disappears with the tab.

let state = {
  items: [],
  totalAmount: 0,
};

const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

// Recomputes totalAmount so callers never have to keep it in sync themselves.
// The identity of `state` changes on every commit, which is what
// useSyncExternalStore relies on to detect a change.
function commit(items) {
  state = {
    items,
    totalAmount: items.reduce((sum, i) => sum + i.price * i.quantity, 0),
  };
  emit();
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

export function addItem(medicine) {
  const id = medicine._id || medicine.medicineId;
  const existing = state.items.find((i) => i.medicineId === id);

  if (existing) {
    // Never let a cart line exceed the stock we know about.
    const cap = existing.stockQuantity ?? Infinity;
    if (existing.quantity >= cap) return;
    commit(
      state.items.map((i) => (i.medicineId === id ? { ...i, quantity: i.quantity + 1 } : i))
    );
    return;
  }

  commit([
    ...state.items,
    {
      medicineId: id,
      name: medicine.name,
      price: medicine.price,
      quantity: 1,
      stockQuantity: medicine.stockQuantity ?? 0,
      requiresPrescription: !!medicine.prescriptionRequired,
    },
  ]);
}

export function removeItem(medicineId) {
  commit(state.items.filter((i) => i.medicineId !== medicineId));
}

export function updateQuantity(medicineId, quantity) {
  if (quantity <= 0) {
    removeItem(medicineId);
    return;
  }
  commit(
    state.items.map((i) => {
      if (i.medicineId !== medicineId) return i;
      const cap = i.stockQuantity ?? Infinity;
      return { ...i, quantity: Math.min(quantity, cap) };
    })
  );
}

export function clearCart() {
  commit([]);
}

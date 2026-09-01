import { createContext, useContext, useEffect, useState } from "react";
import { useAuth } from "./AuthContext";

const CartContext = createContext(null);

// Carts are stored per account. A single shared "medzone_cart" key meant that
// logging out and signing in as someone else handed the new person the previous
// one's basket — including the medicine names, which for a pharmacy is a privacy
// leak, not just a stale-state bug.
const STORAGE_PREFIX = "medzone_cart";
const GUEST_KEY = `${STORAGE_PREFIX}:guest`;
const keyFor = (userId) => (userId ? `${STORAGE_PREFIX}:${userId}` : GUEST_KEY);

// One-time move of the old shared key onto the guest cart, so an in-progress
// basket survives this change instead of silently emptying, and the un-namespaced
// key stops lingering in storage where a later account could pick it up.
const migrateLegacyCart = () => {
  try {
    const legacy = localStorage.getItem(STORAGE_PREFIX);
    if (legacy === null) return;
    if (localStorage.getItem(GUEST_KEY) === null) localStorage.setItem(GUEST_KEY, legacy);
    localStorage.removeItem(STORAGE_PREFIX);
  } catch {
    // Storage unavailable — nothing to migrate from.
  }
};
migrateLegacyCart();

const readCarts = (storageKey) => {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const writeCarts = (storageKey, value) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Ignore storage write failures (private browsing, quota, etc.)
  }
};

const removeCarts = (storageKey) => {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Ignore — nothing we can do, and nothing depends on it succeeding.
  }
};

export const CartProvider = ({ children }) => {
  const { user } = useAuth();
  const userId = user?._id ? String(user._id) : null;
  const storageKey = keyFor(userId);

  const [carts, setCarts] = useState(() => readCarts(keyFor(null)));
  // Which account's cart `carts` currently holds. Tracked as state rather than a
  // ref because it is genuinely render-relevant — it is the thing being compared
  // to decide what to render — and React's "adjust state during render" pattern
  // is built on state for exactly this case.
  const [loadedKey, setLoadedKey] = useState(() => keyFor(null));

  // Swap the in-memory cart whenever the signed-in account changes, including to
  // and from the guest cart. Doing it during render rather than in an effect
  // avoids a frame in which one account is shown another's basket.
  if (loadedKey !== storageKey) {
    const incoming = readCarts(storageKey);
    const guestCart = readCarts(GUEST_KEY);

    // Carry a basket built while browsing signed-out into the account that just
    // signed in, but never over the top of one they already have.
    const adoptGuestCart =
      !!userId && Object.keys(incoming).length === 0 && Object.keys(guestCart).length > 0;
    if (adoptGuestCart) removeCarts(GUEST_KEY);

    setLoadedKey(storageKey);
    setCarts(adoptGuestCart ? guestCart : incoming);
  }

  useEffect(() => {
    writeCarts(storageKey, carts);
  }, [carts, storageKey]);

  // Cart is per-pharmacy by design (no cross-pharmacy cart), so at most one
  // key is ever populated at a time — this is "the" active cart the header
  // icon/dropdown shows.
  const activePharmacyId = Object.keys(carts)[0] || null;
  const activeCart = activePharmacyId ? carts[activePharmacyId] : null;

  const addToCart = (pharmacyId, pharmacyName, medicine, quantity = 1) => {
    const existingPharmacyId = Object.keys(carts)[0];

    if (existingPharmacyId && existingPharmacyId !== pharmacyId) {
      const existingName = carts[existingPharmacyId]?.pharmacyName || "another pharmacy";
      const confirmed = window.confirm(
        `Your cart has items from ${existingName}. Adding from ${pharmacyName} will clear your current cart. Continue?`
      );
      if (!confirmed) return;
      setCarts(() => buildCartWithItem({}, pharmacyId, pharmacyName, medicine, quantity));
      return;
    }

    setCarts((prev) => buildCartWithItem(prev, pharmacyId, pharmacyName, medicine, quantity));
  };

  const buildCartWithItem = (prev, pharmacyId, pharmacyName, medicine, quantity) => {
    const cart = prev[pharmacyId] || { pharmacyId, pharmacyName, items: [] };
    const existingItem = cart.items.find((i) => i.medicineId === medicine._id);
    const maxQty = medicine.stockQuantity ?? Infinity;

    let items;
    if (existingItem) {
      const newQty = Math.min(existingItem.quantity + quantity, maxQty);
      items = cart.items.map((i) =>
        i.medicineId === medicine._id ? { ...i, quantity: newQty } : i
      );
    } else {
      items = [
        ...cart.items,
        {
          medicineId: medicine._id,
          name: medicine.name,
          price: medicine.price,
          quantity: Math.min(quantity, maxQty),
          stockQuantity: medicine.stockQuantity,
          prescriptionRequired: !!medicine.prescriptionRequired,
          image: medicine.image || "",
        },
      ];
    }

    return { ...prev, [pharmacyId]: { pharmacyId, pharmacyName, items } };
  };

  const removeFromCart = (pharmacyId, medicineId) => {
    setCarts((prev) => {
      const cart = prev[pharmacyId];
      if (!cart) return prev;
      const items = cart.items.filter((i) => i.medicineId !== medicineId);
      if (items.length === 0) {
        const next = { ...prev };
        delete next[pharmacyId];
        return next;
      }
      return { ...prev, [pharmacyId]: { ...cart, items } };
    });
  };

  // Quantity is clamped to the stock captured when the item was added (never
  // above it), and dropping to zero or below removes the row entirely rather
  // than pinning it at 1 — the [-] button reuses this to delete an item that's
  // already at quantity 1.
  const updateQuantity = (pharmacyId, medicineId, quantity) => {
    if (quantity <= 0) {
      removeFromCart(pharmacyId, medicineId);
      return;
    }
    setCarts((prev) => {
      const cart = prev[pharmacyId];
      if (!cart) return prev;
      const items = cart.items.map((i) => {
        if (i.medicineId !== medicineId) return i;
        const maxQty = i.stockQuantity ?? Infinity;
        return { ...i, quantity: Math.min(quantity, maxQty) };
      });
      return { ...prev, [pharmacyId]: { ...cart, items } };
    });
  };

  const clearCart = (pharmacyId) => {
    setCarts((prev) => {
      if (!prev[pharmacyId]) return prev;
      const next = { ...prev };
      delete next[pharmacyId];
      return next;
    });
  };

  const getCartTotal = (pharmacyId) => {
    const cart = carts[pharmacyId];
    if (!cart) return 0;
    return cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  };

  const getCartItemCount = (pharmacyId) => {
    const cart = carts[pharmacyId];
    if (!cart) return 0;
    return cart.items.reduce((sum, i) => sum + i.quantity, 0);
  };

  const value = {
    carts,
    activePharmacyId,
    activeCart,
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    getCartTotal,
    getCartItemCount,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
};

export const useCart = () => {
  const context = useContext(CartContext);
  return (
    context || {
      carts: {},
      activePharmacyId: null,
      activeCart: null,
      addToCart: () => {},
      removeFromCart: () => {},
      updateQuantity: () => {},
      clearCart: () => {},
      getCartTotal: () => 0,
      getCartItemCount: () => 0,
    }
  );
};

export default CartContext;

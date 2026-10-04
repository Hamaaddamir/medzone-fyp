import { createContext, useContext, useEffect, useState } from "react";
import { sellingLevels, findLevel } from '../utils/packLevels';
import { useAuth } from "./AuthContext";
import { confirmAction } from "../utils/confirmStore";
import { showToast } from "../utils/toastStore";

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

  // Batch F3 — `selection` is a { unitName, quantity } pair off the medicine's
  // own sellable packLevels (utils/packLevels.js), the same shape the POS
  // cart and every other storefront buy point use. A bare number is still
  // accepted from any older caller and treated as that many of the
  // medicine's OWN base unit, its historical meaning.
  const addToCart = async (pharmacyId, pharmacyName, medicine, selection = { unitName: undefined, quantity: 1 }) => {
    const existingPharmacyId = Object.keys(carts)[0];

    if (existingPharmacyId && existingPharmacyId !== pharmacyId) {
      const existingName = carts[existingPharmacyId]?.pharmacyName || "another pharmacy";
      const confirmed = await confirmAction({
        title: "Replace your cart?",
        message: `Your cart has items from ${existingName}. Adding from ${pharmacyName} will clear your current cart. Continue?`,
        confirmText: "Replace cart",
        cancelText: "Cancel",
        danger: true,
      });
      if (!confirmed) return false;
      setCarts(() => buildCartWithItem({}, pharmacyId, pharmacyName, medicine, selection));
      showToast({ title: "Added to cart", variant: "success" });
      return true;
    }

    setCarts((prev) => buildCartWithItem(prev, pharmacyId, pharmacyName, medicine, selection));
    showToast({ title: "Added to cart", variant: "success" });
    return true;
  };

  const asSelection = (medicine, selection) => {
    if (selection && typeof selection === 'object') {
      const levels = sellingLevels(medicine);
      return {
        unitName: selection.unitName || levels[levels.length - 1]?.unitName,
        unitQuantity: Number(selection.quantity) || 0,
      };
    }
    // A bare number: the medicine's own base unit, at that quantity.
    const base = sellingLevels(medicine).slice(-1)[0];
    return { unitName: base?.unitName, unitQuantity: Number(selection) || 0 };
  };

  const buildCartWithItem = (prev, pharmacyId, pharmacyName, medicine, selection) => {
    const cart = prev[pharmacyId] || { pharmacyId, pharmacyName, items: [] };
    const existingItem = cart.items.find((i) => i.medicineId === medicine._id);
    const levels = sellingLevels(medicine);
    const sel = asSelection(medicine, selection);
    const stockInBase = medicine.stockInBase ?? medicine.stockQuantity ?? Infinity;

    // Capped against the shelf, in whichever unit this line is in. `quantity`
    // is kept as the BASE-unit total — the meaning every existing reader of
    // the cart (totals, badges, the checkout summary, CheckoutPage's stock
    // re-check) already expects, unchanged since before packLevels existed.
    // `unitName`/`unitQuantity` are what the customer actually picked.
    const clamp = (unitName, unitQuantity) => {
      const level = findLevel(medicine, unitName) || levels[levels.length - 1];
      const cap = level ? Math.floor(stockInBase / level.factorFromBase) : 0;
      const cappedUnitQuantity = Math.max(0, Math.min(unitQuantity, cap));
      return {
        unitName: level?.unitName,
        unitQuantity: cappedUnitQuantity,
        quantity: cappedUnitQuantity * (level?.factorFromBase || 1),
      };
    };

    let items;
    if (existingItem) {
      // Adding more of the SAME unit sums the quantity; adding a different
      // unit (a customer who now wants Boxes instead of Strips) switches the
      // line to it rather than trying to combine two different units into
      // one number.
      const merged = existingItem.unitName === sel.unitName
        ? clamp(sel.unitName, (existingItem.unitQuantity || 0) + sel.unitQuantity)
        : clamp(sel.unitName, sel.unitQuantity);
      items = cart.items.map((i) =>
        i.medicineId === medicine._id ? { ...i, ...merged } : i
      );
    } else {
      const fresh = clamp(sel.unitName, sel.unitQuantity);
      items = [
        ...cart.items,
        {
          medicineId: medicine._id,
          name: medicine.name,
          packLevels: levels,
          ...fresh,
          stockInBase,
          prescriptionRequired: !!medicine.prescriptionRequired,
          image: medicine.image || "",
          isControlledDrug: !!medicine.isControlledDrug,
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
    const isSelection = quantity && typeof quantity === 'object';
    const emptied = isSelection ? (quantity.quantity || 0) <= 0 : quantity <= 0;
    if (emptied) {
      removeFromCart(pharmacyId, medicineId);
      return;
    }
    setCarts((prev) => {
      const cart = prev[pharmacyId];
      if (!cart) return prev;
      const items = cart.items.map((i) => {
        if (i.medicineId !== medicineId) return i;
        const maxBase = i.stockInBase ?? Infinity;
        const levels = i.packLevels || [];

        // A { unitName, quantity } update can also switch which unit this
        // line is in (the dropdown in the cart itself). A bare number is an
        // older caller adjusting the count in whichever unit the line is
        // already in.
        const unitName = isSelection ? (quantity.unitName || i.unitName) : i.unitName;
        const unitQuantity = isSelection ? (Number(quantity.quantity) || 0) : Number(quantity);
        const level = levels.find((l) => l.unitName === unitName) || levels[levels.length - 1];
        const cap = level ? Math.floor(maxBase / level.factorFromBase) : 0;
        const cappedUnitQuantity = Math.max(0, Math.min(unitQuantity, cap));

        return {
          ...i,
          unitName: level?.unitName || unitName,
          unitQuantity: cappedUnitQuantity,
          quantity: cappedUnitQuantity * (level?.factorFromBase || 1),
        };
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
    // Costed from the unit's OWN price, not `price * quantity` (base units)
    // — a Box isn't guaranteed to be exactly N times the base unit's price.
    return cart.items.reduce((sum, i) => {
      if (i.unitName === undefined) {
        // An item added before this change, restored from storage — its
        // price/quantity fields still mean what they always did.
        return sum + (i.price || 0) * i.quantity;
      }
      const level = (i.packLevels || []).find((l) => l.unitName === i.unitName);
      return sum + (i.unitQuantity || 0) * (level?.price || 0);
    }, 0);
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

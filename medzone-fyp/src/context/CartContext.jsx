import { createContext, useContext, useEffect, useState } from "react";

const CartContext = createContext(null);

const STORAGE_KEY = "medzone_cart";

const loadCartsFromStorage = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

export const CartProvider = ({ children }) => {
  const [carts, setCarts] = useState(() => loadCartsFromStorage());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(carts));
    } catch {
      // Ignore storage write failures (private browsing, quota, etc.)
    }
  }, [carts]);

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

  const updateQuantity = (pharmacyId, medicineId, quantity) => {
    setCarts((prev) => {
      const cart = prev[pharmacyId];
      if (!cart) return prev;
      const items = cart.items.map((i) => {
        if (i.medicineId !== medicineId) return i;
        const maxQty = i.stockQuantity ?? Infinity;
        return { ...i, quantity: Math.max(1, Math.min(quantity, maxQty)) };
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

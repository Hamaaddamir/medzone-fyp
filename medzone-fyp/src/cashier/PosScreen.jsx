import { useState, useEffect, useMemo, useSyncExternalStore } from 'react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { getMedicineImage } from '../utils/getMedicineImage';
import { resolveStripLooseDeduction } from '../utils/stripLooseConversion';
import { showToast } from '../utils/toastStore';
import missedSaleService from '../services/missedSale.service';
import Receipt from './Receipt';
import {
  getShiftState,
  subscribe,
  setShift,
  refreshShift,
} from './shiftStore';
import {
  getCartState,
  subscribe as subscribeCart,
  addItem,
  removeItem,
  setLineQty,
  updateLineStock,
  setDiscountPercent,
  clearCart,
} from './cartStore';
import './PosScreen.css';
import './cashier.css';

// The order the cashier currently has in hand, if any. This is a REMINDER, not
// a lock: the till used to be disabled while an order was being packed, which
// stopped the cashier doing the very job the lock was waiting on. Mirrors
// CASHIER_IN_HAND_STATUSES in backend/routes/cashier.js.
const CASHIER_IN_HAND_STATUSES = ['Preparing'];

// Purely a UX preview — the backend re-runs the identical check as an atomic
// database operation and is the only thing that ever actually deducts stock.
const previewLine = (ci) => resolveStripLooseDeduction({
  stockInStrips: ci.stockInStrips,
  stockLoose: ci.stockLoose,
  unitsPerStrip: ci.unitsPerStrip,
  stripQty: ci.stripQty,
  looseQty: ci.looseQty,
});

export default function PosScreen() {
  const { user } = useAuth();
  const { inventoryUpdates, clearInventoryUpdate, orderUpdateFlag } = useSocket();
  // The assigned order this cashier is packing, if any. While one is in hand
  // the till belongs to it: the basket is checked against the order rather than
  // rung up as a walk-in.
  const [orderInHand, setOrderInHand] = useState(null);
  // Per-line "you picked X, the order wants Y" rows from a refused check.
  const [mismatches, setMismatches] = useState([]);

  const shiftState = useSyncExternalStore(subscribe, getShiftState);
  const isShiftActive = shiftState.isActive;
  const shiftStartTime = shiftState.clockIn;
  const [clocking, setClocking] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());

  const [medicines, setMedicines] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  // The cart lives in a module-level store so it survives switching to the
  // My Orders / Notifications tabs, which unmount this screen.
  const cartState = useSyncExternalStore(subscribeCart, getCartState);
  const cart = cartState.items;
  // Pre-discount line sum, the discount itself, and the amount to actually
  // charge. `cartTotal` keeps its original meaning (what the customer pays),
  // so the cash-tendered check and change-due below are discount-aware
  // without any change of their own.
  const cartSubtotal = cartState.subtotal;
  const discountPercent = cartState.discountPercent;
  const discountAmount = cartState.discountAmount;
  const cartTotal = cartState.totalAmount;
  const [paymentMethod, setPaymentMethod] = useState(null);
  // Cash tendered — needed to print a "Change Due" line on the receipt.
  const [amountTendered, setAmountTendered] = useState('');
  const [loading, setLoading] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastOrder, setLastOrder] = useState(null);
  // Header details for the receipt — the cashier's OWN account has none of
  // these (pharmacyName/address/phone/licenseNumber are pharmacist-only
  // fields); this is the manager/branch's info instead.
  const [pharmacyInfo, setPharmacyInfo] = useState(null);
  // Missed sale: a customer asked for something and left without it. Prefilled
  // from the search box when they asked for something we simply don't have,
  // which is the case most worth capturing.
  const [missedSale, setMissedSale] = useState(null);
  const [missedSaving, setMissedSaving] = useState(false);

  // Refresh shift status on mount (mirrors the backend's active shift)
  useEffect(() => {
    refreshShift();
  }, []);

  // Live clock for the "Clock In" screen
  useEffect(() => {
    if (isShiftActive) return;
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, [isShiftActive]);

  // Fetch all medicines on mount
  useEffect(() => {
    const fetchMedicines = async () => {
      try {
        const res = await api.get('/cashier/medicines');
        setMedicines(res.data?.data || []);
      } catch (error) {
        alert('Failed to load medicines: ' + (error.response?.data?.message || error.message));
      }
    };
    fetchMedicines();
  }, []);

  // Receipt header details — fetched once, not shift-gated, since it never
  // changes mid-shift.
  useEffect(() => {
    api.get('/cashier/pharmacy-info')
      .then((res) => setPharmacyInfo(res.data?.data || null))
      .catch(() => { /* receipt just omits the header lines it doesn't have */ });
  }, []);

  // Which assigned order the cashier is packing right now, so the till can say
  // so without getting in the way. Re-checked on mount and on every order event.
  useEffect(() => {
    let cancelled = false;
    api.get('/cashier/my-orders')
      .then((res) => {
        if (cancelled) return;
        const active = (res.data?.data || []).find((o) => CASHIER_IN_HAND_STATUSES.includes(o.orderStatus));
        setOrderInHand(active || null);
      })
      .catch(() => { /* a missing reminder is harmless */ });
    return () => { cancelled = true; };
  }, [orderUpdateFlag]);

  // Real-time stock updates from socket — keeps both the grid's displayed
  // stock AND any matching cart line's own stock snapshot (used for the
  // auto-conversion preview) in step with what another sale just changed.
  useEffect(() => {
    if (!inventoryUpdates || inventoryUpdates.length === 0) return;
    setMedicines((prev) =>
      prev.map((med) => {
        const update = inventoryUpdates.find((u) => u.medicineId && u.medicineId === med._id);
        if (!update) return med;
        return {
          ...med,
          stockQuantity: update.newStock,
          stockInStrips: update.newStockInStrips ?? med.stockInStrips,
          stockLoose: update.newStockLoose ?? med.stockLoose,
        };
      })
    );
    inventoryUpdates.forEach((u) => {
      if (!u.medicineId) return;
      updateLineStock(u.medicineId, { stockInStrips: u.newStockInStrips, stockLoose: u.newStockLoose });
      clearInventoryUpdate(u.medicineId);
    });
  }, [inventoryUpdates, clearInventoryUpdate]);

  // Filter medicines locally by search query
  const filteredMedicines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return medicines;
    return medicines.filter(
      (m) =>
        (m.name && m.name.toLowerCase().includes(q)) ||
        (m.genericName && m.genericName.toLowerCase().includes(q)) ||
        (m.manufacturer && m.manufacturer.toLowerCase().includes(q))
    );
  }, [medicines, searchQuery]);

  // stockQuantity is kept as a synced mirror of stockInStrips*unitsPerStrip +
  // stockLoose by every write on the backend (routes/cashier.js /sale,
  // routes/medicine.js), so this stays exactly what it always was: the total
  // in base units.
  const getStock = (med) => med.stockQuantity ?? 0;

  const inCartBaseUnits = (medicineId, unitsPerStrip) => {
    const line = cart.find((ci) => ci.medicineId === medicineId);
    return line ? line.stripQty * unitsPerStrip + line.looseQty : 0;
  };

  const addToCart = (med) => addItem(med);

  const removeFromCart = (medicineId) => removeItem(medicineId);

  // Handles both the Strip and the Loose (or single-Qty, for a non-strip-
  // sellable medicine) inputs on a cart line. Live-checks the new value
  // against that line's own known stock purely for the toast/inline-error UX
  // — never trusted for the real deduction, which the backend re-derives from
  // scratch as one atomic operation.
  const handleLineQtyChange = (line, field, rawValue) => {
    const value = Math.max(0, parseInt(rawValue, 10) || 0);
    setLineQty(line.medicineId, { [field]: value });

    const next = { ...line, [field]: value };
    const preview = previewLine(next);
    if (preview.ok && preview.convertedStrips > 0) {
      showToast({
        title: `Auto-converted ${preview.convertedStrips} strip${preview.convertedStrips > 1 ? 's' : ''} to fulfill tablet order.`,
        variant: 'info',
        key: `convert-${line.medicineId}`,
      });
    }
  };

  const formatShiftTime = (d) => {
    if (!d) return '';
    const date = new Date(d);
    return isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  const handleClockIn = async () => {
    setClocking(true);
    try {
      const res = await api.post('/cashier/clock-in');
      const shift = res.data?.data;
      setShift({ isActive: true, clockIn: shift?.clockIn || new Date().toISOString(), loaded: true });
    } catch (error) {
      alert(error.response?.data?.message || error.message || 'Failed to clock in');
    } finally {
      setClocking(false);
    }
  };

  const handleClockOut = async () => {
    if (!window.confirm('End shift? You cannot make sales after clocking out.')) return;
    setClocking(true);
    try {
      await api.post('/cashier/clock-out');
      setShift({ isActive: false, clockIn: null, loaded: true });
      setShowReceipt(false);
      setLastOrder(null);
      // An unfinished sale must not survive the end of a shift.
      clearCart();
      setPaymentMethod(null);
      setAmountTendered('');
      setSearchQuery('');
    } catch (error) {
      alert(error.response?.data?.message || error.message || 'Failed to clock out');
    } finally {
      setClocking(false);
    }
  };

  const hasLineError = cart.some((ci) => !previewLine(ci).ok);
  const cashTenderedInsufficient =
    paymentMethod === 'cash' && (amountTendered === '' || Number(amountTendered) < cartTotal);

  const completeSale = async () => {
    if (cart.length === 0 || !paymentMethod) return;

    // Client-side safety check before hitting the network — the "Complete
    // Sale" button is already disabled while any line fails this, but a
    // fresh check here covers a stock change that landed between renders.
    for (const ci of cart) {
      const preview = previewLine(ci);
      if (!preview.ok) {
        alert(`Insufficient stock for ${ci.name}. Available: ${preview.availableStrips} strips, ${preview.availableLoose} loose.`);
        return;
      }
    }
    if (paymentMethod === 'cash' && (amountTendered === '' || Number(amountTendered) < cartTotal)) {
      alert('Enter an amount received that covers the total.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/cashier/sale', {
        items: cart.map((ci) => ({ medicineId: ci.medicineId, stripQty: ci.stripQty, looseQty: ci.looseQty })),
        paymentMethod,
        // Only the percentage is sent. The rupee amount is recomputed server
        // side from prices read out of the Medicine documents, so a tampered
        // or stale client cannot dictate what was discounted.
        discountPercent,
      });
      setMismatches([]);
      setLastOrder({
        ...res.data,
        paymentMethod,
        amountTendered: paymentMethod === 'cash' ? Number(amountTendered) : null,
      });
      clearCart();
      setPaymentMethod(null);
      setAmountTendered('');
      setShowReceipt(true);
      // The basket matched the assigned order, so it is now Ready rather than a
      // walk-in sale. Drop the reminder — the cashier is free for the next one.
      if (res.data?.code === 'ORDER_READY') setOrderInHand(null);
    } catch (error) {
      const status = error.response?.status;
      const data = error.response?.data;
      if (data?.code === 'ORDER_MISMATCH') {
        // Not a failure — the pick is wrong. Keep the basket exactly as it is so
        // the cashier can correct the offending lines rather than start over.
        setMismatches(Array.isArray(data.mismatches) ? data.mismatches : []);
      } else if (data?.code === 'INSUFFICIENT_STOCK' || status === 409) {
        alert(data?.message || 'Not enough stock for one of these items');
      } else {
        alert('Sale failed: ' + (data?.message || error.message));
      }
    } finally {
      setLoading(false);
    }
  };

  const submitMissedSale = async (e) => {
    e.preventDefault();
    setMissedSaving(true);
    try {
      await missedSaleService.create({
        medicineName: missedSale.medicineName.trim(),
        medicineId: missedSale.medicineId || null,
        requestedQty: Math.max(1, parseInt(missedSale.requestedQty, 10) || 1),
        reason: missedSale.reason,
        customerPhone: missedSale.customerPhone.trim(),
      });
      setMissedSale(null);
      showToast({ title: 'Missed sale logged. Your manager will see it.', variant: 'info', key: 'missed-sale' });
    } catch (error) {
      alert(error?.message || 'Failed to log the missed sale');
    } finally {
      setMissedSaving(false);
    }
  };

  const startNewSale = () => {
    setShowReceipt(false);
    setMismatches([]);
    setLastOrder(null);
    clearCart();
    setPaymentMethod(null);
    setAmountTendered('');
    setSearchQuery('');
  };

  return (
    <div className="pos-page">
      <style>{`
        .pos-page { background: #f0f2f5; min-height: 100%; padding: 24px; box-sizing: border-box; }
        .pos-grid { display: grid; grid-template-columns: 1fr 380px; gap: 24px; align-items: start; }
        .pos-card { background: #fff; border: 1px solid #e5e7eb; border-radius: 14px; box-shadow: 0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04); padding: 20px; }
        .pos-search-wrap { position: relative; margin-bottom: 16px; }
        .pos-search-icon { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: #9ca3af; font-size: 15px; pointer-events: none; }
        .pos-search { width: 100%; padding: 12px 14px 12px 40px; font-size: 15px; border: 2px solid #e5e7eb; border-radius: 10px; box-sizing: border-box; font-family: inherit; transition: border-color 0.15s ease, box-shadow 0.15s ease; }
        .pos-search:focus { outline: none; border-color: #10b981; box-shadow: 0 0 0 3px rgba(16,185,129,0.14); }
        .pos-med:hover { border-color: #a7f3d0; box-shadow: 0 4px 12px rgba(16,185,129,0.12); transform: translateY(-1px); }
        .pos-med { transition: transform 0.12s ease, box-shadow 0.12s ease, border-color 0.12s ease; }
        .pos-cart-count { background: #ecfdf5; color: #059669; font-size: 12px; font-weight: 800; padding: 3px 9px; border-radius: 9999px; margin-left: 6px; }
        .pos-in-cart { font-size: 11.5px; font-weight: 700; color: #059669; }
        .pos-grid-meds { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px; }
        .pos-med { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); padding: 14px; display: flex; flex-direction: column; gap: 8px; }
        .pos-med-thumb { width: 100%; height: 90px; object-fit: cover; border-radius: 8px; background: #f3f4f6; }
        .pos-med-name { font-weight: 700; color: #111827; font-size: 14px; }
        .pos-med-price { color: #059669; font-weight: 700; font-size: 13px; }
        .pos-med-price-loose { color: #6b7280; font-weight: 500; }
        .pos-med-stock { color: #6b7280; font-size: 13px; }
        .pos-med-rack { color: #9ca3af; font-size: 12px; }
        .pos-missed-btn { background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; border-radius: 8px; padding: 9px 14px; font-weight: 700; font-size: 13px; cursor: pointer; white-space: nowrap; }
        .pos-missed-btn:hover { background: #ffedd5; }
        .pos-search-row { display: flex; gap: 10px; align-items: center; margin-bottom: 16px; }
        .pos-search-row .pos-search-wrap { flex: 1; margin-bottom: 0; }
        .pos-modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.55); display: flex; align-items: center; justify-content: center; z-index: 1100; padding: 16px; }
        .pos-modal { background: #fff; border-radius: 14px; width: 100%; max-width: 440px; padding: 20px; box-sizing: border-box; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.2); }
        .pos-modal h3 { margin: 0 0 4px; font-size: 1.1rem; color: #111827; }
        .pos-modal-sub { color: #6b7280; font-size: 13px; margin: 0 0 14px; }
        .pos-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
        .pos-field label { font-size: 12.5px; font-weight: 600; color: #374151; }
        .pos-field input, .pos-field select { padding: 10px 12px; border: 2px solid #d1d5db; border-radius: 8px; font-size: 15px; box-sizing: border-box; font-family: inherit; }
        .pos-field input:focus, .pos-field select:focus { outline: none; border-color: #10b981; box-shadow: 0 0 0 3px rgba(16,185,129,0.14); }
        .pos-modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
        .low-stock-badge { background: #fee2e2; color: #dc2626; font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 9999px; }
        .pos-add-btn { background: linear-gradient(135deg, #10b981, #059669); color: #fff; border: none; border-radius: 8px; padding: 9px 12px; font-weight: 700; cursor: pointer; }
        .pos-add-btn:disabled { background: #d1d5db; cursor: not-allowed; }
        .pos-cart-title { font-size: 18px; font-weight: 700; color: #111827; margin: 0 0 12px; }
        .pos-cart-item { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px; margin-bottom: 10px; overflow: hidden; }
        .pos-cart-item-error { border-color: #fca5a5; background: #fef2f2; }
        .pos-cart-thumb { width: 40px; height: 40px; object-fit: cover; border-radius: 6px; float: left; margin-right: 10px; background: #f3f4f6; }
        .pos-cart-name { font-weight: 600; }
        .pos-cart-qty-inputs { display: flex; gap: 10px; margin-top: 8px; flex-wrap: wrap; }
        .pos-cart-qty-label { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; color: #6b7280; font-weight: 600; flex: 1; min-width: 100px; }
        .pos-cart-qty-label input { width: 100%; padding: 6px 8px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; box-sizing: border-box; }
        .pos-line-error { color: #dc2626; font-size: 12px; font-weight: 600; margin-top: 6px; }
        .pos-cart-line-total { text-align: right; font-weight: 700; margin-top: 8px; }
        .pos-discount { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; }
        .pos-discount label { font-size: 12.5px; font-weight: 600; color: #374151; }
        .pos-discount input { width: 90px; padding: 8px 10px; border: 2px solid #d1d5db; border-radius: 8px; font-size: 15px; text-align: right; box-sizing: border-box; }
        .pos-discount input:focus { outline: none; border-color: #10b981; box-shadow: 0 0 0 3px rgba(16,185,129,0.14); }
        .pos-totals { margin-top: 10px; padding-top: 10px; border-top: 1px solid #e5e7eb; font-size: 14px; }
        .pos-total-row { display: flex; justify-content: space-between; padding: 2px 0; color: #374151; }
        .pos-total-discount { color: #dc2626; font-weight: 700; }
        .pos-cart-total { font-size: 22px; font-weight: 800; color: #059669; margin: 8px 0 12px; border-top: 1px solid #111827; padding-top: 8px; display: flex; justify-content: space-between; }
        .pay-methods { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0; }
        .pay-btn { padding: 16px; font-size: 16px; font-weight: 700; border-radius: 10px; border: 2px solid #d1d5db; background: #fff; cursor: pointer; }
        .pay-btn.selected { border-color: #059669; background: #ecfdf5; color: #059669; }
        .pos-cash-tendered { margin-bottom: 12px; }
        .pos-cash-tendered label { display: block; font-size: 12.5px; font-weight: 600; color: #374151; margin-bottom: 4px; }
        .pos-cash-tendered input { width: 100%; padding: 10px 12px; border: 2px solid #d1d5db; border-radius: 8px; font-size: 15px; box-sizing: border-box; }
        .pos-change-due { margin-top: 6px; font-weight: 700; color: #059669; }
        .btn-green { background: linear-gradient(135deg, #10b981, #059669); color: #fff; padding: 14px 32px; border-radius: 10px; font-weight: 700; font-size: 15px; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(16,185,129,0.25); }
        .btn-green:disabled { background: #d1d5db; box-shadow: none; cursor: not-allowed; }
        .btn-outline { border: 1px solid #d1d5db; background: #fff; color: #374151; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; }
        .pos-shiftbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); padding: 12px 16px; margin-bottom: 20px; flex-wrap: wrap; }
        .shift-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; display: inline-block; box-shadow: 0 0 0 3px rgba(34,197,94,0.15); }
        .pos-clockout { border: 1px solid #fecaca; background: #fef2f2; color: #dc2626; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; }
        .pos-clockout:disabled { opacity: 0.6; cursor: not-allowed; }
        .pos-blocked-banner { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 12px; padding: 24px; text-align: center; font-weight: 700; font-size: 15px; }
        .pos-blocked-banner .pos-blocked-sub { font-weight: 500; font-size: 13.5px; color: #b91c1c; margin-top: 6px; }
        .empty-cart { text-align: center; color: #9ca3af; padding: 40px 10px; }
        @media (max-width: 768px) { .pos-grid { grid-template-columns: 1fr; } }
      `}</style>
      {!isShiftActive ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 'calc(100vh - 48px)' }}>
          <div style={{ background: '#fff', borderRadius: '16px', boxShadow: '0 10px 40px rgba(0,0,0,0.10)', padding: '48px 40px', textAlign: 'center', maxWidth: '420px', width: '100%', boxSizing: 'border-box' }}>
            <div style={{ fontSize: '3rem', marginBottom: '8px' }}>🕐</div>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#111827', margin: '0 0 8px' }}>Ready to sell?</h2>
            <p style={{ color: '#6b7280', margin: '0 0 20px' }}>You must clock in before making sales</p>
            <button
              className="btn-green"
              style={{ fontSize: '17px', padding: '16px 44px' }}
              disabled={clocking}
              onClick={handleClockIn}
            >
              {clocking ? 'Clocking in...' : '▶ Clock In'}
            </button>
            <div style={{ marginTop: '20px', fontSize: '1.05rem', fontWeight: 700, color: '#374151' }}>
              {currentTime.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="pos-shiftbar">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#059669' }}>
              <span className="shift-dot"></span>
              On Shift — Started at {formatShiftTime(shiftStartTime)}
            </span>
            <button
              className="pos-clockout"
              disabled={clocking}
              onClick={handleClockOut}
            >
              {clocking ? 'Clocking out...' : '⏹ Clock Out'}
            </button>
          </div>
        {orderInHand && (
          <div className="pos-inhand-banner">
            <div className="pos-inhand-head">
              📦 Packing order #{orderInHand.orderId}
              <span className="pos-inhand-sub">
                Scan or add exactly these items, then complete the sale to check
                your pick and mark the order Ready.
              </span>
            </div>
            <ul className="pos-inhand-items">
              {(orderInHand.items || []).map((it) => (
                <li key={it.medicineId?._id || it.medicineId || it.name}>
                  <span className="pos-inhand-qty">{it.quantity}×</span> {it.name}
                </li>
              ))}
            </ul>
          </div>
        )}

        {mismatches.length > 0 && (
          <div className="pos-mismatch-banner" role="alert">
            <div className="pos-mismatch-head">
              ⚠️ This doesn&apos;t match order #{orderInHand?.orderId}.
            </div>
            <table className="pos-mismatch-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>You picked</th>
                  <th>Order needs</th>
                </tr>
              </thead>
              <tbody>
                {mismatches.map((m) => (
                  <tr key={m.medicineId}>
                    <td>{m.name}</td>
                    <td className={m.picked > m.required ? 'pos-mm-over' : 'pos-mm-under'}>{m.picked}</td>
                    <td>{m.required}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pos-mismatch-foot">
              Your basket has been kept — fix the lines above and complete the sale again.
            </div>
          </div>
        )}

        <div className="pos-grid">
          <div className="pos-card">
            <div className="pos-search-row">
              <div className="pos-search-wrap">
                <span className="pos-search-icon">🔍</span>
                <input
                  className="pos-search"
                  placeholder="Search medicines by name, generic or manufacturer…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              {/* Prefilled from whatever is in the search box — the common case
                  is a cashier who just searched for something and found nothing. */}
              <button
                className="pos-missed-btn"
                onClick={() => setMissedSale({
                  medicineName: searchQuery.trim(),
                  medicineId: '',
                  requestedQty: '1',
                  reason: searchQuery.trim() ? 'not_stocked' : 'out_of_stock',
                  customerPhone: '',
                })}
              >
                📝 Missed Sale
              </button>
            </div>
            {filteredMedicines.length === 0 ? (
              <div className="empty-cart">
                <div style={{ fontSize: '2.5rem' }}>🔍</div>
                <p>No medicines match “{searchQuery}”.</p>
              </div>
            ) : (
            <div className="pos-grid-meds">
              {filteredMedicines.map((med) => {
                const stock = getStock(med);
                const unitsPerStrip = med.unitsPerStrip || 1;
                const inCart = inCartBaseUnits(med._id, unitsPerStrip);
                const medImg = getMedicineImage(med);
                // stripPrice defaults to null on a medicine nobody has opened
                // the updated Add/Edit form for yet — fall back to the legacy
                // price, same rule the backend applies.
                const stripPrice = med.stripPrice ?? med.price ?? 0;
                return (
                  <div className="pos-med" key={med._id}>
                    {medImg && (
                      <img
                        src={medImg}
                        alt={med.name}
                        className="pos-med-thumb"
                        onError={(e) => e.target.style.display = 'none'}
                      />
                    )}
                    <div className="pos-med-name">{med.name}</div>
                    {/* Nothing at all when unset — an empty placeholder would
                        just be noise on every medicine not yet located. */}
                    {med.rackLocation && (
                      <div className="pos-med-rack">📍 {med.rackLocation}</div>
                    )}
                    <div className="pos-med-price">
                      Rs {stripPrice}{med.sellableLoose ? '/strip' : ''}
                      {med.sellableLoose && (
                        <span className="pos-med-price-loose"> · Rs {med.loosePrice ?? 0}/tab</span>
                      )}
                    </div>
                    <div className="pos-med-stock">
                      Stock: {stock} units
                      {inCart > 0 && <span className="pos-in-cart"> · {inCart} in cart</span>}
                    </div>
                    {stock <= 5 && stock > 0 && <span className="low-stock-badge">Low Stock</span>}
                    {stock === 0 && <span className="low-stock-badge">Out of Stock</span>}
                    <button
                      className="pos-add-btn"
                      disabled={stock === 0 || inCart >= stock}
                      onClick={() => addToCart(med)}
                    >
                      {inCart >= stock && stock > 0 ? 'Max in cart' : '+ Add to Cart'}
                    </button>
                    {/* The moment it matters most: it is on the shelf list but
                        there is none left, so log the demand right here. */}
                    {stock === 0 && (
                      <button
                        className="pos-missed-btn"
                        onClick={() => setMissedSale({
                          medicineName: med.name,
                          medicineId: med._id,
                          requestedQty: '1',
                          reason: 'out_of_stock',
                          customerPhone: '',
                        })}
                      >
                        📝 Log Missed Sale
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            )}
          </div>

          <div className="pos-card">
            <h3 className="pos-cart-title">
              🛒 Current Sale
              {cart.length > 0 && <span className="pos-cart-count">{cart.length}</span>}
            </h3>
            {cart.length === 0 ? (
              <div className="empty-cart">
                <div style={{ fontSize: '2.5rem' }}>🛒</div>
                <p>Scan or search medicines to start</p>
              </div>
            ) : (
              <div>
                {cart.map((ci) => {
                  const preview = previewLine(ci);
                  const total = ci.stripQty * ci.stripPrice + ci.looseQty * ci.loosePrice;
                  // The cart line itself deliberately carries only what a sale
                  // needs (see cashier/cartStore.js) — image isn't part of
                  // that shape, so look the full record up from the medicines
                  // already fetched for the grid rather than widening the
                  // cart line's shape for a thumbnail.
                  const fullMed = medicines.find((m) => m._id === ci.medicineId);
                  const cartImg = getMedicineImage(fullMed || ci);
                  return (
                    <div className={`pos-cart-item${!preview.ok ? ' pos-cart-item-error' : ''}`} key={ci.medicineId}>
                      {cartImg && (
                        <img
                          src={cartImg}
                          alt={ci.name}
                          className="pos-cart-thumb"
                          onError={(e) => e.target.style.display = 'none'}
                        />
                      )}
                      <div className="pos-cart-name">{ci.name}</div>
                      <div className="pos-cart-qty-inputs">
                        <label className="pos-cart-qty-label">
                          <span>{ci.sellableLoose ? 'Strip' : 'Qty'} @ Rs {ci.stripPrice}</span>
                          <input
                            type="number"
                            min="0"
                            value={ci.stripQty}
                            onChange={(e) => handleLineQtyChange(ci, 'stripQty', e.target.value)}
                          />
                        </label>
                        {ci.sellableLoose && (
                          <label className="pos-cart-qty-label">
                            <span>Loose Tablet @ Rs {ci.loosePrice}</span>
                            <input
                              type="number"
                              min="0"
                              value={ci.looseQty}
                              onChange={(e) => handleLineQtyChange(ci, 'looseQty', e.target.value)}
                            />
                          </label>
                        )}
                      </div>
                      {!preview.ok && (
                        <div className="pos-line-error">
                          Insufficient stock. Available: {preview.availableStrips} strips, {preview.availableLoose} loose.
                        </div>
                      )}
                      <div className="pos-cart-line-total">Rs {total.toFixed(2)}</div>
                      <button className="btn-outline" style={{ marginTop: '8px' }} onClick={() => removeFromCart(ci.medicineId)}>
                        🗑️ Remove
                      </button>
                    </div>
                  );
                })}
                {/* Cart-level discount — optional, defaults to 0, percentage
                    only. Sits above the totals so the breakdown reads in the
                    order it is applied. The server recomputes the rupee
                    amount from this percentage and is the only authority on
                    what was actually discounted. */}
                <div className="pos-discount">
                  <label htmlFor="discountPercent">Discount (%)</label>
                  <input
                    id="discountPercent"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={discountPercent === 0 ? '' : discountPercent}
                    placeholder="0"
                    onChange={(e) => setDiscountPercent(e.target.value)}
                  />
                </div>

                <div className="pos-totals">
                  <div className="pos-total-row">
                    <span>Subtotal</span>
                    <span>Rs {cartSubtotal.toFixed(2)}</span>
                  </div>
                  {discountAmount > 0 && (
                    <div className="pos-total-row pos-total-discount">
                      <span>Discount ({discountPercent}%)</span>
                      <span>-Rs {discountAmount.toFixed(2)}</span>
                    </div>
                  )}
                </div>
                <div className="pos-cart-total">
                  <span>Total</span>
                  <span>Rs {cartTotal.toFixed(2)}</span>
                </div>

                <div className="pay-methods">
                  <button
                    className={"pay-btn" + (paymentMethod === 'cash' ? ' selected' : '')}
                    onClick={() => setPaymentMethod('cash')}
                  >
                    Cash 💵
                  </button>
                  <button
                    className={"pay-btn" + (paymentMethod === 'card' ? ' selected' : '')}
                    onClick={() => setPaymentMethod('card')}
                  >
                    Card 💳
                  </button>
                </div>

                {paymentMethod === 'cash' && (
                  <div className="pos-cash-tendered">
                    <label htmlFor="amountTendered">Amount Received (Rs)</label>
                    <input
                      id="amountTendered"
                      type="number"
                      min="0"
                      step="0.01"
                      value={amountTendered}
                      onChange={(e) => setAmountTendered(e.target.value)}
                      placeholder={cartTotal.toFixed(2)}
                    />
                    {amountTendered !== '' && Number(amountTendered) >= cartTotal && (
                      <div className="pos-change-due">Change Due: Rs {(Number(amountTendered) - cartTotal).toFixed(2)}</div>
                    )}
                  </div>
                )}

                <button
                  className="btn-green complete-sale-btn"
                  style={{ width: '100%' }}
                  disabled={cart.length === 0 || !paymentMethod || loading || hasLineError || cashTenderedInsufficient}
                  onClick={completeSale}
                >
                  {loading
                    ? 'Processing...'
                    : orderInHand
                      ? `Check & Mark Order #${orderInHand.orderId} Ready`
                      : 'Complete Sale'}
                </button>
              </div>
            )}
          </div>
        </div>
        </>
      )}

      {/* ── Missed sale modal ──
          Deliberately available whether or not a shift is active and whatever
          is in the cart: the customer asking for something we don't have is
          not part of any sale, and making it wait on one would mean the busiest
          moments are exactly when it never gets logged. */}
      {missedSale && (
        <div className="pos-modal-overlay" onClick={() => setMissedSale(null)}>
          <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Log a Missed Sale</h3>
            <p className="pos-modal-sub">
              Something a customer asked for and left without. Your manager sees these to decide what to order.
            </p>
            <form onSubmit={submitMissedSale}>
              <div className="pos-field">
                <label htmlFor="ms-name">Medicine asked for *</label>
                <input
                  id="ms-name"
                  type="text"
                  required
                  autoFocus
                  value={missedSale.medicineName}
                  onChange={(e) => setMissedSale((m) => ({ ...m, medicineName: e.target.value, medicineId: '' }))}
                  placeholder="e.g. Brufen 400mg"
                />
              </div>
              <div className="pos-field">
                <label htmlFor="ms-qty">Quantity requested *</label>
                <input
                  id="ms-qty"
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={missedSale.requestedQty}
                  onChange={(e) => setMissedSale((m) => ({ ...m, requestedQty: e.target.value }))}
                />
              </div>
              <div className="pos-field">
                <label htmlFor="ms-reason">Reason *</label>
                <select
                  id="ms-reason"
                  value={missedSale.reason}
                  onChange={(e) => setMissedSale((m) => ({ ...m, reason: e.target.value }))}
                >
                  <option value="out_of_stock">Out of stock</option>
                  <option value="not_stocked">We don&apos;t stock it</option>
                  <option value="wrong_brand">Wanted a different brand</option>
                  <option value="price_too_high">Price too high</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="pos-field">
                <label htmlFor="ms-phone">Customer phone (optional)</label>
                <input
                  id="ms-phone"
                  type="text"
                  value={missedSale.customerPhone}
                  onChange={(e) => setMissedSale((m) => ({ ...m, customerPhone: e.target.value }))}
                  placeholder="To call them back when it arrives"
                />
              </div>
              <div className="pos-modal-actions">
                <button type="button" className="btn-outline" onClick={() => setMissedSale(null)}>Cancel</button>
                <button type="submit" className="btn-green" disabled={missedSaving}>
                  {missedSaving ? 'Saving…' : 'Log Missed Sale'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showReceipt && lastOrder && (
        <Receipt
          pharmacy={pharmacyInfo}
          order={lastOrder}
          cashierName={user?.name}
          amountTendered={lastOrder.amountTendered}
          onClose={startNewSale}
        />
      )}
    </div>
  );
}

import { useState, useEffect, useMemo, useSyncExternalStore } from 'react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { getMedicineImage } from '../utils/getMedicineImage';
import { sellingLevels, formatStock } from '../utils/packLevels';
import { showToast } from '../utils/toastStore';
import { confirmAction } from '../utils/confirmStore';
import missedSaleService from '../services/missedSale.service';
import customerService from '../services/customer.service';
import CreditOverrideFlow from './CreditOverrideFlow';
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
  setLineUnitQty,
  lineBaseQty,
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

// Every field present from the outset. Building this object piecemeal (e.g.
// only { error } on a server rejection) would leave inputs with value=undefined
// — React then treats them as uncontrolled and warns the moment one is typed
// into.
const BLANK_CONTROLLED_PROMPT = {
  patientName: '',
  patientCNIC: '',
  prescriptionRefNumber: '',
  doctorName: '',
  doctorPMDC: '',
  error: '',
};

const fmtExpiry = (d) => {
  if (!d) return '—';
  const date = new Date(d);
  return isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

// Purely a UX preview — the backend re-runs the identical check as an atomic
// database operation (in base units, Batch F2) and is the only thing that
// ever actually deducts stock. ci.stockInBase is a snapshot taken when the
// line was added / last refreshed from a socket update, not a live read.
const previewLine = (ci) => {
  const wanted = lineBaseQty(ci);
  const available = ci.stockInBase || 0;
  return { ok: wanted <= available, wanted, available };
};

export default function PosScreen() {
  const { user } = useAuth();
  const { inventoryUpdates, clearInventoryUpdate, orderUpdateFlag } = useSocket();
  // The assigned order this cashier is packing, if any. While one is in hand
  // the till belongs to it: the basket is checked against the order rather than
  // rung up as a walk-in.
  const [orderInHand, setOrderInHand] = useState(null);
  // Per-line "you picked X, the order wants Y" rows from a refused check.
  const [mismatches, setMismatches] = useState([]);
  // Units of the packing order the cashier could not find, keyed by medicine id
  // and counted in the same units the packing bar shows. They come off what the
  // basket has to match, and are recorded as missed sales when the sale completes.
  // Keyed to the order they were entered for, so picking up a different order
  // never inherits the last one's shortfall.
  const [shortfallState, setShortfallState] = useState({ orderId: null, qty: {} });
  const shortfalls = shortfallState.orderId === orderInHand?._id ? shortfallState.qty : {};
  const setShortfall = (medicineId, qty) => setShortfallState({
    orderId: orderInHand?._id,
    qty: { ...shortfalls, [medicineId]: qty },
  });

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

  // ─── Batch D — FEFO ───
  // Lots per medicine, earliest expiry first, fetched when a line enters the
  // cart. The first row is what the sale WILL draw from unless overridden, so
  // showing it is showing the truth rather than a guess.
  const [batchesByMedicine, setBatchesByMedicine] = useState({});
  // { medicineId: batchId } — only set when the cashier picks a lot by hand.
  const [batchOverrides, setBatchOverrides] = useState({});

  // ─── Batch D — controlled drug gate ───
  // Holds the patient/prescriber details while the modal is open. The server
  // enforces the same requirement independently; this is the humane half.
  const [controlledPrompt, setControlledPrompt] = useState(null);

  // ─── Batch E1 — credit sale (udhaar) ───
  const [isCreditSale, setIsCreditSale] = useState(false);
  const [creditCustomer, setCreditCustomer] = useState(null);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerResults, setCustomerResults] = useState([]);
  const [quickCreate, setQuickCreate] = useState(null);
  // Set once a manager has approved going over the limit. Holds only the
  // requestId — the till never learns anything else about the approval.
  const [creditOverrideId, setCreditOverrideId] = useState(null);
  const [showOverrideFlow, setShowOverrideFlow] = useState(false);
  const [creditError, setCreditError] = useState('');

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
        showToast({ title: 'Failed to load medicines: ' + (error.response?.data?.message || error.message), variant: 'warning' });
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
          stockInBase: update.newStockInBase ?? med.stockInBase,
        };
      })
    );
    inventoryUpdates.forEach((u) => {
      if (!u.medicineId) return;
      updateLineStock(u.medicineId, { stockInBase: u.newStockInBase });
      clearInventoryUpdate(u.medicineId);
    });
  }, [inventoryUpdates, clearInventoryUpdate]);

  // Fetch the available lots for anything in the cart. Only cart lines, not the
  // whole grid: a pharmacy can have hundreds of medicines and this is only ever
  // needed for what is actually being sold.
  useEffect(() => {
    const missing = cart
      .map((ci) => ci.medicineId)
      .filter((id) => batchesByMedicine[id] === undefined);
    if (missing.length === 0) return;

    let cancelled = false;
    Promise.all(
      missing.map((id) =>
        api.get(`/cashier/medicines/${id}/batches`)
          .then((res) => [id, res.data?.data || []])
          // A medicine with no lots (pre-purchase-order stock) legitimately
          // returns nothing; an outright failure is treated the same way, since
          // the sale falls back to the aggregate either way.
          .catch(() => [id, []])
      )
    ).then((pairs) => {
      if (cancelled) return;
      setBatchesByMedicine((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => { cancelled = true; };
  }, [cart, batchesByMedicine]);

  // Customer search while the credit toggle is on. Debounced so typing a phone
  // number does not fire a request per keystroke.
  useEffect(() => {
    if (!isCreditSale || creditCustomer) return undefined;
    let cancelled = false;
    const t = setTimeout(() => {
      customerService.search(customerQuery)
        .then((res) => { if (!cancelled) setCustomerResults(res?.data || []); })
        .catch(() => { if (!cancelled) setCustomerResults([]); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [isCreditSale, creditCustomer, customerQuery]);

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

  // stockInBase is Batch F2's authoritative base-unit count; stockQuantity is
  // its legacy mirror (kept in step by every backend write) for anything not
  // yet reading the new field.
  const getStock = (med) => med.stockInBase ?? med.stockQuantity ?? 0;

  // What the order in hand needs, per medicine. Its stock was deducted when the
  // customer ordered, so the till's free stock does not include these units —
  // checking the pick against free stock would wrongly block an item the order
  // legitimately needs. The server confirms the pick against the order itself.
  const packingNeeds = useMemo(() => {
    const needs = new Map();
    for (const it of orderInHand?.items || []) {
      const id = String(it.medicineId?._id || it.medicineId || '');
      if (id) needs.set(id, (needs.get(id) || 0) + (Number(it.quantity) || 0));
    }
    return needs;
  }, [orderInHand]);

  // Units of this medicine the packer still has to put in the basket, or null
  // when it is not part of the order in hand.
  const packingRequired = (medicineId) => {
    if (!packingNeeds.has(String(medicineId))) return null;
    return Math.max(0, packingNeeds.get(String(medicineId)) - (Number(shortfalls[medicineId]) || 0));
  };

  const lineCheck = (ci) => (packingNeeds.has(String(ci.medicineId))
    ? { ok: true, wanted: lineBaseQty(ci), available: ci.stockInBase || 0 }
    : previewLine(ci));

  const inCartBaseUnits = (medicineId) => {
    const line = cart.find((ci) => ci.medicineId === medicineId);
    return line ? lineBaseQty(line) : 0;
  };

  const addToCart = (med) => addItem(med);

  const removeFromCart = (medicineId) => removeItem(medicineId);

  // One unit row's quantity on a cart line — the POS panel renders one input
  // per selling level (Strip, Tablet, Box, ...), all editable independently.
  // Live-checked against that line's own known stock purely for the inline-
  // error UX — never trusted for the real deduction, which the backend
  // re-derives from scratch as one atomic operation.
  const handleLineUnitQtyChange = (line, unitName, rawValue) => {
    const value = Math.max(0, parseInt(rawValue, 10) || 0);
    setLineUnitQty(line.medicineId, unitName, value);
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
      showToast({ title: error.response?.data?.message || error.message || 'Failed to clock in', variant: 'warning' });
    } finally {
      setClocking(false);
    }
  };

  const handleClockOut = async () => {
    const confirmed = await confirmAction({
      title: 'End shift?',
      message: 'You cannot make sales after clocking out.',
      confirmText: 'End Shift',
      cancelText: 'Cancel',
      danger: true,
    });
    if (!confirmed) return;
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
      showToast({ title: error.response?.data?.message || error.message || 'Failed to clock out', variant: 'warning' });
    } finally {
      setClocking(false);
    }
  };

  const hasLineError = cart.some((ci) => !lineCheck(ci).ok);
  const cashTenderedInsufficient =
    paymentMethod === 'cash' && (amountTendered === '' || Number(amountTendered) < cartTotal);

  // Any controlled item in the basket? The server refuses the sale without
  // patient details regardless, so this is about telling the cashier WHY
  // before they press the button rather than after.
  const controlledInCart = useMemo(
    () => cart.filter((ci) => medicines.find((m) => m._id === ci.medicineId)?.isControlledDrug),
    [cart, medicines]
  );

  // What this sale would do to the customer's khata. Purely for the till's
  // own messaging — the server recomputes all of it and is the only thing that
  // decides whether the sale is allowed.
  const creditPreview = useMemo(() => {
    if (!isCreditSale || !creditCustomer) return null;
    const limit = Number(creditCustomer.creditLimit) || 0;
    const balance = Number(creditCustomer.currentBalance) || 0;
    const wouldOwe = Math.round((balance + cartTotal) * 100) / 100;
    return {
      limit,
      balance,
      wouldOwe,
      // What would remain AFTER this sale, not before it — "still available"
      // next to a post-sale figure has to describe the same moment, or it
      // reads as though the whole limit survives the purchase.
      available: Math.round((limit - wouldOwe) * 100) / 100,
      overLimitBy: Math.round((wouldOwe - limit) * 100) / 100,
      noLimitSet: limit <= 0,
      exceeds: limit > 0 && wouldOwe > limit,
    };
  }, [isCreditSale, creditCustomer, cartTotal]);

  const completeSale = async (controlledDrugInfo = null, overrideIdArg = null) => {
    if (cart.length === 0 || !paymentMethod) return;

    // ─── Credit gates, before anything is submitted ───
    if (isCreditSale) {
      if (!creditCustomer) {
        setCreditError('Choose a customer for this credit sale.');
        return;
      }
      if (creditPreview?.noLimitSet) {
        setCreditError("No credit limit set. Ask a manager to configure this customer's credit limit before proceeding.");
        return;
      }
      // Over the limit and not yet approved → hand off to the isolated
      // override flow (which E2 replaces wholesale).
      const activeOverride = overrideIdArg || creditOverrideId;
      if (creditPreview?.exceeds && !activeOverride) {
        setShowOverrideFlow(true);
        return;
      }
    }

    // Gate: a controlled drug cannot be rung up until the register details
    // exist. Opens the modal instead of submitting; the modal calls back into
    // this same function with the details filled in.
    if (controlledInCart.length > 0 && !controlledDrugInfo) {
      setControlledPrompt({ ...BLANK_CONTROLLED_PROMPT });
      return;
    }

    // Client-side safety check before hitting the network — the "Complete
    // Sale" button is already disabled while any line fails this, but a
    // fresh check here covers a stock change that landed between renders.
    for (const ci of cart) {
      const preview = lineCheck(ci);
      if (!preview.ok) {
        showToast({ title: `Insufficient stock for ${ci.name}. Available: ${formatStock(preview.available, ci.packLevels)}.`, variant: 'warning' });
        return;
      }
    }
    // Skipped for a credit sale: nothing is tendered at the till, so demanding
    // an amount received would make an udhaar sale impossible to complete.
    if (!isCreditSale && paymentMethod === 'cash'
        && (amountTendered === '' || Number(amountTendered) < cartTotal)) {
      showToast({ title: 'Enter an amount received that covers the total.', variant: 'warning' });
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/cashier/sale', {
        // Batch F2 — each line sends every unit row with a quantity, the
        // backend ignores anything at 0.
        items: cart.map((ci) => ({
          medicineId: ci.medicineId,
          units: ci.units.filter((u) => u.quantity > 0).map((u) => ({ unitName: u.unitName, quantity: u.quantity })),
        })),
        paymentMethod,
        // Only the percentage is sent. The rupee amount is recomputed server
        // side from prices read out of the Medicine documents, so a tampered
        // or stale client cannot dictate what was discounted.
        discountPercent,
        // Only ids. Whether a lot exists, belongs here and holds enough is all
        // decided server-side.
        batchOverrides,
        controlledDrugInfo,
        // ─── Batch E1 — credit sale ───
        // Only the customer id and the approval's requestId are sent. Limits,
        // balances and whether the approval is still valid are all decided
        // server-side.
        isCreditSale,
        ...(isCreditSale ? {
          customerId: creditCustomer._id,
          creditOverrideId: overrideIdArg || creditOverrideId || undefined,
        } : {}),
        // Units of the packing order that could not be supplied. The server checks
        // that picked + short equals what was ordered, logs the misses and tells
        // the customer.
        ...(orderInHand ? {
          shortfalls: Object.entries(shortfalls)
            .filter(([, qty]) => Number(qty) > 0)
            .map(([medicineId, quantity]) => ({ medicineId, quantity: Number(quantity) })),
        } : {}),
      });
      setMismatches([]);
      setShortfallState({ orderId: null, qty: {} });
      setLastOrder({
        ...res.data,
        paymentMethod,
        amountTendered: paymentMethod === 'cash' ? Number(amountTendered) : null,
      });
      clearCart();
      setPaymentMethod(null);
      setAmountTendered('');
      setBatchOverrides({});
      setBatchesByMedicine({});
      setControlledPrompt(null);
      setIsCreditSale(false);
      setCreditCustomer(null);
      setCustomerQuery('');
      setCreditOverrideId(null);
      setShowOverrideFlow(false);
      setCreditError('');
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
      } else if (data?.code === 'BATCH_OVERRIDE_REJECTED' || data?.code === 'BATCH_CONFLICT') {
        // The chosen lot cannot cover the line. Deliberately NOT falling back
        // to FEFO for the remainder — the cashier picked that lot on purpose.
        showToast({ title: data.message, variant: 'warning' });
      } else if (data?.error === 'CREDIT_LIMIT_EXCEEDED') {
        // The server is the authority; if it says over-limit, open the flow
        // even when the till's own preview thought otherwise.
        setCreditError(data.message);
        setCreditOverrideId(null);
        setShowOverrideFlow(true);
      } else if (['NO_CREDIT_LIMIT', 'CUSTOMER_REQUIRED', 'CUSTOMER_DISABLED',
        'OVERRIDE_INVALID', 'OVERRIDE_EXPIRED', 'OVERRIDE_ALREADY_USED',
        'OVERRIDE_APPROVER_INVALID'].includes(data?.code)) {
        setCreditError(data.message);
        setCreditOverrideId(null);
      } else if (data?.code === 'CONTROLLED_DRUG_INFO_REQUIRED' || data?.code === 'INVALID_CNIC') {
        setControlledPrompt((prev) => ({ ...BLANK_CONTROLLED_PROMPT, ...(prev || {}), error: data.message }));
      } else if (data?.code === 'INSUFFICIENT_STOCK' || status === 409) {
        showToast({ title: data?.message || 'Not enough stock for one of these items', variant: 'warning' });
      } else {
        showToast({ title: 'Sale failed: ' + (data?.message || error.message), variant: 'warning' });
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
      showToast({ title: error?.message || 'Failed to log the missed sale', variant: 'warning' });
    } finally {
      setMissedSaving(false);
    }
  };

  const startNewSale = () => {
    setShowReceipt(false);
    setMismatches([]);
    setLastOrder(null);
    setBatchOverrides({});
    setBatchesByMedicine({});
    setControlledPrompt(null);
    setIsCreditSale(false);
    setCreditCustomer(null);
    setCustomerQuery('');
    setCreditOverrideId(null);
    setShowOverrideFlow(false);
    setCreditError('');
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
        .pos-batch-line { font-size: 11.5px; color: #6b7280; margin-top: 6px; }
        .pos-batch-line.overridden { color: #92400e; font-weight: 700; }
        .pos-batch-legacy { font-size: 11.5px; color: #9ca3af; margin-top: 6px; font-style: italic; }
        .pos-batch-select { width: 100%; margin-top: 6px; padding: 6px 8px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 12.5px; box-sizing: border-box; font-family: inherit; }
        .pos-ctrl-badge { display: inline-block; background: #fee2e2; color: #991b1b; font-size: 10.5px; font-weight: 800; padding: 1px 7px; border-radius: 999px; margin-left: 6px; white-space: nowrap; }
        .pos-ctrl-banner { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 8px; padding: 10px 12px; margin: 10px 0; font-size: 12.5px; font-weight: 600; }
        .pos-modal-error { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 8px; padding: 9px 12px; margin-bottom: 12px; font-size: 12.5px; font-weight: 600; }
        .pos-modal-wide { max-width: 520px; }
        .pos-field-hint { font-size: 11.5px; color: #6b7280; }
        .pos-credit-toggle { display: flex; align-items: center; gap: 8px; margin-top: 12px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600; color: #374151; }
        .pos-credit-toggle.on { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
        .pos-credit-toggle input { width: 16px; height: 16px; cursor: pointer; }
        .pos-credit-box { border: 1px solid #fcd34d; background: #fffbeb; border-radius: 8px; padding: 12px; margin-top: 10px; }
        .pos-credit-search { width: 100%; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 13.5px; box-sizing: border-box; font-family: inherit; }
        .pos-credit-results { max-height: 160px; overflow-y: auto; margin-top: 8px; border: 1px solid #fde68a; border-radius: 6px; background: #fff; }
        .pos-credit-result { display: block; width: 100%; text-align: left; padding: 8px 10px; border: none; border-bottom: 1px solid #f3f4f6; background: none; cursor: pointer; font-size: 13px; }
        .pos-credit-result:hover { background: #fffbeb; }
        .pos-credit-result:last-child { border-bottom: none; }
        .pos-credit-empty { padding: 10px; font-size: 12.5px; color: #92400e; }
        .pos-credit-chosen { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
        .pos-credit-name { font-weight: 800; color: #111827; font-size: 14px; }
        .pos-credit-fig { font-size: 12.5px; color: #92400e; margin-top: 2px; }
        .pos-credit-warn { color: #b91c1c; font-weight: 700; }
        .pos-credit-ok { color: #047857; font-weight: 700; }
        .pos-credit-change { background: none; border: none; color: #1d4ed8; font-size: 12.5px; font-weight: 700; cursor: pointer; padding: 0; }
        .pos-credit-approved { background: #d1fae5; border: 1px solid #6ee7b7; color: #065f46; border-radius: 6px; padding: 8px 10px; margin-top: 8px; font-size: 12.5px; font-weight: 700; }
        .pos-lockout { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 8px; padding: 12px; font-size: 13px; text-align: center; }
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
                your pick and mark the order Ready. If something can&apos;t be
                supplied, enter how many are missing — it is logged as a missed
                sale and the customer is told.
              </span>
            </div>
            <ul className="pos-inhand-items">
              {(orderInHand.items || []).map((it) => {
                const id = String(it.medicineId?._id || it.medicineId || '');
                const short = Number(shortfalls[id]) || 0;
                return (
                  <li key={id || it.name}>
                    <span className="pos-inhand-qty">{it.quantity - short}×</span> {it.name}
                    {short > 0 && (
                      <span className="pos-inhand-short"> ({short} short — missed sale)</span>
                    )}
                    <label className="pos-inhand-short-input">
                      Missing
                      <input
                        type="number"
                        min="0"
                        max={it.quantity}
                        value={short}
                        onChange={(e) => {
                          const v = Math.min(it.quantity, Math.max(0, parseInt(e.target.value, 10) || 0));
                          setShortfall(id, v);
                        }}
                      />
                    </label>
                  </li>
                );
              })}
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
                const inCart = inCartBaseUnits(med._id);
                const medImg = getMedicineImage(med);
                // Batch F2 — every selling level, smallest first; base unit is
                // always [0], the next-largest (usually Strip) [1] if there is
                // one. Mirrors backend/utils/baseUnits.js's effectivePackLevels.
                const levels = [...sellingLevels(med)].reverse();
                const baseLevel = levels[0];
                const nextLevel = levels[1];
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
                      Rs {baseLevel.price}/{baseLevel.unitName}
                      {nextLevel && (
                        <span className="pos-med-price-loose"> · Rs {nextLevel.price}/{nextLevel.unitName}</span>
                      )}
                    </div>
                    <div className="pos-med-stock">
                      Stock: {formatStock(stock, levels)}
                      {inCart > 0 && <span className="pos-in-cart"> · {inCart} in cart</span>}
                    </div>
                    {stock <= 5 && stock > 0 && <span className="low-stock-badge">Low Stock</span>}
                    {stock === 0 && <span className="low-stock-badge">Out of Stock</span>}
                    {(() => {
                      // An item on the order being packed is limited by what the
                      // order needs, not by free stock (already deducted at checkout).
                      const required = packingRequired(med._id);
                      const atMax = required !== null ? inCart >= required : inCart >= stock;
                      const blocked = required !== null ? atMax : (stock === 0 || atMax);
                      return (
                        <button
                          className="pos-add-btn"
                          disabled={blocked}
                          onClick={() => addToCart(med)}
                        >
                          {atMax && (required !== null || stock > 0) ? 'Max in cart' : '+ Add to Cart'}
                        </button>
                      );
                    })()}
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
                  const preview = lineCheck(ci);
                  const total = ci.units.reduce((sum, u) => {
                    const level = ci.packLevels.find((l) => l.unitName === u.unitName);
                    return sum + u.quantity * (level?.price || 0);
                  }, 0);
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
                      <div className="pos-cart-name">
                        {ci.name}
                        {medicines.find((m) => m._id === ci.medicineId)?.isControlledDrug && (
                          <span className="pos-ctrl-badge">CONTROLLED</span>
                        )}
                      </div>
                      <div className="pos-cart-qty-inputs">
                        {/* One row per selling level this medicine has (Strip,
                            Tablet, Box, ...) — all editable at once, so "2
                            Strip + 3 Tablet" is one line, not two. */}
                        {ci.packLevels.map((level) => {
                          const unit = ci.units.find((u) => u.unitName === level.unitName);
                          return (
                            <label className="pos-cart-qty-label" key={level.unitName}>
                              <span>{level.unitName} @ Rs {level.price}</span>
                              <input
                                type="number"
                                min="0"
                                value={unit?.quantity ?? 0}
                                onChange={(e) => handleLineUnitQtyChange(ci, level.unitName, e.target.value)}
                              />
                            </label>
                          );
                        })}
                      </div>
                      {!preview.ok && (
                        <div className="pos-line-error">
                          Insufficient stock. Available: {formatStock(preview.available, ci.packLevels)}.
                        </div>
                      )}
                      {(() => {
                        const lots = batchesByMedicine[ci.medicineId];
                        // Still loading, or a legacy medicine with no lots at
                        // all. Neither is an error and neither blocks a sale.
                        if (lots === undefined) return null;
                        if (lots.length === 0) {
                          return <div className="pos-batch-legacy">No batch records — sold from general stock</div>;
                        }
                        const overrideId = batchOverrides[ci.medicineId];
                        // lots[0] is the FEFO default: the list comes back
                        // sorted by expiry, exactly as the sale resolves it.
                        const active = lots.find((b) => b._id === overrideId) || lots[0];
                        return (
                          <>
                            <div className={`pos-batch-line${overrideId ? ' overridden' : ''}`}>
                              Batch #{active.batchNumber || '—'} · Exp {fmtExpiry(active.expiryDate)}
                              {overrideId ? ' (manual)' : ''}
                            </div>
                            {lots.length > 1 && (
                              <select
                                className="pos-batch-select"
                                aria-label={`Batch for ${ci.name}`}
                                value={overrideId || ''}
                                onChange={(e) => setBatchOverrides((prev) => {
                                  const next = { ...prev };
                                  if (e.target.value) next[ci.medicineId] = e.target.value;
                                  else delete next[ci.medicineId];
                                  return next;
                                })}
                              >
                                <option value="">
                                  Earliest expiry (FEFO) — #{lots[0].batchNumber || '—'}
                                </option>
                                {lots.map((b) => (
                                  <option key={b._id} value={b._id}>
                                    #{b.batchNumber || '—'} · Exp {fmtExpiry(b.expiryDate)} · {b.quantityRemaining} left
                                  </option>
                                ))}
                              </select>
                            )}
                          </>
                        );
                      })()}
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

                {/* ─── Batch E1 — credit sale (udhaar) ─── */}
                <label className={`pos-credit-toggle${isCreditSale ? ' on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={isCreditSale}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setIsCreditSale(on);
                      setCreditError('');
                      setCreditOverrideId(null);
                      if (!on) { setCreditCustomer(null); setCustomerQuery(''); }
                      // Payment method locks to Udhaar while credit is on —
                      // the money is not arriving now, so cash/card is a lie.
                      else setPaymentMethod('cash');
                    }}
                  />
                  📒 Credit Sale (Udhaar)
                </label>

                {isCreditSale && (
                  <div className="pos-credit-box">
                    {creditError && <div className="pos-modal-error">{creditError}</div>}

                    {!creditCustomer ? (
                      <>
                        <input
                          className="pos-credit-search"
                          placeholder="Search customer by name or phone…"
                          value={customerQuery}
                          onChange={(e) => setCustomerQuery(e.target.value)}
                        />
                        <div className="pos-credit-results">
                          {customerResults.length === 0 ? (
                            <div className="pos-credit-empty">
                              No customer found.{' '}
                              <button
                                type="button"
                                className="pos-credit-change"
                                onClick={() => setQuickCreate({ name: customerQuery, phone: '', error: '' })}
                              >
                                Register a new one
                              </button>
                            </div>
                          ) : (
                            customerResults.map((c) => (
                              <button
                                type="button"
                                key={c._id}
                                className="pos-credit-result"
                                onClick={() => { setCreditCustomer(c); setCreditError(''); }}
                              >
                                <strong>{c.name}</strong> · {c.phone}
                                <div className="pos-credit-fig">
                                  Owes Rs {Number(c.currentBalance || 0).toFixed(2)} of Rs {Number(c.creditLimit || 0).toFixed(2)}
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="pos-credit-chosen">
                          <div>
                            <div className="pos-credit-name">{creditCustomer.name}</div>
                            <div className="pos-credit-fig">{creditCustomer.phone}</div>
                          </div>
                          <button
                            type="button"
                            className="pos-credit-change"
                            onClick={() => {
                              setCreditCustomer(null);
                              setCreditOverrideId(null);
                              setCreditError('');
                            }}
                          >
                            Change
                          </button>
                        </div>

                        {creditPreview?.noLimitSet ? (
                          // 0 is "no credit agreed", not "unlimited" — the sale
                          // is blocked until a manager sets a real limit.
                          <div className="pos-credit-fig pos-credit-warn" style={{ marginTop: '8px' }}>
                            No credit limit set. Ask a manager to configure this customer&apos;s credit limit before proceeding.
                          </div>
                        ) : (
                          <div className="pos-credit-fig" style={{ marginTop: '8px' }}>
                            <div>Current balance: Rs {creditPreview?.balance.toFixed(2)}</div>
                            <div>Credit limit: Rs {creditPreview?.limit.toFixed(2)}</div>
                            <div className={creditPreview?.exceeds ? 'pos-credit-warn' : 'pos-credit-ok'}>
                              After this sale: Rs {creditPreview?.wouldOwe.toFixed(2)}
                              {creditPreview?.exceeds
                                ? ` — Rs ${creditPreview.overLimitBy.toFixed(2)} over the limit`
                                : ` — Rs ${creditPreview?.available.toFixed(2)} still available`}
                            </div>
                          </div>
                        )}

                        {creditOverrideId && (
                          <div className="pos-credit-approved">
                            ✓ Manager approved this over-limit sale.
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                <div className="pay-methods">
                  {/* Locked while credit is on: the money is not arriving at
                      the till, so offering cash or card would misrecord it. */}
                  <button
                    className={"pay-btn" + (paymentMethod === 'cash' && !isCreditSale ? ' selected' : '') + (isCreditSale ? ' selected' : '')}
                    disabled={isCreditSale}
                    onClick={() => setPaymentMethod('cash')}
                  >
                    {isCreditSale ? 'Udhaar 📒' : 'Cash 💵'}
                  </button>
                  <button
                    className={"pay-btn" + (paymentMethod === 'card' ? ' selected' : '')}
                    disabled={isCreditSale}
                    onClick={() => setPaymentMethod('card')}
                  >
                    Card 💳
                  </button>
                </div>

                {paymentMethod === 'cash' && !isCreditSale && (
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

                {controlledInCart.length > 0 && (
                  <div className="pos-ctrl-banner">
                    ⚠️ Controlled drug in this sale — patient CNIC and prescription details are required to complete it.
                  </div>
                )}

                <button
                  className="btn-green complete-sale-btn"
                  style={{ width: '100%' }}
                  disabled={
                    cart.length === 0 || !paymentMethod || loading || hasLineError
                    || (!isCreditSale && cashTenderedInsufficient)
                    || (isCreditSale && (!creditCustomer || creditPreview?.noLimitSet))
                  }
                  onClick={() => completeSale()}
                >
                  {loading
                    ? 'Processing...'
                    : orderInHand
                      ? `Check & Mark Order #${orderInHand.orderId} Ready`
                      : isCreditSale
                        ? 'Complete Credit Sale'
                        : 'Complete Sale'}
                </button>
              </div>
            )}
          </div>
        </div>
        </>
      )}

      {/* ── Credit limit override ──
          Everything about HOW a manager approves lives inside this component;
          Batch E2 swaps its internals for Socket.io remote approval without
          touching anything else here. */}
      {showOverrideFlow && creditCustomer && creditPreview && (
        <CreditOverrideFlow
          customer={creditCustomer}
          overLimitBy={creditPreview.overLimitBy}
          onApproved={(requestId) => {
            setCreditOverrideId(requestId);
            setShowOverrideFlow(false);
            setCreditError('');
            // Straight through to the sale — the manager is standing there and
            // making them press the button again would be pure ceremony.
            completeSale(null, requestId);
          }}
          onCancel={() => setShowOverrideFlow(false)}
        />
      )}

      {/* ── Quick-register a walk-in credit customer ──
          Name and phone only. A cashier can record WHO someone is; only a
          manager decides how much they may owe, so this always creates with a
          zero limit and the sale stays blocked until that is set. */}
      {quickCreate && (
        <div className="pos-modal-overlay" onClick={() => setQuickCreate(null)}>
          <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Register Credit Customer</h3>
            <p className="pos-modal-sub">
              A manager must set their credit limit before they can buy on udhaar.
            </p>
            {quickCreate.error && <div className="pos-modal-error">{quickCreate.error}</div>}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await customerService.quickCreate({
                    name: quickCreate.name.trim(),
                    phone: quickCreate.phone.trim(),
                  });
                  setCreditCustomer(res.data);
                  setQuickCreate(null);
                  setCustomerQuery('');
                } catch (err) {
                  // An existing customer comes back with the record attached —
                  // select them rather than making the cashier search again.
                  if (err?.code === 'ALREADY_EXISTS' && err.data) {
                    setCreditCustomer(err.data);
                    setQuickCreate(null);
                    setCustomerQuery('');
                    return;
                  }
                  setQuickCreate((p) => ({ ...p, error: err?.message || 'Could not register the customer' }));
                }
              }}
            >
              <div className="pos-field">
                <label htmlFor="qc-name">Name *</label>
                <input
                  id="qc-name"
                  type="text"
                  required
                  autoFocus
                  value={quickCreate.name}
                  onChange={(e) => setQuickCreate((p) => ({ ...p, name: e.target.value }))}
                />
              </div>
              <div className="pos-field">
                <label htmlFor="qc-phone">Phone *</label>
                <input
                  id="qc-phone"
                  type="text"
                  required
                  value={quickCreate.phone}
                  onChange={(e) => setQuickCreate((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="03001234567"
                />
              </div>
              <div className="pos-modal-actions">
                <button type="button" className="btn-outline" onClick={() => setQuickCreate(null)}>Cancel</button>
                <button type="submit" className="btn-green">Register</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Controlled drug register modal ──
          Blocks completion until the register details exist. The server
          enforces the identical requirement independently, so this cannot be
          skipped by a modified client — it is here so the cashier is told
          what is needed before pressing the button, not after. */}
      {controlledPrompt && (
        // Not dismissible: no backdrop click, no Escape, no Cancel. The only ways
        // out are completing the register entry or explicitly removing the
        // controlled items from the sale — so nothing controlled can be rung up
        // unrecorded, and the till cannot be trapped either.
        <div className="pos-modal-overlay" role="dialog" aria-modal="true">
          <div className="pos-modal pos-modal-wide">
            <h3>Controlled Drug — Register Entry</h3>
            <p className="pos-modal-sub">
              {controlledInCart.map((c) => c.name).join(', ')} — DRAP requires these details before dispensing.
            </p>
            {controlledPrompt.error && <div className="pos-modal-error">{controlledPrompt.error}</div>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                // Checked here so a blank or malformed entry never leaves the modal;
                // the server re-validates and is the actual authority.
                const entry = {
                  patientName: controlledPrompt.patientName.trim(),
                  patientCNIC: controlledPrompt.patientCNIC.trim(),
                  prescriptionRefNumber: controlledPrompt.prescriptionRefNumber.trim(),
                  doctorName: controlledPrompt.doctorName.trim(),
                  doctorPMDC: controlledPrompt.doctorPMDC.trim(),
                };
                if (Object.values(entry).some((v) => !v)) {
                  setControlledPrompt((p) => ({ ...p, error: 'Every field is required before this sale can be completed.' }));
                  return;
                }
                if (!/^\d{5}-?\d{7}-?\d$/.test(entry.patientCNIC.replace(/\s/g, ''))) {
                  setControlledPrompt((p) => ({ ...p, error: 'CNIC must be 13 digits, e.g. 42201-1234567-1.' }));
                  return;
                }
                completeSale(entry);
              }}
            >
              <div className="pos-field">
                <label htmlFor="cd-name">Patient Name *</label>
                <input
                  id="cd-name"
                  type="text"
                  required
                  autoFocus
                  value={controlledPrompt.patientName}
                  onChange={(e) => setControlledPrompt((p) => ({ ...p, patientName: e.target.value }))}
                />
              </div>
              <div className="pos-field">
                <label htmlFor="cd-cnic">Patient CNIC *</label>
                <input
                  id="cd-cnic"
                  type="text"
                  required
                  value={controlledPrompt.patientCNIC}
                  onChange={(e) => setControlledPrompt((p) => ({ ...p, patientCNIC: e.target.value }))}
                  placeholder="42201-1234567-1"
                />
                {/* Both forms are accepted and normalised server-side — the
                    dashes are a nuisance on a keypad under time pressure. */}
                <span className="pos-field-hint">13 digits, with or without dashes.</span>
              </div>
              <div className="pos-field">
                <label htmlFor="cd-rx">Prescription Reference Number *</label>
                <input
                  id="cd-rx"
                  type="text"
                  required
                  value={controlledPrompt.prescriptionRefNumber}
                  onChange={(e) => setControlledPrompt((p) => ({ ...p, prescriptionRefNumber: e.target.value }))}
                />
              </div>
              <div className="pos-field">
                <label htmlFor="cd-doc">Doctor Name *</label>
                <input
                  id="cd-doc"
                  type="text"
                  required
                  value={controlledPrompt.doctorName}
                  onChange={(e) => setControlledPrompt((p) => ({ ...p, doctorName: e.target.value }))}
                />
              </div>
              <div className="pos-field">
                <label htmlFor="cd-pmdc">Doctor PMDC Number *</label>
                <input
                  id="cd-pmdc"
                  type="text"
                  required
                  value={controlledPrompt.doctorPMDC}
                  onChange={(e) => setControlledPrompt((p) => ({ ...p, doctorPMDC: e.target.value }))}
                />
              </div>
              <div className="pos-modal-actions">
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => {
                    controlledInCart.forEach((c) => removeFromCart(c.medicineId));
                    setControlledPrompt(null);
                  }}
                >
                  Remove controlled items from this sale
                </button>
                <button type="submit" className="btn-green complete-controlled-btn" disabled={loading}>
                  {loading ? 'Processing…' : 'Log & Complete Sale'}
                </button>
              </div>
            </form>
          </div>
        </div>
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

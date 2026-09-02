import { useState, useEffect, useMemo, useSyncExternalStore } from 'react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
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
  updateQuantity,
  clearCart,
} from './cartStore';
import './PosScreen.css';
import './cashier.css';

// The order the cashier currently has in hand, if any. This is a REMINDER, not
// a lock: the till used to be disabled while an order was being packed, which
// stopped the cashier doing the very job the lock was waiting on. Mirrors
// CASHIER_IN_HAND_STATUSES in backend/routes/cashier.js.
const CASHIER_IN_HAND_STATUSES = ['Preparing'];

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
  const cartTotal = cartState.totalAmount;
  const [paymentMethod, setPaymentMethod] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastOrder, setLastOrder] = useState(null);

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

  // Real-time stock updates from socket
  useEffect(() => {
    if (!inventoryUpdates || inventoryUpdates.length === 0) return;
    setMedicines((prev) =>
      prev.map((med) => {
        const update = inventoryUpdates.find((u) => u.medicineId && u.medicineId === med._id);
        if (update) return { ...med, stockQuantity: update.newStock };
        return med;
      })
    );
    inventoryUpdates.forEach((u) => {
      if (u.medicineId) clearInventoryUpdate(u.medicineId);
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

  const getStock = (med) => med.stockQuantity ?? 0;

  const addToCart = (med) => addItem(med);

  const changeQty = (medicineId, delta) => {
    const line = cart.find((ci) => ci.medicineId === medicineId);
    if (!line) return;
    updateQuantity(medicineId, line.quantity + delta);
  };

  const removeFromCart = (medicineId) => removeItem(medicineId);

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
      setSearchQuery('');
    } catch (error) {
      alert(error.response?.data?.message || error.message || 'Failed to clock out');
    } finally {
      setClocking(false);
    }
  };

  const completeSale = async () => {
    if (cart.length === 0 || !paymentMethod) return;
    setLoading(true);
    try {
      const res = await api.post('/cashier/sale', {
        items: cart.map((ci) => ({ medicineId: ci.medicineId, quantity: ci.quantity, unitPrice: ci.price })),
        paymentMethod,
        totalAmount: cartTotal,
      });
      setMismatches([]);
      // Snapshot the lines for the receipt before emptying the shared cart.
      setLastOrder({ ...res.data, cart: cart.slice(), paymentMethod });
      clearCart();
      setPaymentMethod(null);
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
      } else if (status === 409) {
        alert('Not enough stock for ' + (data?.message || 'this medicine'));
      } else {
        alert('Sale failed: ' + (data?.message || error.message));
      }
    } finally {
      setLoading(false);
    }
  };

  const startNewSale = () => {
    setShowReceipt(false);
    setMismatches([]);
    setLastOrder(null);
    clearCart();
    setPaymentMethod(null);
    setSearchQuery('');
  };

  const receiptItems = lastOrder?.cart || [];
  const receiptTotal = receiptItems.reduce((sum, ci) => sum + ci.price * ci.quantity, 0);
  const receiptMethod = lastOrder?.paymentMethod || paymentMethod || 'cash';
  // The basket matched an assigned order, so this is a pick slip for that
  // delivery — not a walk-in sale. It was never charged at the counter (the
  // customer paid at checkout, or pays the rider), so a payment line and a
  // "thank you for your purchase" would both be wrong.
  const isOrderCheck = lastOrder?.code === 'ORDER_READY';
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
        .pos-med-name { font-weight: 700; color: #111827; font-size: 14px; }
        .pos-med-price { color: #059669; font-weight: 700; }
        .pos-med-stock { color: #6b7280; font-size: 13px; }
        .low-stock-badge { background: #fee2e2; color: #dc2626; font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 9999px; }
        .pos-add-btn { background: linear-gradient(135deg, #10b981, #059669); color: #fff; border: none; border-radius: 8px; padding: 9px 12px; font-weight: 700; cursor: pointer; }
        .pos-add-btn:disabled { background: #d1d5db; cursor: not-allowed; }
        .pos-cart-title { font-size: 18px; font-weight: 700; color: #111827; margin: 0 0 12px; }
        .pos-cart-item { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px; margin-bottom: 10px; }
        .pos-cart-name { font-weight: 600; }
        .pos-qty-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
        .qty-btn { width: 28px; height: 28px; border-radius: 8px; border: 1px solid #d1d5db; background: #fff; font-weight: 700; cursor: pointer; }
        .qty-val { min-width: 24px; text-align: center; font-weight: 700; }
        .pos-cart-total { font-size: 22px; font-weight: 800; color: #059669; margin: 12px 0; }
        .pay-methods { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0; }
        .pay-btn { padding: 16px; font-size: 16px; font-weight: 700; border-radius: 10px; border: 2px solid #d1d5db; background: #fff; cursor: pointer; }
        .pay-btn.selected { border-color: #059669; background: #ecfdf5; color: #059669; }
        .btn-green { background: linear-gradient(135deg, #10b981, #059669); color: #fff; padding: 14px 32px; border-radius: 10px; font-weight: 700; font-size: 15px; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(16,185,129,0.25); }
        .btn-green:disabled { background: #d1d5db; box-shadow: none; cursor: not-allowed; }
        .btn-outline { border: 1px solid #d1d5db; background: #fff; color: #374151; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; }
        .pos-shiftbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); padding: 12px 16px; margin-bottom: 20px; flex-wrap: wrap; }
        .shift-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; display: inline-block; box-shadow: 0 0 0 3px rgba(34,197,94,0.15); }
        .pos-clockout { border: 1px solid #fecaca; background: #fef2f2; color: #dc2626; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; }
        .pos-clockout:disabled { opacity: 0.6; cursor: not-allowed; }
        .pos-blocked-banner { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 12px; padding: 24px; text-align: center; font-weight: 700; font-size: 15px; }
        .pos-blocked-banner .pos-blocked-sub { font-weight: 500; font-size: 13.5px; color: #b91c1c; margin-top: 6px; }
        .pos-receipt { max-width: 420px; margin: 24px auto; background: #fff; border: 1px dashed #d1d5db; border-radius: 8px; padding: 24px; font-family: 'Courier New', monospace; }
        .receipt-table { width: 100%; border-collapse: collapse; margin: 10px 0; }
        .receipt-table th, .receipt-table td { text-align: left; padding: 4px 6px; font-size: 13px; }
        .empty-cart { text-align: center; color: #9ca3af; padding: 40px 10px; }
        @media (max-width: 768px) { .pos-grid { grid-template-columns: 1fr; } }
        @media print { body * { visibility: hidden; } #receipt-print, #receipt-print * { visibility: visible; } #receipt-print { position: absolute; left: 0; top: 0; width: 100%; } }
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
        {orderInHand && !showReceipt && (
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
        {!showReceipt ? (
        <div className="pos-grid">
          <div className="pos-card">
            <div className="pos-search-wrap">
              <span className="pos-search-icon">🔍</span>
              <input
                className="pos-search"
                placeholder="Search medicines by name, generic or manufacturer…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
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
                const inCart = cart.find((ci) => ci.medicineId === med._id)?.quantity || 0;
                return (
                  <div className="pos-med" key={med._id}>
                    <div className="pos-med-name">{med.name}</div>
                    <div className="pos-med-price">Rs {med.price}</div>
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
                {cart.map((ci) => (
                  <div className="pos-cart-item" key={ci.medicineId}>
                    <div className="pos-cart-name">{ci.name}</div>
                    <div style={{ fontSize: '13px', color: '#6b7280' }}>
                      Rs {ci.price} × {ci.quantity}
                    </div>
                    <div className="pos-qty-row">
                      <button className="qty-btn" onClick={() => changeQty(ci.medicineId, -1)}>−</button>
                      <span className="qty-val">{ci.quantity}</span>
                      <button className="qty-btn" onClick={() => changeQty(ci.medicineId, 1)}>+</button>
                      <span style={{ marginLeft: 'auto', fontWeight: 700 }}>Rs {ci.price * ci.quantity}</span>
                    </div>
                    <button className="btn-outline" style={{ marginTop: '8px' }} onClick={() => removeFromCart(ci.medicineId)}>
                      🗑️ Remove
                    </button>
                  </div>
                ))}
                <div className="pos-cart-total">Total: Rs {cartTotal}</div>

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

                <button
                  className="btn-green complete-sale-btn"
                  style={{ width: '100%' }}
                  disabled={cart.length === 0 || !paymentMethod || loading}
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
      ) : (
        <div id="receipt-print" className="pos-receipt">
          <div style={{ textAlign: 'center', marginBottom: '12px' }}>
            <div style={{ fontWeight: 800, fontSize: '20px' }}>MEDZONE</div>
            <div>{user?.pharmacyName || ''}</div>
          </div>
          {isOrderCheck && (
            <div className="pos-receipt-kind">
              PICK SLIP — Order #{lastOrder?.orderIdDisplay}
            </div>
          )}
          <div style={{ fontSize: '13px', marginBottom: '4px' }}>Date: {new Date().toLocaleString()}</div>
          <div style={{ fontSize: '13px', marginBottom: '8px' }}>Cashier: {user?.name || ''}</div>
          <table className="receipt-table">
            <thead>
              <tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th></tr>
            </thead>
            <tbody>
              {receiptItems.map((ci, idx) => (
                <tr key={idx}>
                  <td>{ci.name}</td>
                  <td>{ci.quantity}</td>
                  <td>{ci.price}</td>
                  <td>{ci.price * ci.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ borderTop: '1px dashed #d1d5db', margin: '8px 0' }} />
          <div style={{ fontWeight: 800, fontSize: '16px' }}>Total: Rs {receiptTotal}</div>
          {!isOrderCheck && (
            <div style={{ fontSize: '14px' }}>Payment method: {receiptMethod === 'cash' ? 'Cash' : 'Card'}</div>
          )}
          <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '13px' }}>
            {isOrderCheck
              ? (lastOrder?.orderType === 'pickup'
                  ? 'Checked and ready for the customer to collect.'
                  : 'Checked and ready for the manager to dispatch.')
              : 'Thank you for your purchase!'}
          </div>
        </div>
      )}

      {showReceipt && (
        <div style={{ textAlign: 'center', marginTop: '20px' }}>
          <button className="btn-green" onClick={() => window.print()} style={{ marginRight: '12px' }}>
            🖨️ Print Receipt
          </button>
          <button className="btn-outline" onClick={startNewSale}>
            {isOrderCheck ? '🔄 Next Order' : '🔄 New Sale'}
          </button>
          </div>
        )}
        </>
      )}
    </div>
  );
}

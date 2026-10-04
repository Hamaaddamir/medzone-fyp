import { useState, useEffect, useRef } from 'react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { showToast } from '../utils/toastStore';
import './MyOrders.css';
import './cashier.css';

// Raw pickup statuses are snake_case — never show them verbatim.
const STATUS_LABEL = {
  ready_for_pickup: 'Ready for Pickup',
  picked_up: 'Picked Up',
  available_for_pickup: 'Ready',
};
const statusLabel = (status) => STATUS_LABEL[status] || status;

const TYPE_PILL = {
  online: { cls: 'csh-pill-delivery', label: '🚚 Delivery' },
  pickup: { cls: 'csh-pill-pickup', label: '🏪 Pickup' },
  walkin: { cls: 'csh-pill-walkin', label: '🏬 Walk-in' },
};

const CARD_ACCENT = {
  Assigned: '#3b82f6',
  Preparing: '#f59e0b',
  Ready: '#10b981',
  available_for_pickup: '#10b981',
  ready_for_pickup: '#f59e0b',
  picked_up: '#10b981',
  Delivered: '#10b981',
};

const STATUS_STYLE = {
  Assigned: { background: '#dbeafe', color: '#1e40af' },
  Preparing: { background: '#fef3c7', color: '#92400e' },
  Ready: { background: '#d1fae5', color: '#065f46' },
  available_for_pickup: { background: '#d1fae5', color: '#065f46' },
  ready_for_pickup: { background: '#fef3c7', color: '#92400e' },
  picked_up: { background: '#d1fae5', color: '#065f46' },
  Delivered: { background: '#d1fae5', color: '#065f46' },
};

const fmtRs = (n) => 'Rs ' + (Number(n) || 0).toLocaleString();

export default function MyOrders() {
  const { user } = useAuth();
  const { assignedOrders, clearAssignedOrder, orderUpdateFlag } = useSocket();

  const [orders, setOrders] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState({});
  const [error, setError] = useState('');
  // A workflow message from the server (e.g. "finish order #X first"). Kept
  // separate from `error`, which means "the list failed to load" and renders
  // with a title that would be wrong here — and which also hides the empty
  // state while it is set.
  const [notice, setNotice] = useState('');
  const fetchedRef = useRef(false);

  // The order currently in the "confirm items before Ready" modal, plus what
  // the cashier has typed in for each line so far.
  const [confirmOrder, setConfirmOrder] = useState(null);
  const [confirmQuantities, setConfirmQuantities] = useState({});
  const [confirmError, setConfirmError] = useState('');
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fetchOrders = async () => {
    try {
      const res = await api.get('/cashier/my-orders');
      const list = res.data?.data || [];
      // Safety: only show orders assigned to this cashier
      setOrders(list.filter((o) => o.assignedTo?.toString() === user?._id));
      setError('');
    } catch (err) {
      setError('Failed to load orders: ' + (err.response?.data?.message || err.message));
    } finally {
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const res = await api.get('/cashier/my-stats');
      setStats(res.data?.data || null);
    } catch {
      // Non-fatal — the orders list is the primary content of this page.
      setStats(null);
    }
  };

  // Initial fetch on mount
  useEffect(() => {
    if (!fetchedRef.current) {
      fetchedRef.current = true;
      fetchOrders();
      fetchStats();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time: prepend newly assigned orders. CashierLayout shows the banner for
  // these, so no alert() here — that popup is what the banner replaced.
  useEffect(() => {
    if (!assignedOrders || assignedOrders.length === 0) return;
    assignedOrders.forEach((data) => {
      const orderId = data.orderId || data._id;
      if (orderId) {
        setOrders((prev) => {
          const exists = prev.some((o) => (o._id || o.orderId) === orderId);
          if (exists) return prev;
          const pseudo = {
            _id: orderId,
            orderId: data.orderIdDisplay,
            customerName: data.customerName,
            items: data.items || [],
            totalAmount: data.totalAmount,
            orderStatus: 'Assigned',
            // Carried on the assign emit so a pickup order shows pickup actions
            // straight away, without waiting for the 30s refetch.
            orderType: data.orderType || 'online',
            pickupAddress: data.pickupAddress,
            assignedAt: data.assignedAt || new Date(),
          };
          return [pseudo, ...prev];
        });
      }
      clearAssignedOrder(orderId);
    });
  }, [assignedOrders, clearAssignedOrder]);

  // Any status change on one of this branch's orders. The cashier is in the
  // `pharmacy_<managerId>` room, so the manager dispatching an order already
  // reached this client — but nothing consumed the flag, so the card sat on
  // "Waiting for manager to dispatch" until the 30s poll below happened to fire.
  useEffect(() => {
    if (!orderUpdateFlag) return;
    fetchOrders();
    fetchStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderUpdateFlag]);

  // Auto-refresh every 30s. Now only a safety net for a dropped socket rather
  // than the mechanism the screen relies on.
  useEffect(() => {
    const id = setInterval(() => {
      fetchOrders();
      fetchStats();
    }, 30000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isPickup = (order) => order.orderType === 'pickup';

  const getItems = (o) => (o && (o.items || o.medicines)) || [];

  const formatDate = (d) => {
    if (!d) return '';
    const date = new Date(d);
    return isNaN(date.getTime()) ? '' : date.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  // Only ever drives the Assigned → Preparing transition now — Ready goes
  // through the item-confirmation modal (openConfirm/submitConfirm) instead.
  const handleAction = async (order, nextStatus) => {
    setActionLoading((prev) => ({ ...prev, [order._id]: true }));
    try {
      const res = await api.put(`/cashier/orders/${order._id}/prepare`);
      const updated = res.data?.data;
      const resolvedStatus = updated?.orderStatus || nextStatus;
      setOrders((prev) => prev.map((o) => (o._id === order._id ? { ...o, orderStatus: resolvedStatus } : o)));
    } catch (err) {
      // The server refuses a second order while one is still being packed. That
      // is an ordinary workflow message, not a failure — show it in the page
      // rather than in a browser alert the cashier has to dismiss.
      const message = err.response?.data?.message || err.message || 'Could not start this order.';
      setNotice(message);
      // Clear it after a while so a stale instruction does not linger.
      setTimeout(() => setNotice((current) => (current === message ? '' : current)), 6000);
    } finally {
      setActionLoading((prev) => ({ ...prev, [order._id]: false }));
    }
  };

  // "Mark as Ready" opens this instead of firing the transition directly —
  // the cashier re-enters each item's quantity while physically checking
  // stock, and any mismatch against the order's own assignment hard-blocks
  // it. Catches a mis-pick before it's handed to the manager, not just typos.
  const openConfirm = (order) => {
    setConfirmOrder(order);
    setConfirmQuantities({});
    setConfirmError('');
  };

  const closeConfirm = () => {
    setConfirmOrder(null);
    setConfirmQuantities({});
    setConfirmError('');
  };

  const confirmItems = confirmOrder ? getItems(confirmOrder) : [];
  const confirmReady = confirmItems.length > 0 && confirmItems.every((it) => {
    const key = it.medicineId || it.name;
    const val = confirmQuantities[key];
    return val !== undefined && val !== '';
  });

  const submitConfirm = async () => {
    if (!confirmOrder || !confirmReady) return;
    setConfirmError('');

    const mismatch = confirmItems.some((it) => {
      const key = it.medicineId || it.name;
      return Number(confirmQuantities[key]) !== Number(it.quantity);
    });
    if (mismatch) {
      setConfirmError('Incorrect order — items or quantities do not match assignment. Please check and try again.');
      return;
    }

    setConfirmBusy(true);
    try {
      const res = await api.put(`/cashier/orders/${confirmOrder._id}/ready`, {
        items: confirmItems.map((it) => ({ medicineId: it.medicineId, quantity: Number(it.quantity) })),
      });
      const updated = res.data?.data;
      const resolvedStatus = updated?.orderStatus || 'Ready';
      setOrders((prev) => prev.map((o) => (o._id === confirmOrder._id ? { ...o, orderStatus: resolvedStatus } : o)));
      closeConfirm();
    } catch (err) {
      setConfirmError(err.response?.data?.message || err.message || 'Failed to mark as ready');
    } finally {
      setConfirmBusy(false);
    }
  };

  const handlePickupComplete = async (order) => {
    setActionLoading((prev) => ({ ...prev, [order._id]: true }));
    try {
      await api.put(`/orders/${order._id}/pickup-complete`);
      setOrders((prev) => prev.map((o) => (o._id === order._id ? { ...o, orderStatus: 'picked_up' } : o)));
      fetchStats();
    } catch (err) {
      showToast({ title: 'Failed: ' + (err.response?.data?.message || err.message), variant: 'warning' });
    } finally {
      setActionLoading((prev) => ({ ...prev, [order._id]: false }));
    }
  };

  const renderFooter = (order) => {
    const status = order.orderStatus;
    const busy = actionLoading[order._id];

    if (status === 'Assigned') {
      return (
        <button className="csh-btn csh-btn-primary" disabled={busy} onClick={() => handleAction(order, 'Preparing')}>
          {busy ? '⏳ Working…' : '▶️ Start Preparing'}
        </button>
      );
    }
    if (status === 'Preparing') {
      return (
        <button className="csh-btn csh-btn-primary" disabled={busy} onClick={() => openConfirm(order)}>
          {isPickup(order) ? '🏪 Mark Ready for Pickup' : '✅ Mark as Ready'}
        </button>
      );
    }
    if (status === 'Ready' || status === 'available_for_pickup') {
      return <span className="mo-wait">⏳ Waiting for manager to dispatch</span>;
    }
    if (status === 'ready_for_pickup') {
      return (
        <button className="csh-btn csh-btn-primary" disabled={busy} onClick={() => handlePickupComplete(order)}>
          {busy ? '⏳ Updating…' : '✅ Mark Picked Up'}
        </button>
      );
    }
    if (status === 'picked_up') {
      return <span className="mo-wait">🎉 Collected by the customer</span>;
    }
    if (status === 'Delivered') {
      return <span className="mo-wait">📬 Delivered</span>;
    }
    return null;
  };

  const renderStats = () => (
    <div className="csh-stats-card">
      <div className="csh-stats-head">
        <h3 className="csh-stats-title">📊 Today&apos;s Performance</h3>
      </div>
      <div className="csh-stats-grid">
        <div className="csh-stat-chip delivery">
          <span className="csh-stat-label">🚚 Delivery</span>
          <span className="csh-stat-value">{fmtRs(stats?.delivery?.amount)}</span>
          <span className="csh-stat-sub">{stats?.delivery?.count ?? 0} orders</span>
        </div>
        <div className="csh-stat-chip pickup">
          <span className="csh-stat-label">🏪 Pickup</span>
          <span className="csh-stat-value">{fmtRs(stats?.pickup?.amount)}</span>
          <span className="csh-stat-sub">{stats?.pickup?.count ?? 0} orders</span>
        </div>
        <div className="csh-stat-chip">
          <span className="csh-stat-label">🏬 Walk-in</span>
          <span className="csh-stat-value">{fmtRs(stats?.walkin?.amount)}</span>
          <span className="csh-stat-sub">{stats?.walkin?.count ?? 0} orders</span>
        </div>
      </div>
      <div className="csh-stats-total">
        <span>Total Sales: <span className="amount">{fmtRs(stats?.total?.amount)}</span></span>
        <span>{stats?.total?.count ?? 0} orders</span>
      </div>
    </div>
  );

  return (
    <div className="csh-page">
      {renderStats()}

      {notice && (
        <div className="mo-notice" role="status">
          <span className="mo-notice-icon">📦</span>
          <span>{notice}</span>
          <button
            type="button"
            className="mo-notice-close"
            aria-label="Dismiss"
            onClick={() => setNotice('')}
          >
            ×
          </button>
        </div>
      )}

      {error && (
        <div className="csh-empty" style={{ marginBottom: '16px' }}>
          <div className="csh-empty-icon">⚠️</div>
          <div className="csh-empty-title">Couldn&apos;t load your orders</div>
          <div className="csh-empty-text">{error}</div>
        </div>
      )}

      {loading && orders.length === 0 ? (
        <div className="mo-list">
          {[1, 2, 3].map((i) => (
            <div className="mo-card" key={i} style={{ borderLeftColor: '#d1d5db' }}>
              <div className="mo-card-header">
                <div className="csh-skeleton" style={{ width: '120px', height: '20px' }} />
                <div className="csh-skeleton" style={{ width: '80px', height: '20px' }} />
              </div>
              <div className="mo-card-body">
                <div className="csh-skeleton" style={{ width: '60%', height: '20px', marginBottom: '10px' }} />
                <div className="csh-skeleton" style={{ width: '80%', height: '16px', marginBottom: '8px' }} />
                <div className="csh-skeleton" style={{ width: '70%', height: '16px' }} />
              </div>
              <div className="mo-card-footer">
                <div className="csh-skeleton" style={{ width: '140px', height: '38px', borderRadius: '10px' }} />
              </div>
            </div>
          ))}
        </div>
      ) : !error && orders.length === 0 ? (
        <div className="csh-empty">
          <div className="csh-empty-icon">📭</div>
          <div className="csh-empty-title">No orders assigned yet</div>
          <div className="csh-empty-text">
            When your manager assigns an order to you it appears here — and you&apos;ll see a banner
            at the top of the screen the moment it arrives.
          </div>
        </div>
      ) : (
        <div className="mo-list">
          {orders.map((order) => {
            const pill = TYPE_PILL[order.orderType] || TYPE_PILL.online;
            const items = getItems(order);
            return (
              <div
                className="mo-card"
                key={order._id}
                style={{ borderLeft: '4px solid ' + (CARD_ACCENT[order.orderStatus] || '#d1d5db') }}
              >
                <div className="mo-card-header">
                  <span className="mo-id-badge">#{order.orderId || order._id}</span>
                  <span style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`csh-pill ${pill.cls}`}>{pill.label}</span>
                    <span
                      className="mo-status-pill"
                      style={STATUS_STYLE[order.orderStatus] || { background: '#e5e7eb', color: '#374151' }}
                    >
                      {statusLabel(order.orderStatus)}
                    </span>
                  </span>
                </div>

                <div className="mo-card-body">
                  <div className="mo-customer">{order.customerName || 'Customer'}</div>

                  {items.length === 0 ? (
                    <div className="mo-items">🛒 No items</div>
                  ) : (
                    <ul className="mo-item-list">
                      {items.map((it, i) => (
                        <li key={it.medicineId || i}>
                          <span className="mo-item-name">{it.name}</span>
                          <span className="mo-item-qty">× {it.quantity}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {isPickup(order) && order.pickupAddress && (
                    <div className="mo-pickup-at">🏪 Collect from: {order.pickupAddress}</div>
                  )}

                  <div className="mo-total">{fmtRs(order.totalAmount)}</div>
                  <div className="mo-date">📅 Assigned: {formatDate(order.assignedAt || order.createdAt)}</div>
                </div>

                <div className="mo-card-footer">{renderFooter(order)}</div>
              </div>
            );
          })}
        </div>
      )}

      {confirmOrder && (
        <div className="csh-modal-overlay" onClick={() => !confirmBusy && closeConfirm()}>
          <div className="csh-modal mo-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Confirm items — Order #{confirmOrder.orderId || confirmOrder._id}</h3>
            <p>
              Enter the quantity you have in hand for each item. It must match the
              assignment exactly before this order can be marked ready.
            </p>

            <div className="mo-modal-items">
              {confirmItems.map((it, i) => {
                const key = it.medicineId || it.name;
                return (
                  <div className="mo-modal-item" key={key || i}>
                    <span className="mo-modal-item-name">{it.name}</span>
                    <span className="mo-modal-item-expected">Expected: {it.quantity}</span>
                    <input
                      type="number"
                      min="0"
                      className="mo-modal-item-input"
                      value={confirmQuantities[key] ?? ''}
                      onChange={(e) => {
                        setConfirmError('');
                        setConfirmQuantities((prev) => ({ ...prev, [key]: e.target.value }));
                      }}
                      placeholder="Qty"
                    />
                  </div>
                );
              })}
            </div>

            {confirmError && <div className="mo-modal-error">⚠️ {confirmError}</div>}

            <div className="csh-modal-actions">
              <button className="csh-btn csh-btn-outline" disabled={confirmBusy} onClick={closeConfirm}>
                Cancel
              </button>
              <button
                className="csh-btn csh-btn-primary"
                disabled={confirmBusy || !confirmReady}
                onClick={submitConfirm}
              >
                {confirmBusy ? '⏳ Confirming…' : 'Confirm & Mark Ready'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useState, useEffect } from 'react';
import orderService from '../services/order.service';
import employeeService from '../services/employee.service';
import { useSocket } from '../context/SocketContext';
import { mediaUrl } from '../services/api';
import { getOrderItems } from '../utils/orderItems';
import OrderChatPanel from '../components/chat/OrderChatPanel';
import { showToast } from '../utils/toastStore';
import { confirmAction } from '../utils/confirmStore';

// A rider is reachable exactly while they hold the order. Matches
// LIVE_ORDER_STATUSES on the server, so the Chat button is never offered for a
// thread POST /chat/conversations would refuse.
const RIDER_CHATTABLE = ['Ready', 'Dispatched'];

// The manager's presets, mirroring the rider's own three. Plain text sends, so
// each is an ordinary audited chat row.
const MANAGER_QUICK = [
  { icon: '📦', label: 'Ready now', text: 'The order is packed and ready at the counter.' },
  { icon: '⏳', label: 'Five minutes', text: 'Give us five more minutes, we are still packing.' },
  { icon: '↩️', label: 'Bring it back', text: 'Please bring the order back to the pharmacy.' },
];

// Status tiles above the filter bar. Each `key` is a real value of the status
// dropdown, so clicking a tile is exactly the same action as picking it there —
// no second filtering path.
const SUMMARY_TILES = [
  { key: 'All', label: 'All Orders', icon: 'bi-inboxes', tone: 'slate', match: [] },
  { key: 'Pending', label: 'Pending', icon: 'bi-hourglass-split', tone: 'amber', match: ['Pending'] },
  { key: 'Confirmed', label: 'Confirmed', icon: 'bi-check2-circle', tone: 'blue', match: ['Confirmed'] },
  { key: 'Preparing', label: 'Preparing', icon: 'bi-box-seam', tone: 'amber', match: ['Preparing'] },
  { key: 'Ready', label: 'Ready', icon: 'bi-bag-check', tone: 'green', match: ['Ready', 'available_for_pickup'] },
  { key: 'Dispatched', label: 'Out for Delivery', icon: 'bi-truck', tone: 'indigo', match: ['Dispatched'] },
];

function Orders() {
  const [orders, setOrders] = useState([]);
  const [filteredOrders, setFilteredOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [paymentFilter, setPaymentFilter] = useState('All');
  const [toast, setToast] = useState('');
  // Return handover codes, fetched on demand and held only in memory for as long
  // as this page is open — never persisted, never in a notification.
  const [returnCodes, setReturnCodes] = useState({});
  const [returnCodeBusy, setReturnCodeBusy] = useState(null);
  const { orderUpdateFlag, returnOtp } = useSocket();

  const fetchReturnCode = async (orderId) => {
    setReturnCodeBusy(orderId);
    try {
      const res = await orderService.getReturnCode(orderId);
      setReturnCodes((prev) => ({ ...prev, [orderId]: res.data?.otp }));
    } catch (err) {
      setError(err.message || 'Could not fetch the return code.');
    } finally {
      setReturnCodeBusy(null);
    }
  };

  // The rider just started a return and the code arrived over the socket — show
  // it without making the manager ask for it. The toast is transient; this is
  // what keeps it on screen.
  useEffect(() => {
    if (!returnOtp?.orderId || !returnOtp?.otp) return;
    setReturnCodes((prev) => ({ ...prev, [returnOtp.orderId]: returnOtp.otp }));
  }, [returnOtp]);

  // ── Cashier assignment state ──
  const [cashiers, setCashiers] = useState([]);
  const [selectedCashierId, setSelectedCashierId] = useState({});   // orderId -> selected cashierId
  const [assigningId, setAssigningId] = useState(null);             // orderId currently assigning
  const [actionLoadingId, setActionLoadingId] = useState(null);     // orderId with an accept/reject/status change in flight
  const [assignedCashierName, setAssignedCashierName] = useState({}); // orderId -> cashier name (fallback)

  // ── Rider assignment state. Same per-order-keyed shape as the cashier maps
  // above: a select value and a name cache per order, plus a single in-flight id.
  const [riders, setRiders] = useState([]);
  const [selectedRiderId, setSelectedRiderId] = useState({});     // orderId -> riderId
  const [assigningRiderId, setAssigningRiderId] = useState(null);  // orderId being offered
  const [assignedRiderName, setAssignedRiderName] = useState({}); // orderId -> rider name (fallback)

  // ── Rider chat state. The order whose thread is open, if any. ──
  const [chatOrder, setChatOrder] = useState(null);

  // ── Prescription viewing state ──
  const [viewingPrescription, setViewingPrescription] = useState(null); // order currently shown in the viewer modal
  const [viewedPrescriptionIds, setViewedPrescriptionIds] = useState(() => new Set()); // orderIds the pharmacist has opened the viewer for

  const orderStatuses = ['All', 'Pending', 'Confirmed', 'Assigned', 'Preparing', 'Ready', 'available_for_pickup', 'Dispatched', 'Delivered', 'Rejected', 'Returned', 'ready_for_pickup', 'picked_up'];

  // 1-second ticker so a live rider broadcast flips to "Needs manual
  // assignment" at the 60s mark without waiting for a refetch.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const BROADCAST_WINDOW_MS = 60000;
  const isAwaitingRider = (order) => order.orderStatus === 'available_for_pickup';
  // Stuck = broadcast window elapsed, or no start time to prove it is still live.
  const isStuck = (order) => {
    if (!isAwaitingRider(order)) return false;
    const started = order.dispatchStartedAt ? new Date(order.dispatchStartedAt).getTime() : NaN;
    return Number.isNaN(started) || nowTick - started >= BROADCAST_WINDOW_MS;
  };
  const scrollToOrder = (orderId) => {
    const el = document.getElementById(`order-card-${orderId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('order-card-flash');
    setTimeout(() => el.classList.remove('order-card-flash'), 2000);
  };
  const paymentStatuses = ['All', 'Paid', 'COD', 'Pending'];

  useEffect(() => {
    fetchOrders();
  }, []);

  // Refetch orders when a real-time order update arrives
  useEffect(() => {
    if (orderUpdateFlag) {
      fetchOrders();
      setToast('Orders updated in real-time');
      const timer = setTimeout(() => setToast(''), 4000);
      return () => clearTimeout(timer);
    }
  }, [orderUpdateFlag]);

  // Fetch cashiers under this manager (for the Assign dropdown)
  useEffect(() => {
    const fetchCashiers = async () => {
      try {
        const response = await employeeService.getEmployees();
        setCashiers((response.data || []).filter(c => c.isActive !== false));
      } catch (err) {
        // Non-fatal — dropdown will simply be empty if unavailable
        console.error('Failed to fetch cashiers:', err);
      }
    };
    fetchCashiers();
  }, []);

  // Riders available to this pharmacy. Refreshed on a timer as well as on mount,
  // because availability is volatile — a rider goes online, takes an order, or
  // hits the cash cap between one glance at this page and the next.
  useEffect(() => {
    let active = true;
    const fetchRiders = async () => {
      try {
        const response = await orderService.getAvailableRiders();
        if (active) setRiders(response.data || []);
      } catch {
        // Non-fatal — the dropdown simply shows "No riders online".
      }
    };
    fetchRiders();
    const timer = setInterval(fetchRiders, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [orderUpdateFlag]);

  useEffect(() => {
    filterOrders();
  }, [orders, statusFilter, paymentFilter]);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      const response = await orderService.getOrders();
      setOrders(response.data || []);
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to load orders. Please try again later.');
    } finally {
      setLoading(false);
    }
  };

  const filterOrders = () => {
    let filtered = [...orders];

    if (statusFilter !== 'All') {
      // The Ready filter also covers orders awaiting a rider (same tab as Ready).
      filtered = filtered.filter(order => order.orderStatus === statusFilter
        || (statusFilter === 'Ready' && order.orderStatus === 'available_for_pickup'));
    }

    if (paymentFilter !== 'All') {
      filtered = filtered.filter(order => order.paymentStatus === paymentFilter);
    }

    setFilteredOrders(filtered);
  };

  const handleAcceptOrder = async (orderId) => {
    if (actionLoadingId === orderId) return;
    setActionLoadingId(orderId);
    try {
      await orderService.acceptOrder(orderId);
      await fetchOrders();
    } catch {
      setError('Failed to accept order. Please try again.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRejectOrder = async (orderId) => {
    if (actionLoadingId === orderId) return;
    const confirmed = await confirmAction({ title: 'Reject this order?', message: '', confirmText: 'Reject', cancelText: 'Cancel', danger: true });
    if (!confirmed) {
      return;
    }

    setActionLoadingId(orderId);
    try {
      await orderService.rejectOrder(orderId);
      await fetchOrders();
    } catch {
      setError('Failed to reject order. Please try again.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleStatusChange = async (orderId, newStatus) => {
    if (actionLoadingId === orderId) return;
    setActionLoadingId(orderId);
    try {
      await orderService.updateOrderStatus(orderId, newStatus);
      await fetchOrders();
    } catch {
      setError('Failed to update order status. Please try again.');
    } finally {
      setActionLoadingId(null);
    }
  };

  // Pickup handover has its own endpoint — PUT /orders/:id/status deliberately
  // rejects 'picked_up' for pickup orders.
  const handlePickupComplete = async (orderId) => {
    if (actionLoadingId === orderId) return;
    setActionLoadingId(orderId);
    try {
      await orderService.completePickup(orderId);
      await fetchOrders();
    } catch (err) {
      setError(err?.message || 'Failed to mark order as picked up. Please try again.');
    } finally {
      setActionLoadingId(null);
    }
  };

  // ── Cashier assignment helpers ──────────────────────────────────────────
  const handleAssignOrder = async (order) => {
    const selectedId = selectedCashierId[order._id];
    if (!selectedId) return;

    const cashier = cashiers.find(c => String(c._id) === String(selectedId));
    setAssigningId(order._id);
    try {
      await orderService.assignOrder(order._id, selectedId);
      // Optimistic update so the card re-renders immediately with correct styling...
      setOrders(prev => prev.map(o =>
        o._id === order._id
          ? { ...o, orderStatus: 'Assigned', assignedTo: selectedId }
          : o
      ));
      if (cashier) {
        setAssignedCashierName(prev => ({ ...prev, [order._id]: cashier.name }));
      }
      showToast({ title: `Order assigned to ${cashier ? cashier.name : 'Cashier'}`, variant: 'success' });
      // ...then reconcile with the server, same as accept/reject/status-change,
      // so any server-side side effects (timestamps, notifications) aren't lost.
      await fetchOrders();
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Unknown error';
      showToast({ title: `Assignment failed: ${msg}`, variant: 'warning' });
    } finally {
      setAssigningId(null);
    }
  };

  // ── Rider assignment ────────────────────────────────────────────────────
  const handleAssignRider = async (order) => {
    const riderId = selectedRiderId[order._id];
    if (!riderId) return;

    const rider = riders.find(r => String(r._id) === String(riderId));
    setAssigningRiderId(order._id);
    try {
      const res = await orderService.assignRider(order._id, riderId);
      // Optimistic, so the card immediately shows "waiting to accept" rather than
      // looking unassigned until the refetch lands.
      setOrders(prev => prev.map(o =>
        o._id === order._id
          ? { ...o, riderId, riderAssignedAt: res.data?.riderAssignedAt, riderAcceptedAt: null }
          : o
      ));
      if (rider) {
        setAssignedRiderName(prev => ({ ...prev, [order._id]: rider.name }));
      }
      showToast({ title: res.message || `Offer sent to ${rider ? rider.name : 'the rider'}`, variant: 'success' });
      // Then reconcile, same as the cashier assignment does.
      await fetchOrders();
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Unknown error';
      showToast({ title: `Could not assign a rider: ${msg}`, variant: 'warning' });
    } finally {
      setAssigningRiderId(null);
    }
  };

  // assignedTo/soldBy/riderId arrive populated ({_id, name}) from the server, but
  // an optimistic local update writes a bare id string. Normalise both shapes —
  // String() on a populated object yields "[object Object]" and would silently
  // break every comparison below.
  const idOf = (ref) => (ref && typeof ref === 'object' ? ref._id : ref);
  const nameOf = (ref) => (ref && typeof ref === 'object' ? ref.name : null);

  // Whether this order has a rider at all, in either shape.
  const riderOf = (order) => !!idOf(order.riderId);

  // Resolve a rider's name: populated → current roster → optimistic cache.
  const getAssignedRiderName = (order) => {
    const populated = nameOf(order.riderId);
    if (populated) return populated;
    const known = riders.find(r => order.riderId && String(r._id) === String(idOf(order.riderId)));
    if (known) return known.name;
    return assignedRiderName[order._id] || 'the rider';
  };

  // The chat panel's order, re-read from the current list on every render, so a
  // refetch (the order being delivered, say) closes the composer instead of
  // leaving the panel holding a stale snapshot.
  const liveChatOrder = chatOrder
    ? orders.find(o => String(o._id) === String(chatOrder._id)) || chatOrder
    : null;

  // Active orders (Assigned + Preparing) currently on a cashier
  const getActiveOrderCount = (cashierId) => {
    return orders.filter(o =>
      o.assignedTo && String(idOf(o.assignedTo)) === String(cashierId) &&
      ['Assigned', 'Preparing'].includes(o.orderStatus)
    ).length;
  };

  // Cashier with fewest active orders (tie → first). Returns null if none.
  const getRecommendedCashierId = () => {
    if (cashiers.length === 0) return null;
    return cashiers.reduce((best, c) => {
      const bestCount = getActiveOrderCount(best._id);
      const candCount = getActiveOrderCount(c._id);
      return candCount < bestCount ? c : best;
    })._id;
  };

  // Resolve the cashier name for an assigned order (populated → roster → cache)
  const getAssignedCashierName = (order) => {
    const populated = nameOf(order.assignedTo);
    if (populated) return populated;
    const cached = cashiers.find(c => order.assignedTo && String(c._id) === String(idOf(order.assignedTo)));
    if (cached) return cached.name;
    return assignedCashierName[order._id] || 'Cashier';
  };

  // Who handled this order: a walk-in is recorded against soldBy, everything
  // else against assignedTo. Returns null when nobody has it yet.
  const getHandlerName = (order) => {
    if (order.orderType === 'walkin') {
      return nameOf(order.soldBy) || (order.soldBy ? 'Cashier' : null);
    }
    if (!order.assignedTo) return null;
    return getAssignedCashierName(order);
  };

  // ── Status badge classes (Bootstrap) ───────────────────────────────────
  const getStatusBadge = (status) => {
    const classes = {
      Pending: 'bg-warning text-dark',
      Confirmed: 'bg-primary',
      Assigned: 'bg-primary',
      Preparing: 'bg-warning text-dark',
      Ready: 'bg-success',
      available_for_pickup: 'bg-warning text-dark',
      Dispatched: 'bg-info text-dark',
      Delivered: 'bg-success',
      Rejected: 'bg-danger',
      Returned: 'bg-danger',
      ready_for_pickup: 'bg-warning text-dark',
      picked_up: 'bg-success',
    };
    return classes[status] || 'bg-secondary';
  };

  // Raw pickup statuses are snake_case — never render them verbatim. 'Dispatched'
  // is relabelled, not replaced: the stored value and every transition/guard
  // built on it are unchanged, only the word a manager reads differs.
  const STATUS_LABEL = {
    ready_for_pickup: 'Ready for Pickup',
    picked_up: 'Picked Up',
    available_for_pickup: 'Ready — awaiting rider',
    Dispatched: 'Out for Delivery',
  };
  const statusLabel = (status) => STATUS_LABEL[status] || status;
  // Order-aware label: an order awaiting a rider is either still being
  // broadcast or has gone stale and needs the manager.
  const orderStatusLabel = (order) => {
    if (!isAwaitingRider(order)) return statusLabel(order.orderStatus);
    return isStuck(order) ? 'Needs manual assignment' : 'Waiting for rider';
  };

  const isPickup = (order) => order.orderType === 'pickup';

  // ── Fulfilment type badge ──────────────────────────────────────────────
  const getOrderTypeBadge = (order) => {
    const type = order.orderType || 'online';
    if (type === 'pickup') return { cls: 'bg-warning text-dark', dot: '#f59e0b', label: '🏪 Pickup' };
    if (type === 'walkin') return { cls: 'bg-secondary', dot: '#6b7280', label: '🏬 Walk-in' };
    return { cls: 'bg-primary', dot: '#3b82f6', label: '🚚 Delivery' };
  };

  const getPaymentBadge = (payment) => {
    const classes = {
      Paid: 'bg-success',
      COD: 'bg-secondary',
      Pending: 'bg-warning text-dark',
    };
    return classes[payment] || 'bg-secondary';
  };

  const orderHasPrescription = (order) => !!order.hasPrescription || getOrderItems(order).some((i) => i.requiresPrescription);

  const openPrescriptionViewer = (order) => {
    setViewingPrescription(order);
    setViewedPrescriptionIds((prev) => new Set(prev).add(order._id));
  };

  // ── Status dot color for badges ────────────────────────────────────────
  const getStatusDot = (status) => {
    const dots = {
      Pending: '#f59e0b',
      Confirmed: '#3b82f6',
      Assigned: '#3b82f6',
      Preparing: '#f59e0b',
      Ready: '#10b981',
      available_for_pickup: '#f59e0b',
      Dispatched: '#6366f1',
      Delivered: '#10b981',
      Rejected: '#ef4444',
      Returned: '#dc2626',
      ready_for_pickup: '#f59e0b',
      picked_up: '#10b981',
    };
    return dots[status] || '#9ca3af';
  };

  const getPaymentDot = (payment) => {
    const dots = {
      Paid: '#10b981',
      COD: '#6b7280',
      Pending: '#f59e0b',
    };
    return dots[payment] || '#9ca3af';
  };

  // ── Left border accent class per status ────────────────────────────────
  const getCardAccent = (status) => {
    const classes = {
      Pending: 'pending',
      Confirmed: 'confirmed',
      Assigned: 'assigned',
      Preparing: 'preparing',
      Ready: 'ready',
      available_for_pickup: 'ready',
      Dispatched: 'dispatched',
      Delivered: 'delivered',
      Rejected: 'rejected',
      Returned: 'rejected',
      ready_for_pickup: 'ready-for-pickup',
      picked_up: 'picked-up',
    };
    return classes[status] || '';
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const hasActiveFilters = statusFilter !== 'All' || paymentFilter !== 'All';

  const clearFilters = () => {
    setStatusFilter('All');
    setPaymentFilter('All');
  };

  // A delivery order can only be dispatched once the cashier has marked it
  // Ready (backend/utils/orderFlow.js enforces this too) — shown as a disabled
  // button rather than omitted entirely, so it's clear dispatch is coming, just
  // not yet available.
  const renderWaitingDispatch = () => (
    <button
      type="button"
      disabled
      className="btn-gradient btn-dispatch btn-dispatch-waiting"
      title="Waiting for cashier to prepare order"
    >
      <i className="bi bi-hourglass-split me-1"></i> Waiting for cashier to prepare order
    </button>
  );

  // ── Smart contextual action buttons (no duplicate dropdown) ───────────
  const renderOrderActions = (order) => {
    const isBusy = actionLoadingId === order._id;

    if (order.orderStatus === 'Pending') {
      const needsPrescriptionCheck = orderHasPrescription(order) && !viewedPrescriptionIds.has(order._id);
      return (
        <div className="d-flex flex-column flex-sm-row gap-2">
          <button
            onClick={() => needsPrescriptionCheck ? openPrescriptionViewer(order) : handleAcceptOrder(order._id)}
            disabled={isBusy}
            className="btn-gradient btn-accept w-100 w-sm-auto"
            title={needsPrescriptionCheck ? 'View the prescription first' : undefined}
          >
            <i className="bi bi-check-circle me-1"></i> {isBusy ? 'Accepting...' : needsPrescriptionCheck ? 'View Rx to Accept' : 'Accept'}
          </button>
          <button
            onClick={() => handleRejectOrder(order._id)}
            disabled={isBusy}
            className="btn-gradient btn-reject w-100 w-sm-auto"
          >
            <i className="bi bi-x-circle me-1"></i> {isBusy ? 'Rejecting...' : 'Reject'}
          </button>
        </div>
      );
    }

    if (order.orderStatus === 'Confirmed') {
      const recommendedId = getRecommendedCashierId();
      const currentSelected = selectedCashierId[order._id] || '';
      const isAssigning = assigningId === order._id;
      return (
        <div className="assign-controls d-flex flex-column flex-md-row gap-2 w-100">
          <div className="assign-control-left d-flex flex-column flex-sm-row gap-2 flex-grow-1">
            <div className="assign-select-wrapper flex-grow-1">
              <select
                className="assign-select"
                value={currentSelected}
                disabled={isAssigning}
                onChange={(e) =>
                  setSelectedCashierId(prev => ({ ...prev, [order._id]: e.target.value }))
                }
              >
                <option value="">Select Cashier...</option>
                {cashiers.map(cashier => {
                  const count = getActiveOrderCount(cashier._id);
                  const isRecommended = recommendedId && String(recommendedId) === String(cashier._id);
                  return (
                    <option
                      key={cashier._id}
                      value={cashier._id}
                      className={isRecommended ? 'assign-option-recommended' : ''}
                    >
                      {cashier.name} ({count} active){isRecommended ? ' ⭐ ← recommended' : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            <button
              onClick={() => handleAssignOrder(order)}
              disabled={!currentSelected || isAssigning}
              className="btn-assign"
            >
              {isAssigning ? (
                <>
                  <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                  Assigning...
                </>
              ) : (
                <>
                  <i className="bi bi-person-plus me-1"></i> Assign
                </>
              )}
            </button>
          </div>
          {/* A pickup order is collected at the counter, never dispatched. A
              Confirmed delivery order has no cashier assigned yet, let alone
              Ready, so Dispatch always shows disabled here. */}
          {!isPickup(order) && renderWaitingDispatch()}
        </div>
      );
    }

    if (order.orderStatus === 'Assigned' || order.orderStatus === 'Preparing') {
      const preparing = order.orderStatus === 'Preparing';
      const pickup = isPickup(order);
      return (
        <div className="d-flex flex-column flex-sm-row gap-2 align-items-stretch align-items-md-center w-100">
          <div className="assigned-info flex-grow-1">
            <div className="assigned-to-text">
              👤 Assigned to: <strong>{getAssignedCashierName(order)}</strong>
            </div>
            <div className="waiting-note">
              {pickup
                ? (preparing ? 'Cashier is packing this order for counter collection...' : 'Waiting for cashier to pack for pickup...')
                : (preparing ? 'Cashier is preparing this order...' : 'Waiting for cashier to prepare...')}
            </div>
          </div>
          {/* Still Assigned or only Preparing — the cashier hasn't marked it
              Ready yet, so Dispatch stays disabled (backend/utils/orderFlow.js
              rejects the transition either way). */}
          {!pickup && renderWaitingDispatch()}
        </div>
      );
    }

    if (order.orderStatus === 'ready_for_pickup') {
      return (
        <div className="d-flex flex-column flex-sm-row gap-2 align-items-stretch align-items-md-center w-100">
          <div className="assigned-info flex-grow-1">
            <div className="assigned-to-text">
              <i className="bi bi-shop me-1"></i> Packed by: <strong>{getAssignedCashierName(order)}</strong>
            </div>
            <div className="waiting-note pickup-note">🏪 Ready at the counter — waiting for the customer to collect</div>
          </div>
          <button
            onClick={() => handlePickupComplete(order._id)}
            disabled={isBusy}
            className="btn-gradient btn-accept"
          >
            <i className="bi bi-bag-check me-1"></i> {isBusy ? 'Updating...' : 'Mark as Picked Up'}
          </button>
        </div>
      );
    }

    if (order.orderStatus === 'picked_up') {
      return (
        <div className="status-done delivered">
          <i className="bi bi-bag-check-fill"></i> Picked Up
        </div>
      );
    }

    if (order.orderStatus === 'Ready' || order.orderStatus === 'available_for_pickup') {
      const offered = riderOf(order);
      const awaitingRider = isAwaitingRider(order);
      const stuck = isStuck(order);
      const isAssigningRider = assigningRiderId === order._id;
      const currentRider = selectedRiderId[order._id] || '';
      const isCod = order.paymentMethod === 'cod';

      return (
        <div className="d-flex flex-column gap-2 w-100">
          <div className="assigned-info">
            <div className="assigned-to-text">
              <i className="bi bi-person-check-fill me-1"></i> Packed by: <strong>{getAssignedCashierName(order)}</strong>
            </div>
            <div className="waiting-note ready-note">
              {awaitingRider
                ? (stuck
                  ? '⚠️ No rider accepted — assign one manually'
                  : '📡 Broadcasting to nearby riders… (or assign one yourself)')
                : offered
                ? order.riderAcceptedAt
                  ? `🛵 ${getAssignedRiderName(order)} is collecting this order`
                  : `⏳ Waiting for ${getAssignedRiderName(order)} to accept…`
                : '✅ Order is ready — assign a rider or dispatch it yourself'}
            </div>
          </div>

          {/* A pickup order never has a rider; only deliveries reach this branch
              with a rider control. */}
          {!isPickup(order) && !order.riderAcceptedAt && (
            <div className="assign-controls d-flex flex-column flex-md-row gap-2 w-100">
              <div className="assign-control-left d-flex flex-column flex-sm-row gap-2 flex-grow-1">
                <div className="assign-select-wrapper flex-grow-1">
                  <select
                    className="assign-select"
                    value={currentRider}
                    disabled={isAssigningRider}
                    onChange={(e) =>
                      setSelectedRiderId(prev => ({ ...prev, [order._id]: e.target.value }))
                    }
                  >
                    <option value="">Select Rider...</option>
                    {riders.map(rider => {
                      // A rider at the cash cap can still take prepaid work, so
                      // they are only unselectable for a COD order — and the
                      // reason is spelled out rather than failing on submit.
                      const blocked = isCod && rider.codCapReached;
                      return (
                        <option key={rider._id} value={rider._id} disabled={blocked}>
                          {rider.name} · ⭐{(Number(rider.rating) || 0).toFixed(1)} · {rider.totalDeliveries} trips
                          {rider.activeOrders > 0 ? ` · ${rider.activeOrders} active` : ' · free'}
                          {blocked ? ' — at cash limit' : ''}
                        </option>
                      );
                    })}
                    {riders.length === 0 && <option value="" disabled>No riders online</option>}
                  </select>
                </div>
                <button
                  onClick={() => handleAssignRider(order)}
                  disabled={!currentRider || isAssigningRider}
                  className="btn-assign-rider"
                >
                  {isAssigningRider ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                      Offering...
                    </>
                  ) : (
                    <>
                      <i className="bi bi-scooter me-1"></i> {offered ? 'Reassign' : 'Assign Rider'}
                    </>
                  )}
                </button>
              </div>
              <button
                onClick={() => handleStatusChange(order._id, 'Dispatched')}
                disabled={isBusy}
                className="btn-gradient btn-dispatch"
              >
                <i className="bi bi-truck me-1"></i> {isBusy ? 'Updating...' : 'Dispatch without rider'}
              </button>
            </div>
          )}
        </div>
      );
    }

    if (order.orderStatus === 'Dispatched') {
      return (
        <button
          onClick={() => handleStatusChange(order._id, 'Delivered')}
          disabled={isBusy}
          className="btn-gradient btn-accept"
        >
          <i className="bi bi-check2-circle me-1"></i> {isBusy ? 'Updating...' : 'Mark as Delivered'}
        </button>
      );
    }

    // Terminal states — status confirmation on the right side
    if (order.orderStatus === 'Delivered') {
      return (
        <div className="status-done delivered">
          <i className="bi bi-check-circle-fill"></i> Delivered
        </div>
      );
    }

    // A rider is bringing this order back. The handover code proves they actually
    // reached the counter, and it is fetched on demand rather than pushed into a
    // notification — a stored notification put the code in cleartext in front of
    // every cashier and the CEO, permanently, defeating the point of it.
    if (order.orderStatus === 'Dispatched' && order.returnRequestedAt) {
      const code = returnCodes[order._id];
      return (
        <div className="return-incoming">
          <div className="return-incoming-head">
            <i className="bi bi-arrow-return-left"></i>{' '}
            Return incoming from {getAssignedRiderName(order)}
          </div>
          {code ? (
            <div className="return-incoming-code">
              Read out: <strong>{code}</strong>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-outline-warning"
              disabled={returnCodeBusy === order._id}
              onClick={() => fetchReturnCode(order._id)}
            >
              {returnCodeBusy === order._id ? 'Fetching…' : 'Show handover code'}
            </button>
          )}
        </div>
      );
    }

    // A returned order is closed: the customer refused it, the stock went back on
    // the shelf and the rider owes nothing. Nothing left for the manager to do.
    if (order.orderStatus === 'Returned') {
      return (
        <div className="status-done rejected">
          <i className="bi bi-arrow-return-left"></i> Returned by {getAssignedRiderName(order)}
        </div>
      );
    }

    if (order.orderStatus === 'Rejected') {
      return (
        <div className="status-done rejected">
          <i className="bi bi-x-circle-fill"></i> Rejected
        </div>
      );
    }

    return null;
  };

  // Order ticket card. Grouped top-to-bottom the way a manager reads one:
  // who/what/how much → who is handling it → what is in the bag → where it goes
  // → what to do next.
  const renderOrderCard = (order) => {
    const items = getOrderItems(order);
    const itemCount = items.reduce((sum, i) => sum + (i.quantity || 0), 0);
    const typeBadge = getOrderTypeBadge(order);
    const handler = getHandlerName(order);

    return (
      <div key={order._id} id={`order-card-${order._id}`} className={`order-card ${getCardAccent(order.orderStatus)}`}>
        {/* Card Header */}
        <div className="order-card-header">
          <div className="order-head-left">
            <span className="order-id-wrap">
              <span className="order-id-prefix">Order</span>
              <span className="order-id-value">#{order.orderId}</span>
            </span>
            <span className="order-head-time">
              <i className="bi bi-calendar3"></i> {formatDate(order.createdAt)}
            </span>
          </div>
          <div className="order-badge-row">
            <span className={`badge rounded-pill ${typeBadge.cls}`}>
              <span className="badge-dot" style={{ background: typeBadge.dot }}></span>
              {typeBadge.label}
            </span>
            <span className={`badge rounded-pill ${getStatusBadge(order.orderStatus)}`}>
              <span className="badge-dot" style={{ background: getStatusDot(order.orderStatus) }}></span>
              {isAwaitingRider(order) && !isStuck(order) && <i className="bi bi-broadcast me-1 broadcast-pulse"></i>}
              {orderStatusLabel(order)}
            </span>
            <span className={`badge rounded-pill ${getPaymentBadge(order.paymentStatus)}`}>
              <span className="badge-dot" style={{ background: getPaymentDot(order.paymentStatus) }}></span>
              {order.paymentStatus}
            </span>
            {orderHasPrescription(order) && (
              <span className="badge rounded-pill badge-rx-pill">
                <i className="bi bi-file-earmark-medical"></i> Rx
              </span>
            )}
          </div>
        </div>

        {/* Card Body */}
        <div className="order-card-body">
          {/* Customer / contact / total */}
          <div className="stat-grid">
            <div className="stat-box">
              <div className="stat-label"><i className="bi bi-person"></i> Customer</div>
              <div className="stat-value text-truncate">{order.customerName}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label"><i className="bi bi-telephone"></i> Contact</div>
              <div className="stat-value text-truncate">{order.contactNumber || 'N/A'}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label"><i className="bi bi-bag"></i> Items</div>
              <div className="stat-value">{itemCount} item{itemCount === 1 ? '' : 's'}</div>
            </div>
            <div className="stat-box stat-box-total">
              <div className="stat-label"><i className="bi bi-cash-coin"></i> Total</div>
              <div className="stat-value total">Rs. {order.totalAmount}</div>
            </div>
          </div>

          {/* Who is handling this order — cashier and, for deliveries, rider */}
          <div className="assignment-strip">
            <div className="assignment-item">
              <span className="assignment-icon">
                <i className={`bi ${order.orderType === 'walkin' ? 'bi-cash-coin' : 'bi-person-badge'}`}></i>
              </span>
              <div className="assignment-text">
                <span className="assignment-label">{order.orderType === 'walkin' ? 'Sold by' : 'Cashier'}</span>
                <span className={`assignment-value ${handler ? '' : 'is-none'}`}>
                  {handler || 'Not assigned'}
                </span>
              </div>
            </div>

            {riderOf(order) && (
              <div className="assignment-item">
                <span className="assignment-icon assignment-icon-rider">
                  <i className="bi bi-scooter"></i>
                </span>
                <div className="assignment-text">
                  <span className="assignment-label">Rider</span>
                  <span className="assignment-value">
                    {getAssignedRiderName(order)}
                    {!order.riderAcceptedAt && order.orderStatus === 'Ready' && (
                      <span className="rider-pending">· awaiting acceptance</span>
                    )}
                    {order.orderStatus === 'Dispatched' && order.otpVerified && (
                      <span className="rider-verified">· code verified</span>
                    )}
                  </span>
                </div>
                {/* The rider's thread for this delivery. Only offered while they
                    hold the order — the server refuses the thread otherwise, so a
                    button here would only produce an error. */}
                {RIDER_CHATTABLE.includes(order.orderStatus) && order.riderAcceptedAt && (
                  <button
                    type="button"
                    className="btn-rider-chat"
                    title={`Message ${getAssignedRiderName(order)}`}
                    onClick={() => setChatOrder(order)}
                  >
                    <i className="bi bi-chat-dots-fill"></i> Chat
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Order Items */}
          <div className="card-section">
            <div className="section-header">
              <i className="bi bi-basket2"></i> Order Items
              <span className="section-count">{items.length}</span>
            </div>
            <div className="medicine-list">
              {items.map((item, index) => (
                <div key={item.medicineId || index} className="medicine-row">
                  <div className="medicine-main">
                    <div className="medicine-name">
                      {item.name}
                      {item.requiresPrescription && (
                        <span className="medicine-rx" title="Prescription required">Rx</span>
                      )}
                    </div>
                    <div className="medicine-price">Rs. {item.unitPrice} each</div>
                  </div>
                  <span className="medicine-qty">×{item.quantity}</span>
                  <span className="medicine-line-total">Rs. {item.unitPrice * item.quantity}</span>
                </div>
              ))}
            </div>
            <div className="medicine-total-row">
              <span>Order total</span>
              <strong>Rs. {order.totalAmount}</strong>
            </div>
          </div>

          <div className="order-detail-grid">
            {/* Collection point / Delivery Address. A pickup order carries no
                deliveryAddress at all, so it gets its own section rather than
                rendering "undefined, undefined - undefined". */}
            {isPickup(order) ? (
              <div className="card-section">
                <div className="section-header">
                  <i className="bi bi-shop"></i> Pickup Location
                </div>
                <div className="address-box">
                  <span className="address-pin"><i className="bi bi-geo-alt-fill"></i></span>
                  <span className="address-text">
                    Collect from: {order.pickupAddress || 'the pharmacy counter'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="card-section">
                <div className="section-header">
                  <i className="bi bi-geo-alt"></i> Delivery Address
                </div>
                {order.deliveryAddress?.street ? (
                  <div className="address-box">
                    <span className="address-pin"><i className="bi bi-geo-alt-fill"></i></span>
                    <span className="address-text">
                      {order.deliveryAddress.street}, {order.deliveryAddress.city},{' '}
                      {order.deliveryAddress.state} - {order.deliveryAddress.zipCode}
                    </span>
                  </div>
                ) : (
                  <div className="address-box address-box-empty">
                    <span className="address-pin"><i className="bi bi-geo-alt"></i></span>
                    <span className="address-text">No delivery address provided</span>
                  </div>
                )}
              </div>
            )}

            {/* Prescription */}
            {order.prescriptionUrl && (
              <div className="card-section">
                <div className="section-header">
                  <i className="bi bi-file-earmark-medical"></i> Prescription
                </div>
                <button
                  type="button"
                  className="btn-view-rx"
                  onClick={() => openPrescriptionViewer(order)}
                >
                  <i className="bi bi-eye"></i> View Prescription
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Action Footer */}
        <div className="card-footer-bar">
          {renderOrderActions(order)}
        </div>
      </div>
    );
  };

  return (
    <div className="orders-page">
      {/* ── Page Header ── */}
      <div className="orders-header-bar">
        <div className="orders-header-main">
          <div className="orders-header-icon">
            <i className="bi bi-clipboard2-check"></i>
          </div>
          <div>
            <h4 className="orders-title">Manage Orders</h4>
            <p className="orders-subtitle">View, accept, reject and track customer orders</p>
          </div>
        </div>
        <button type="button" className="orders-refresh-btn" onClick={fetchOrders} disabled={loading}>
          <i className="bi bi-arrow-clockwise"></i> Refresh
        </button>
      </div>

      <div className="orders-content">
        {error && (
          <div className="orders-alert orders-alert-error">
            <i className="bi bi-exclamation-triangle-fill"></i>
            <span>{error}</span>
          </div>
        )}

        {toast && (
          <div className="orders-alert orders-alert-success">
            <i className="bi bi-bell-fill"></i>
            <span>{toast}</span>
          </div>
        )}

        {/* ── Live counts. Each tile sets the status filter this page already
            has — a shortcut into the same dropdown, not a second filter. ── */}
        <div className="orders-summary">
          {SUMMARY_TILES.map((tile) => {
            const count = tile.key === 'All'
              ? orders.length
              : orders.filter((o) => tile.match.includes(o.orderStatus)).length;
            return (
              <button
                key={tile.key}
                type="button"
                className={`orders-summary-tile ${statusFilter === tile.key ? 'active' : ''} tone-${tile.tone}`}
                onClick={() => setStatusFilter(tile.key)}
              >
                <span className="summary-icon"><i className={`bi ${tile.icon}`}></i></span>
                <span className="summary-body">
                  <span className="summary-count">{count}</span>
                  <span className="summary-label">{tile.label}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* ── Filter Bar ── */}
        <div className="filter-bar">
          <div className="filter-row">
            <div className="filter-group">
              <label htmlFor="statusFilter" className="filter-label">
                <i className="bi bi-funnel"></i> Order Status
              </label>
              <div className="filter-select-wrapper">
                <select
                  id="statusFilter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="filter-select"
                >
                  {orderStatuses.map(status => (
                    // The value must stay the raw status — it is passed straight
                    // to GET /orders?status= and matched against the DB value.
                    <option key={status} value={status}>{statusLabel(status)}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="filter-group">
              <label htmlFor="paymentFilter" className="filter-label">
                <i className="bi bi-credit-card"></i> Payment Status
              </label>
              <div className="filter-select-wrapper">
                <select
                  id="paymentFilter"
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value)}
                  className="filter-select"
                >
                  {paymentStatuses.map(status => (
                    <option key={status} value={status}>{status}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="filter-foot">
            <span className="filter-result-count">
              <strong>{filteredOrders.length}</strong> of {orders.length} orders
            </span>
            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="clear-btn"
              >
                <i className="bi bi-x-circle"></i> Clear Filters
              </button>
            )}
          </div>
        </div>

        {/* ── Stuck dispatches: nobody accepted the broadcast. Hidden when none. ── */}
        {orders.some(isStuck) && (
          <div className="stuck-orders-section">
            <div className="stuck-orders-title">
              <i className="bi bi-exclamation-triangle-fill"></i> Needs manual assignment
            </div>
            {orders.filter(isStuck).map((o) => (
              <div key={o._id} className="stuck-orders-row">
                <span><strong>#{o.orderId}</strong> · {o.customerName}</span>
                <button type="button" className="btn-assign-rider" onClick={() => scrollToOrder(o._id)}>
                  <i className="bi bi-scooter me-1"></i> Assign rider
                </button>
              </div>
            ))}
          </div>
        )}

        {/* ── Content ── */}
        {loading ? (
          /* Skeleton loading cards */
          <div>
            {[1, 2, 3].map((i) => (
              <div key={i} className="card order-card mb-3">
                <div className="card-header order-card-header">
                  <div className="d-flex justify-content-between align-items-center">
                    <div className="skeleton-block" style={{ width: '110px', height: '20px' }}></div>
                    <div className="d-flex gap-2">
                      <div className="skeleton-block" style={{ width: '60px', height: '20px', borderRadius: '999px' }}></div>
                      <div className="skeleton-block" style={{ width: '50px', height: '20px', borderRadius: '999px' }}></div>
                    </div>
                  </div>
                </div>
                <div className="card-body order-card-body">
                  <div className="stat-grid">
                    {[1, 2, 3, 4].map((j) => (
                      <div key={j} className="stat-box">
                        <div className="skeleton-block" style={{ width: '24px', height: '18px' }}></div>
                        <div className="skeleton-block mt-2" style={{ width: '50%', height: '10px' }}></div>
                        <div className="skeleton-block mt-1" style={{ width: '70%', height: '14px' }}></div>
                      </div>
                    ))}
                  </div>
                  <div className="skeleton-block mt-4" style={{ width: '120px', height: '14px' }}></div>
                  <div className="skeleton-block mt-2" style={{ width: '80%', height: '13px' }}></div>
                  <div className="skeleton-block mt-2" style={{ width: '60%', height: '13px' }}></div>
                  <div className="skeleton-block mt-4" style={{ width: '140px', height: '14px' }}></div>
                  <div className="skeleton-block mt-2" style={{ width: '70%', height: '40px', borderRadius: '10px' }}></div>
                </div>
                <div className="card-footer-bar">
                  <div className="skeleton-block" style={{ width: '120px', height: '36px', borderRadius: '8px' }}></div>
                </div>
              </div>
            ))}
          </div>
        ) : filteredOrders.length === 0 ? (
          /* Empty state */
          <div className="orders-empty-card">
            <div className="orders-empty-icon">
              <i className="bi bi-inbox"></i>
            </div>
            <h5 className="orders-empty-title">No orders found</h5>
            <p className="orders-empty-text">New orders will appear here when customers place them</p>
          </div>
        ) : (
          /* Orders list */
          <div>
            {filteredOrders.map((order) => renderOrderCard(order))}
          </div>
        )}
      </div>

      {/* Prescription Viewer Modal */}
      {viewingPrescription && (
        <div
          onClick={() => setViewingPrescription(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1050, padding: '20px' }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: '16px', maxWidth: '90vw', maxHeight: '90vh', overflow: 'auto', padding: '20px' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="m-0">Prescription — Order #{viewingPrescription.orderId}</h5>
              <button className="btn-close" onClick={() => setViewingPrescription(null)}></button>
            </div>
            {viewingPrescription.prescriptionUrl ? (
              viewingPrescription.prescriptionUrl.toLowerCase().endsWith('.pdf') ? (
                <a href={mediaUrl(viewingPrescription.prescriptionUrl)} target="_blank" rel="noopener noreferrer">
                  Open PDF prescription
                </a>
              ) : (
                <img src={mediaUrl(viewingPrescription.prescriptionUrl)} alt="Prescription" style={{ maxWidth: '100%', maxHeight: '75vh', borderRadius: '8px' }} />
              )
            ) : (
              <p>No prescription was uploaded for this order.</p>
            )}
          </div>
        </div>
      )}

      {/* ── Rider chat ──
          Mounted as a sibling of the prescription modal, the pattern this page
          already uses for an overlay. One panel for whichever order is open. */}
      {liveChatOrder && (
        <OrderChatPanel
          orderId={liveChatOrder._id}
          orderIdDisplay={liveChatOrder.orderId}
          peerId={idOf(liveChatOrder.riderId)}
          peerName={getAssignedRiderName(liveChatOrder)}
          peerLabel="Rider"
          closed={!RIDER_CHATTABLE.includes(liveChatOrder.orderStatus)}
          quickMessages={MANAGER_QUICK}
          onClose={() => setChatOrder(null)}
        />
      )}

      {/* ── Scoped CSS overrides ── */}
      <style>{`
        .orders-page {
          background: #f1f5f9;
          min-height: 100vh;
          overflow-x: hidden;
          max-width: 1200px;
          margin: 0 auto;
          box-sizing: border-box;
        }

        /* ── Page Header ── */
        .orders-header-bar {
          background: #ffffff;
          border-bottom: 1px solid #e5e7eb;
          padding: 18px 24px;
          margin-bottom: 20px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          flex-wrap: wrap;
        }

        .orders-header-main {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
        }

        .orders-header-icon {
          width: 42px;
          height: 42px;
          border-radius: 12px;
          background: #ecfdf5;
          color: #059669;
          font-size: 19px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }

        .orders-title {
          font-size: 20px;
          font-weight: 800;
          color: #0f172a;
          margin: 0;
          letter-spacing: -0.3px;
        }

        .orders-subtitle {
          font-size: 12.5px;
          color: #64748b;
          margin: 2px 0 0;
        }

        .orders-refresh-btn {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 9px 15px;
          background: #fff;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          color: #334155;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.16s ease;
        }

        .orders-refresh-btn:hover:not(:disabled) {
          border-color: #10b981;
          color: #047857;
          background: #f0fdf4;
        }

        .orders-refresh-btn:disabled { opacity: 0.6; cursor: not-allowed; }

        .orders-content {
          padding: 0 24px 28px 24px;
        }

        /* ── Alerts ── */
        .orders-alert {
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 11px 15px;
          border-radius: 11px;
          font-size: 13px;
          font-weight: 500;
          margin-bottom: 14px;
        }

        .orders-alert-error {
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #991b1b;
        }

        .orders-alert-success {
          background: #ecfdf5;
          border: 1px solid #a7f3d0;
          color: #065f46;
        }

        /* ── Status summary tiles ── */
        .orders-summary {
          display: grid;
          grid-template-columns: repeat(6, minmax(0, 1fr));
          gap: 10px;
          margin-bottom: 16px;
        }

        .orders-summary-tile {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px 14px;
          background: #fff;
          border: 1px solid #e5e7eb;
          border-radius: 12px;
          cursor: pointer;
          text-align: left;
          transition: all 0.16s ease;
          box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05);
          min-width: 0;
        }

        .orders-summary-tile:hover {
          border-color: #cbd5e1;
          transform: translateY(-1px);
        }

        .orders-summary-tile.active {
          border-color: #10b981;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
        }

        .summary-icon {
          width: 32px;
          height: 32px;
          border-radius: 9px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 14px;
          flex-shrink: 0;
        }

        .tone-slate .summary-icon { background: #f1f5f9; color: #475569; }
        .tone-amber .summary-icon { background: #fef3c7; color: #b45309; }
        .tone-blue .summary-icon { background: #dbeafe; color: #1d4ed8; }
        .tone-green .summary-icon { background: #d1fae5; color: #047857; }
        .tone-indigo .summary-icon { background: #e0e7ff; color: #4338ca; }

        .summary-body {
          display: flex;
          flex-direction: column;
          min-width: 0;
        }

        .summary-count {
          font-size: 18px;
          font-weight: 800;
          color: #0f172a;
          line-height: 1.15;
        }

        .summary-label {
          font-size: 11px;
          font-weight: 600;
          color: #94a3b8;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        /* ── Filter Bar ── */
        .filter-bar {
          background: white;
          border: 1px solid #e5e7eb;
          border-radius: 14px;
          padding: 16px 18px;
          box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05);
          margin-bottom: 18px;
        }

        .filter-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 14px;
        }

        .filter-group {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .filter-label {
          font-size: 11px;
          font-weight: 700;
          color: #94a3b8;
          text-transform: uppercase;
          letter-spacing: 0.6px;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .filter-select-wrapper {
          position: relative;
        }

        .filter-select {
          appearance: none;
          -webkit-appearance: none;
          width: 100%;
          height: 42px;
          padding: 0 38px 0 13px;
          font-size: 13.5px;
          font-weight: 500;
          color: #1e293b;
          background: #f8fafc;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .filter-select:hover {
          background: #f1f5f9;
          border-color: #cbd5e1;
        }

        .filter-select:focus {
          outline: none;
          border-color: #10b981;
          background: white;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
        }

        /* Custom dropdown arrow */
        .filter-select-wrapper::after {
          content: "▼";
          position: absolute;
          right: 14px;
          top: 50%;
          transform: translateY(-50%);
          font-size: 9px;
          color: #94a3b8;
          pointer-events: none;
        }

        .filter-foot {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
          margin-top: 14px;
          padding-top: 12px;
          border-top: 1px solid #f1f5f9;
        }

        .filter-result-count {
          font-size: 12.5px;
          color: #64748b;
        }

        .filter-result-count strong { color: #0f172a; }

        .clear-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 7px 14px;
          font-size: 12.5px;
          font-weight: 600;
          color: #64748b;
          background: transparent;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .clear-btn:hover {
          background: #f1f5f9;
          color: #475569;
          border-color: #cbd5e1;
        }

        /* ── Order Card Shell ── */
        .order-card {
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 14px;
          box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05);
          transition: box-shadow 0.16s ease;
          overflow: hidden;
          margin-bottom: 16px;
          padding: 0;
        }

        .order-card:hover {
          box-shadow: 0 8px 22px rgba(16, 24, 40, 0.09);
        }

        .order-card.pending { border-left: 4px solid #f59e0b; }
        .order-card.confirmed { border-left: 4px solid #3b82f6; }
        .order-card.assigned { border-left: 4px solid #3b82f6; }
        .order-card.preparing { border-left: 4px solid #f59e0b; }
        .order-card.ready { border-left: 4px solid #10b981; }
        .order-card.dispatched { border-left: 4px solid #6366f1; }
        .order-card.delivered { border-left: 4px solid #10b981; }
        .order-card.rejected { border-left: 4px solid #ef4444; }
        .order-card.ready-for-pickup { border-left: 4px solid #f59e0b; }
        .order-card.picked-up { border-left: 4px solid #10b981; }

        /* ── Card Header ── */
        .order-card-header {
          padding: 13px 18px;
          border-bottom: 1px solid #f1f5f9;
          background: #fcfdfe;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }

        .order-head-left {
          display: flex;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          min-width: 0;
        }

        .order-id-wrap {
          display: inline-flex;
          align-items: baseline;
          gap: 5px;
        }

        .order-id-prefix {
          font-size: 11px;
          color: #94a3b8;
          text-transform: uppercase;
          letter-spacing: 0.6px;
          font-weight: 700;
        }

        .order-id-value {
          font-family: 'SF Mono', Monaco, monospace;
          font-size: 14px;
          color: #0f172a;
          font-weight: 700;
        }

        .order-head-time {
          font-size: 12px;
          color: #94a3b8;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        }

        .order-badge-row {
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
          justify-content: flex-end;
        }

        .badge {
          font-weight: 600;
          padding: 0.35em 0.7em;
          font-size: 0.72rem;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        }

        .badge-rx-pill {
          background: #fee2e2;
          color: #991b1b;
        }

        .badge-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          display: inline-block;
          flex-shrink: 0;
        }

        /* ── Card Body ── */
        .order-card-body {
          padding: 16px 18px;
        }

        /* ── Mini Stat Grid ── */
        .stat-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 10px;
          margin-bottom: 14px;
        }

        .stat-box {
          background: #f8fafc;
          border: 1px solid #eef2f7;
          border-radius: 10px;
          padding: 11px 13px;
          min-width: 0;
        }

        .stat-box.stat-box-total {
          background: #f0fdf4;
          border-color: #bbf7d0;
        }

        .stat-label {
          color: #94a3b8 !important;
          font-size: 10.5px !important;
          text-transform: uppercase !important;
          letter-spacing: 0.6px !important;
          margin-bottom: 4px !important;
          display: flex !important;
          align-items: center;
          gap: 5px;
          font-weight: 700 !important;
        }

        .stat-value {
          color: #0f172a !important;
          font-size: 14px !important;
          font-weight: 700 !important;
          display: block !important;
        }

        .stat-value.total {
          color: #047857 !important;
          font-size: 16px !important;
        }

        /* ── Assignment strip ── */
        .assignment-strip {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
          gap: 10px;
          margin-bottom: 16px;
        }

        .assignment-item {
          display: flex;
          align-items: center;
          gap: 10px;
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          padding: 9px 12px;
          min-width: 0;
        }

        .assignment-icon {
          width: 30px;
          height: 30px;
          border-radius: 9px;
          background: #eef2ff;
          color: #4338ca;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 13px;
          flex-shrink: 0;
        }

        .assignment-icon-rider {
          background: #ecfdf5;
          color: #047857;
        }

        .assignment-text {
          display: flex;
          flex-direction: column;
          min-width: 0;
        }

        .assignment-label {
          font-size: 10.5px;
          font-weight: 700;
          color: #94a3b8;
          text-transform: uppercase;
          letter-spacing: 0.6px;
        }

        .assignment-value {
          font-size: 13px;
          font-weight: 700;
          color: #0f172a;
          word-break: break-word;
        }

        .assignment-value.is-none {
          color: #94a3b8;
          font-weight: 600;
        }

        .rider-pending { color: #b45309; font-weight: 600; font-size: 11.5px; margin-left: 4px; }
        .rider-verified { color: #047857; font-weight: 600; font-size: 11.5px; margin-left: 4px; }

        /* Chat with the rider carrying this order. */
        .btn-rider-chat {
          margin-left: auto;
          background: #ecfdf5;
          border: 1px solid #a7f3d0;
          color: #065f46;
          border-radius: 8px;
          padding: 5px 11px;
          font-size: 11.5px;
          font-weight: 700;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          transition: background 0.15s ease;
          flex-shrink: 0;
        }

        .btn-rider-chat:hover { background: #d1fae5; }

        /* ── Sections ── */
        .card-section {
          margin-bottom: 16px;
          min-width: 0;
        }

        .card-section:last-child { margin-bottom: 0; }

        .section-header {
          font-size: 11px;
          font-weight: 700;
          color: #94a3b8;
          margin-bottom: 9px;
          display: flex;
          align-items: center;
          gap: 7px;
          text-transform: uppercase;
          letter-spacing: 0.6px;
        }

        .section-count {
          background: #f1f5f9;
          color: #475569;
          border-radius: 999px;
          padding: 1px 8px;
          font-size: 10.5px;
          font-weight: 700;
          letter-spacing: 0;
        }

        /* Address and prescription sit side by side when there is room. */
        .order-detail-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
          gap: 14px;
        }

        /* ── Medicine Rows ── */
        .medicine-list {
          border: 1px solid #eef2f7;
          border-radius: 10px;
          overflow: hidden;
        }

        .medicine-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          padding: 10px 14px;
          background: #ffffff;
          border-bottom: 1px solid #f1f5f9;
        }

        .medicine-row:nth-child(even) { background: #fcfdfe; }
        .medicine-row:last-child { border-bottom: none; }

        .medicine-main {
          min-width: 0;
          flex: 1;
        }

        .medicine-name {
          font-weight: 600;
          color: #0f172a;
          font-size: 13.5px;
          word-break: break-word;
        }

        .medicine-rx {
          color: #dc2626;
          margin-left: 6px;
          font-weight: 800;
          font-size: 11px;
          background: #fee2e2;
          padding: 1px 6px;
          border-radius: 5px;
        }

        .medicine-price {
          font-size: 11.5px;
          color: #94a3b8;
          margin-top: 2px;
        }

        .medicine-qty {
          background: #f1f5f9;
          color: #475569;
          font-size: 11.5px;
          font-weight: 700;
          padding: 3px 10px;
          border-radius: 999px;
          white-space: nowrap;
          flex-shrink: 0;
        }

        .medicine-line-total {
          font-size: 13px;
          font-weight: 700;
          color: #0f172a;
          white-space: nowrap;
          min-width: 74px;
          text-align: right;
        }

        .medicine-total-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-top: 9px;
          padding: 9px 14px;
          background: #f0fdf4;
          border: 1px solid #bbf7d0;
          border-radius: 10px;
          font-size: 12.5px;
          color: #065f46;
          font-weight: 600;
        }

        .medicine-total-row strong { font-size: 15px; color: #047857; }

        /* ── Address Box ── */
        .address-box {
          background: #f8fafc;
          border: 1px solid #eef2f7;
          border-radius: 10px;
          padding: 11px 14px;
          display: flex;
          align-items: flex-start;
          gap: 9px;
          height: 100%;
        }

        .address-pin {
          font-size: 14px;
          flex-shrink: 0;
          color: #10b981;
          line-height: 1.5;
        }

        .address-box-empty .address-pin { color: #cbd5e1; }
        .address-box-empty .address-text { color: #94a3b8; }

        .address-text {
          font-size: 12.5px;
          color: #334155;
          line-height: 1.6;
          font-weight: 500;
          word-break: break-word;
        }

        .btn-view-rx {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 10px 16px;
          border-radius: 10px;
          border: 1px solid #fecaca;
          background: #fef2f2;
          color: #b91c1c;
          font-size: 12.5px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .btn-view-rx:hover {
          background: #fee2e2;
          border-color: #fca5a5;
        }

        /* ── Action Footer ── */
        .card-footer-bar {
          background: #f8fafc;
          border-top: 1px solid #e5e7eb;
          padding: 14px 18px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
        }

        .btn-gradient {
          border: none;
          padding: 10px 20px;
          border-radius: 9px;
          font-weight: 600;
          font-size: 13px;
          color: white;
          cursor: pointer;
          transition: all 0.15s ease;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          white-space: nowrap;
        }

        .btn-gradient:hover:not(:disabled) {
          filter: brightness(1.07);
          transform: translateY(-1px);
        }

        .btn-gradient:disabled { cursor: not-allowed; }

        .btn-accept {
          background: #10b981;
          box-shadow: 0 2px 7px rgba(16, 185, 129, 0.3);
        }

        .btn-reject {
          background: #ef4444;
          box-shadow: 0 2px 7px rgba(239, 68, 68, 0.3);
        }

        .btn-dispatch {
          background: #3b82f6;
          box-shadow: 0 2px 7px rgba(59, 130, 246, 0.3);
        }

        .btn-dispatch-waiting {
          background: #f1f5f9;
          color: #94a3b8;
          box-shadow: none;
          cursor: not-allowed;
          border: 1px solid #e5e7eb;
        }

        .btn-dispatch-waiting:hover {
          transform: none;
          filter: none;
        }

        .status-done {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          font-weight: 700;
          font-size: 13.5px;
          padding: 8px 14px;
          border-radius: 9px;
        }

        .status-done.delivered {
          color: #047857;
          background: #ecfdf5;
          border: 1px solid #a7f3d0;
        }

        .status-done.rejected {
          color: #b91c1c;
          background: #fef2f2;
          border: 1px solid #fecaca;
        }

        /* ── Return handover ── */
        .return-incoming {
          display: flex;
          flex-direction: column;
          gap: 7px;
          background: #fffbeb;
          border: 1px solid #fcd34d;
          border-radius: 10px;
          padding: 11px 14px;
          width: 100%;
        }

        .return-incoming-head {
          font-size: 13px;
          font-weight: 700;
          color: #92400e;
        }

        .return-incoming-code {
          font-size: 13px;
          color: #92400e;
        }

        .return-incoming-code strong {
          font-family: 'SF Mono', Monaco, monospace;
          font-size: 17px;
          letter-spacing: 2px;
        }

        /* ── Assign controls ── */
        .assign-controls {
          align-items: center;
        }

        .assign-control-left {
          align-items: center;
        }

        .assign-select-wrapper {
          position: relative;
          min-width: 220px;
        }

        .assign-select {
          width: 100%;
          height: 40px;
          padding: 0 34px 0 12px;
          font-size: 13px;
          font-weight: 500;
          color: #1e293b;
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 9px;
          cursor: pointer;
          transition: all 0.15s ease;
          appearance: none;
          -webkit-appearance: none;
        }

        .assign-select:hover {
          border-color: #cbd5e1;
        }

        .assign-select:focus {
          outline: none;
          border-color: #10b981;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
        }

        .assign-select:disabled {
          background: #f1f5f9;
          cursor: not-allowed;
        }

        .assign-select-wrapper::after {
          content: "▼";
          position: absolute;
          right: 12px;
          top: 50%;
          transform: translateY(-50%);
          font-size: 9px;
          color: #94a3b8;
          pointer-events: none;
        }

        .assign-option-recommended {
          color: #059669;
          font-weight: 600;
        }

        .btn-assign,
        .btn-assign-rider {
          border: none;
          padding: 8px 18px;
          border-radius: 9px;
          font-weight: 600;
          font-size: 13px;
          color: white;
          cursor: pointer;
          transition: all 0.15s ease;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          white-space: nowrap;
          height: 40px;
        }

        .btn-assign {
          background: #3b82f6;
          box-shadow: 0 2px 6px rgba(59, 130, 246, 0.32);
        }

        /* Rider assignment. Green rather than the cashier control's blue, so the
           two Assign buttons on this page are never confused for one another. */
        .btn-assign-rider {
          background: #10b981;
          box-shadow: 0 2px 6px rgba(16, 185, 129, 0.32);
        }

        .btn-assign:hover:not(:disabled),
        .btn-assign-rider:hover:not(:disabled) {
          transform: translateY(-1px);
          filter: brightness(1.07);
        }

        .btn-assign:disabled,
        .btn-assign-rider:disabled {
          background: #cbd5e1;
          box-shadow: none;
          cursor: not-allowed;
        }

        .assigned-info {
          background: #f8fafc;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          padding: 9px 14px;
          min-width: 0;
        }

        .assigned-to-text {
          font-size: 13px;
          color: #334155;
          font-weight: 500;
        }

        .assigned-to-text strong {
          color: #0f172a;
        }

        .waiting-note {
          font-size: 11.5px;
          color: #94a3b8;
          margin-top: 2px;
        }

        .ready-note {
          color: #059669;
          font-weight: 600;
        }

        .pickup-note {
          color: #b45309;
          font-weight: 600;
        }

        /* ── Empty State ── */
        .orders-empty-card {
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 14px;
          box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05);
          padding: 60px 24px;
          text-align: center;
        }

        .orders-empty-icon {
          width: 72px;
          height: 72px;
          margin: 0 auto 14px;
          border-radius: 50%;
          background: #f1f5f9;
          color: #94a3b8;
          font-size: 30px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .orders-empty-title {
          font-size: 17px;
          font-weight: 700;
          color: #334155;
          margin: 0 0 6px 0;
        }

        .orders-empty-text {
          font-size: 13px;
          color: #94a3b8;
          margin: 0;
        }

        /* ── Skeleton ── */
        .skeleton-block {
          background: #e5e7eb;
          border-radius: 4px;
          animation: orders-pulse 1.5s ease-in-out infinite;
        }

        @keyframes orders-pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }

        /* ── Responsive ── */
        @media (max-width: 991.98px) {
          .orders-summary {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
        }

        @media (max-width: 767.98px) {
          .orders-header-bar {
            padding: 16px;
          }

          .orders-content {
            padding: 0 16px 20px 16px;
          }

          .stat-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 9px;
          }

          .order-card-header {
            padding: 12px 14px;
          }

          .order-badge-row {
            justify-content: flex-start;
          }

          .order-card-body {
            padding: 14px;
          }

          .medicine-line-total { min-width: 0; }
        }

        @media (max-width: 575.98px) {
          .w-sm-auto {
            width: 100% !important;
          }

          .orders-header-bar {
            padding: 14px;
          }

          .orders-content {
            padding: 0 12px 16px 12px;
          }

          .orders-summary {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 8px;
          }

          .card-footer-bar {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
            padding: 14px;
          }

          .card-footer-bar .btn-gradient {
            width: 100%;
          }

          .assign-controls {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
          }

          .assign-control-left {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
          }

          .assign-select-wrapper {
            min-width: 0;
            width: 100%;
          }

          .assign-select,
          .btn-assign,
          .btn-assign-rider {
            width: 100%;
          }

          .medicine-row {
            flex-wrap: wrap;
            row-gap: 4px;
          }
        }

        @media (max-width: 480px) {
          .filter-row {
            grid-template-columns: 1fr;
          }

          .filter-bar {
            padding: 14px;
          }
        }
      `}</style>
    </div>
  );
}

export default Orders;

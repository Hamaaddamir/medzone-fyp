import { useEffect, useState, useRef, useSyncExternalStore } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import UnreadBadge from '../components/UnreadBadge';
import useDirectoryChatUnread from '../components/useDirectoryChatUnread';
import useAssignedOrdersCount from './useAssignedOrdersCount';
import { getShiftState, subscribe, setShift, refreshShift } from './shiftStore';
import { getCartState, subscribe as subscribeCart, clearCart } from './cartStore';
import { showToast } from '../utils/toastStore';
import './cashier.css';

const BANNER_TIMEOUT_MS = 10000;

const typeLabel = (orderType) => {
  if (orderType === 'pickup') return 'Pickup';
  if (orderType === 'walkin') return 'Walk-in';
  return 'Delivery';
};

export default function CashierLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const shiftState = useSyncExternalStore(subscribe, getShiftState);
  const cartState = useSyncExternalStore(subscribeCart, getCartState);
  const { assignedOrders } = useSocket();
  // A cashier only ever talks to their own branch manager.
  const managerChat = useDirectoryChatUnread('/chat/team');
  const assignedWaitingCount = useAssignedOrdersCount();

  const [showShiftModal, setShowShiftModal] = useState(false);
  const [clockingOut, setClockingOut] = useState(false);
  const [banner, setBanner] = useState(null);
  const [lastSeenAssignment, setLastSeenAssignment] = useState(null);
  const bannerTimer = useRef(null);

  const hasCartItems = cartState.items.length > 0;

  // Load the current shift status once on layout mount
  useEffect(() => {
    if (!shiftState.loaded) refreshShift();
  }, [shiftState.loaded]);

  // Warn before a refresh/close would silently discard an in-progress sale or
  // leave the cashier clocked in. Browsers show their own generic wording; the
  // returned string only signals that a prompt is wanted.
  useEffect(() => {
    if (!shiftState.isActive && !hasCartItems) return undefined;
    const onBeforeUnload = (e) => {
      const message = 'You have an active shift and/or items in your cart. Are you sure you want to leave?';
      e.preventDefault();
      e.returnValue = message;
      return message;
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [shiftState.isActive, hasCartItems]);

  // Surface a newly assigned order as a banner. The socket listener itself lives
  // in SocketContext — this only observes the queue it fills, so there is no
  // duplicate listener. Deliberately does NOT clear the queue: MyOrders drains
  // it to prepend the order card, and two consumers clearing would race.
  //
  // The banner is copied into local state rather than derived from the queue,
  // precisely because MyOrders empties that queue — a derived banner would flash
  // and vanish. This is React's documented "adjust state during render" pattern
  // (https://react.dev/learn/you-might-not-need-an-effect), which avoids the
  // extra render pass an effect would add.
  const newest = assignedOrders?.[0];
  if (newest?.orderId && newest.orderId !== lastSeenAssignment) {
    setLastSeenAssignment(newest.orderId);
    setBanner({
      orderId: newest.orderIdDisplay || newest.orderId,
      customerName: newest.customerName || 'Customer',
      orderType: newest.orderType || 'online',
    });
  }

  // Auto-dismiss the banner, restarting the countdown whenever it is replaced.
  useEffect(() => {
    if (!banner) return undefined;
    bannerTimer.current = setTimeout(() => setBanner(null), BANNER_TIMEOUT_MS);
    return () => clearTimeout(bannerTimer.current);
  }, [banner]);

  const doLogout = async () => {
    clearCart();
    await logout();
    navigate('/login');
  };

  const handleLogout = () => {
    // A cashier must close their shift before leaving, otherwise the shift runs
    // open indefinitely and their hours are wrong.
    if (shiftState.isActive) {
      setShowShiftModal(true);
      return;
    }
    doLogout();
  };

  const handleClockOutAndLogout = async () => {
    setClockingOut(true);
    try {
      await api.post('/cashier/clock-out');
      setShift({ isActive: false, clockIn: null, loaded: true });
      setShowShiftModal(false);
      await doLogout();
    } catch (error) {
      showToast({ title: error.response?.data?.message || error.message || 'Failed to clock out', variant: 'warning' });
      setClockingOut(false);
    }
  };

  const tabClass = ({ isActive }) => `csh-tab${isActive ? ' active' : ''}`;

  return (
    <div className="csh-shell">
      <header className="csh-topbar">
        <div className="csh-topbar-left">
          <span className="csh-user">👤 {user?.name || 'Cashier'}</span>
          <span className="csh-shift-pill">
            <span className={`csh-dot ${shiftState.isActive ? 'on' : 'off'}`}></span>
            {shiftState.isActive ? 'On Shift' : 'Off Shift'}
          </span>
          <span className="csh-role-badge">Cashier</span>
        </div>
        <button className="csh-logout" onClick={handleLogout}>
          Logout
        </button>
      </header>

      <nav className="csh-tabs">
        <NavLink to="/cashier/pos" className={tabClass} end>
          🛒 POS Sales
        </NavLink>
        <NavLink to="/cashier/orders" className={tabClass}>
          📦 My Orders
          <UnreadBadge count={assignedWaitingCount} />
        </NavLink>
        <NavLink to="/cashier/notifications" className={tabClass}>
          🔔 Notifications
          <UnreadBadge />
        </NavLink>
        <NavLink to="/cashier/chat" className={tabClass}>
          💬 Chat
          <UnreadBadge count={managerChat.unread} />
        </NavLink>
      </nav>

      {banner && (
        <div className="csh-banner" role="status">
          <span className="csh-banner-text">
            🔔 <strong>New order assigned!</strong> Order #{banner.orderId} — {banner.customerName} —{' '}
            {typeLabel(banner.orderType)}
          </span>
          <span className="csh-banner-actions">
            <button
              className="csh-banner-btn primary"
              onClick={() => {
                setBanner(null);
                navigate('/cashier/orders');
              }}
            >
              View Order
            </button>
            <button className="csh-banner-btn ghost" onClick={() => setBanner(null)}>
              Dismiss
            </button>
          </span>
        </div>
      )}

      <main className="csh-content">
        <Outlet />
      </main>

      {showShiftModal && (
        <div
          className="csh-modal-overlay"
          onClick={() => !clockingOut && setShowShiftModal(false)}
        >
          <div className="csh-modal" onClick={(e) => e.stopPropagation()}>
            <div className="csh-modal-icon">🕐</div>
            <h3>Active Shift Detected</h3>
            <p>You are currently on shift. Please clock out before logging out.</p>
            <div className="csh-modal-actions">
              <button
                className="csh-btn csh-btn-primary"
                disabled={clockingOut}
                onClick={handleClockOutAndLogout}
              >
                {clockingOut ? 'Clocking out…' : 'Clock Out'}
              </button>
              <button
                className="csh-btn csh-btn-outline"
                disabled={clockingOut}
                onClick={() => setShowShiftModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

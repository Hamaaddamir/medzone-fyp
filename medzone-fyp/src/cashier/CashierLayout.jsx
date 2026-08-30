import { useEffect, useSyncExternalStore } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getShiftState, subscribe, refreshShift } from './shiftStore';
import './CashierLayout.css';

export default function CashierLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const shiftState = useSyncExternalStore(subscribe, getShiftState);

  // Load the current shift status once on layout mount
  useEffect(() => {
    if (!shiftState.loaded) refreshShift();
  }, [shiftState.loaded]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navStyle = ({ isActive }) => ({
    padding: '12px 20px',
    fontSize: '15px',
    fontWeight: 700,
    textDecoration: 'none',
    color: isActive ? '#059669' : '#6b7280',
    borderBottom: isActive ? '3px solid #059669' : '3px solid transparent',
  });

  return (
    <div className="cashier-layout">
      {/* Top bar */}
      <header className="cashier-topbar">
        <div className="cashier-topbar-left">
          <span style={{ color: '#374151' }}>👤 {user?.name || 'Cashier'}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginLeft: '12px', fontSize: '13px', fontWeight: 700, color: shiftState.isActive ? '#059669' : '#9ca3af' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', display: 'inline-block', background: shiftState.isActive ? '#22c55e' : '#9ca3af' }}></span>
            {shiftState.isActive ? 'On Shift' : 'Off Shift'}
          </span>
          <span className="cashier-badge">Cashier</span>
        </div>
        <div className="cashier-topbar-right">
          <button className="cashier-logout" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>

      {/* Tabs */}
      <nav className="cashier-tabs">
        <NavLink to="/cashier/pos" style={navStyle} end>
          🛒 POS Sales
        </NavLink>
        <NavLink to="/cashier/orders" style={navStyle}>
          📦 My Orders
        </NavLink>
      </nav>

      {/* Content */}
      <main className="cashier-content">
        <Outlet />
      </main>
    </div>
  );
}

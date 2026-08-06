import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext.jsx";

export default function UserDropdown({ user, onClose, dropdownRef }) {
  const { logout } = useAuth();
  const navigate = useNavigate();

  const handleNav = (path) => {
    if (onClose) onClose();
    navigate(path);
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      // ignore
    }
    // Force a full redirect to ensure a clean state
    window.location.replace('/login');
  };

  return (
    <div
      id="user-dropdown"
      ref={dropdownRef}
      className="dropdown-menu show"
      style={{ right: 0, left: 'auto', minWidth: '220px' }}
      role="menu"
    >
      <div className="dropdown-header">
        <p className="dropdown-name">{user?.name}</p>
        <p className="dropdown-email">{user?.email}</p>
      </div>

      <div className="dropdown-divider"></div>

      <button className="dropdown-item" onClick={() => handleNav('/medzone/profile')}>
        <i className="bi bi-person me-2"></i>Profile
      </button>

      <button className="dropdown-item" onClick={() => handleNav('/medzone/orders')}>
        <i className="bi bi-receipt me-2"></i>Orders
      </button>

      <button className="dropdown-item d-none d-sm-block" onClick={() => handleNav('/medzone/subscription')}>
        <i className="bi bi-card-list me-2"></i>Subscription
      </button>

      <button className="dropdown-item" onClick={handleLogout}>
        <i className="bi bi-box-arrow-right me-2"></i>Logout
      </button>
    </div>
  );
}

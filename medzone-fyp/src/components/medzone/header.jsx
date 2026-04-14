import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import MedicineSearch from "./medicinesearch";
import "./header.css";

function Header() {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const [showDropdown, setShowDropdown] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <header className="header">
      <div className="container-fluid px-3 px-md-4">
        <div className="d-flex justify-content-between align-items-center w-100">
          {/* Left spacer */}
          <div className="header-left d-none d-md-block" style={{ flex: 1 }}></div>

          {/* Center: Logo */}
          <div className="header-center flex-grow-1 flex-md-grow-0 text-center">
            <div className="logo">MeDZone</div>
          </div>

          {/* Right: Auth */}
          <div className="header-auth ms-auto position-relative" style={{ flex: 1 }}>
            {isAuthenticated && user ? (
              <div className="user-menu d-flex justify-content-end">
                <button
                  className="user-button"
                  onClick={() => setShowDropdown(!showDropdown)}
                >
                  <div className="user-avatar">
                    {user.name.charAt(0).toUpperCase()}
                  </div>
                  <span className="user-name d-none d-sm-inline">{user.name}</span>
                  <i className="bi bi-chevron-down text-white ms-1 d-none d-sm-inline" style={{ fontSize: '0.75rem' }}></i>
                </button>
                {showDropdown && (
                  <div className="dropdown-menu show" style={{ right: 0, left: 'auto', minWidth: '220px' }}>
                    <div className="dropdown-header">
                      <p className="dropdown-name">{user.name}</p>
                      <p className="dropdown-email">{user.email}</p>
                    </div>
                    <div className="dropdown-divider"></div>
                    <button className="dropdown-item" onClick={handleLogout}>
                      <i className="bi bi-box-arrow-right me-2"></i>Logout
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="auth-buttons d-flex justify-content-end gap-2">
                <Link to="/login" className="btn-login">Login</Link>
                <Link to="/signup" className="btn-signup d-none d-sm-inline-block">Sign Up</Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

export default Header;

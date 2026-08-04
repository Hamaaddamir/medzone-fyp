import { Link, useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext.jsx"; // ✅ Fixed .jsx
import MedicineSearch from "./medicinesearch";
import "./header.css";

function Header() {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const togglerRef = useRef(null);

  const handleLogout = async () => {
    try {
      await logout();
      setShowDropdown(false);
      navigate("/login");
    } catch (err) {
      console.error("Logout failed:", err);
    }
  };

  // Close dropdown when clicking outside or pressing Escape
  useEffect(() => {
    function onDocClick(e) {
      if (
        showDropdown &&
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target) &&
        togglerRef.current &&
        !togglerRef.current.contains(e.target)
      ) {
        setShowDropdown(false);
      }
    }
    function onKey(e) {
      if (e.key === "Escape") setShowDropdown(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [showDropdown]);

  const avatarLetter = user && user.name ? user.name.charAt(0).toUpperCase() : "?";

  return (
    <header className="header">
      <div className="container-fluid px-3 px-md-4">
        <div className="d-flex justify-content-between align-items-center w-100">
          {/* Left spacer */}
          <div className="header-left d-none d-md-block" style={{ flex: 1 }}></div>

          {/* Center: Logo */}
          <div className="header-center flex-grow-1 flex-md-grow-0 text-center">
            <Link to="/medzone" className="logo" aria-label="MeDZone Home">MeDZone</Link>
          </div>

          {/* Right: Auth */}
          <div className="header-auth ms-auto position-relative" style={{ flex: 1 }}>
            {isAuthenticated && user ? (
              <div className="user-menu d-flex justify-content-end align-items-center" aria-haspopup="true">
                <button
                  className="user-button"
                  onClick={() => setShowDropdown(prev => !prev)}
                  aria-expanded={showDropdown}
                  aria-controls="user-dropdown"
                  ref={togglerRef}
                >
                  <div className="user-avatar" aria-hidden="true">{avatarLetter}</div>
                  <span className="user-name d-none d-sm-inline">{user.name}</span>
                  <i className="bi bi-chevron-down text-white ms-1 d-none d-sm-inline" style={{ fontSize: '0.75rem' }}></i>
                </button>

                {showDropdown && (
                  <div
                    id="user-dropdown"
                    ref={dropdownRef}
                    className="dropdown-menu show"
                    style={{ right: 0, left: 'auto', minWidth: '220px' }}
                    role="menu"
                  >
                    <div className="dropdown-header">
                      <p className="dropdown-name">{user.name}</p>
                      <p className="dropdown-email">{user.email}</p>
                    </div>

                    <div className="dropdown-divider"></div>

                    <Link to="/medzone/profile" className="dropdown-item" onClick={() => setShowDropdown(false)}>
                      <i className="bi bi-person me-2"></i>Profile
                    </Link>

                    <Link to="/medzone/orders" className="dropdown-item" onClick={() => setShowDropdown(false)}>
                      <i className="bi bi-receipt me-2"></i>Orders
                    </Link>

                    <Link to="/medzone/subscription" className="dropdown-item d-none d-sm-block" onClick={() => setShowDropdown(false)}>
                      <i className="bi bi-card-list me-2"></i>Subscription
                    </Link>

                    <button className="dropdown-item" onClick={handleLogout}>
                      <i className="bi bi-box-arrow-right me-2"></i>Logout
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="auth-buttons d-flex justify-content-end gap-2">
                <Link to="/login" className="btn-login">Login</Link>
                <Link to="/signup" className="btn-signup d-none d-sm-inline">Sign Up</Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

export default Header;
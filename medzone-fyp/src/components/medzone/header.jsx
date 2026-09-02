import { Link } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext.jsx"; // ✅ Fixed .jsx
import { useCart } from "../../context/CartContext.jsx";
import MedicineSearch from "./medicinesearch";
import UserDropdown from "./UserDropdown";
import CartDropdown from "./CartDropdown";
import MedZoneLogo from "./MedZoneLogo";
import "./header.css";

function Header() {
  const { user, isAuthenticated } = useAuth();
  const { activePharmacyId, getCartItemCount } = useCart();
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const togglerRef = useRef(null);
  const [showCartDropdown, setShowCartDropdown] = useState(false);
  const cartDropdownRef = useRef(null);
  const cartTogglerRef = useRef(null);

  // Independent outside-click/Escape close for the cart dropdown — separate
  // ref pair and effect from the profile dropdown above, so this never risks
  // touching that existing (working) logic.
  useEffect(() => {
    function onDocClick(e) {
      if (
        showCartDropdown &&
        cartDropdownRef.current &&
        !cartDropdownRef.current.contains(e.target) &&
        cartTogglerRef.current &&
        !cartTogglerRef.current.contains(e.target)
      ) {
        setShowCartDropdown(false);
      }
    }
    function onKey(e) {
      if (e.key === "Escape") setShowCartDropdown(false);
    }
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [showCartDropdown]);

  // Close dropdown when clicking outside or pressing Escape.
  // Use "click" (not "mousedown") so the dropdown item's onClick
  // always fires before the outside-close handler can unmount it.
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
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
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
            <Link to="/medzone" className="logo" aria-label="MedZone Home">
              <MedZoneLogo tone="light" size="md" showTagline />
            </Link>
          </div>

          {/* Cart */}
          <div className="position-relative me-2">
            <button
              ref={cartTogglerRef}
              onClick={() => setShowCartDropdown((prev) => !prev)}
              aria-expanded={showCartDropdown}
              aria-label="Cart"
              style={{
                background: "transparent",
                border: "none",
                cursor: "pointer",
                position: "relative",
                fontSize: "1.3rem",
                color: "#fff",
                padding: "4px 8px",
              }}
            >
              🛒
              {activePharmacyId && getCartItemCount(activePharmacyId) > 0 && (
                <span
                  style={{
                    position: "absolute",
                    top: "-2px",
                    right: "0px",
                    background: "#dc2626",
                    color: "#fff",
                    borderRadius: "999px",
                    fontSize: "0.7rem",
                    fontWeight: 700,
                    padding: "1px 6px",
                    lineHeight: "1.3",
                  }}
                >
                  {getCartItemCount(activePharmacyId)}
                </span>
              )}
            </button>

            {showCartDropdown && (
              <div
                ref={cartDropdownRef}
                className="cart-dropdown-wrapper"
                onClick={() => setShowCartDropdown(false)}
              >
                <CartDropdown onClose={() => setShowCartDropdown(false)} />
              </div>
            )}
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
                  <UserDropdown user={user} onClose={() => setShowDropdown(false)} dropdownRef={dropdownRef} />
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

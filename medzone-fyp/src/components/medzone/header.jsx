import { Link, useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext.jsx"; // ✅ Fixed .jsx
import { useCart } from "../../context/CartContext.jsx";
import MedicineSearch from "./medicinesearch";
import UserDropdown from "./UserDropdown";
import "./header.css";

function Header() {
  const { user, isAuthenticated } = useAuth();
  const { activePharmacyId, activeCart, getCartItemCount, getCartTotal, removeFromCart } = useCart();
  const navigate = useNavigate();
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
            <Link to="/medzone" className="logo" aria-label="MeDZone Home">MeDZone</Link>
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
                style={{
                  position: "absolute",
                  top: "calc(100% + 8px)",
                  right: 0,
                  background: "#fff",
                  color: "#111827",
                  borderRadius: "12px",
                  boxShadow: "0 12px 32px rgba(0,0,0,0.2)",
                  width: "320px",
                  maxWidth: "90vw",
                  maxHeight: "70vh",
                  overflowY: "auto",
                  padding: "16px",
                  zIndex: 1000,
                }}
              >
                <h4 style={{ margin: "0 0 12px", fontSize: "1rem", fontWeight: 800 }}>
                  {activeCart ? activeCart.pharmacyName : "Your Cart"}
                </h4>
                {!activeCart || activeCart.items.length === 0 ? (
                  <p style={{ color: "#9ca3af", fontSize: "0.9rem", margin: 0 }}>Your cart is empty.</p>
                ) : (
                  <>
                    {activeCart.items.map((item) => (
                      <div
                        key={item.medicineId}
                        style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid #f3f4f6", fontSize: "0.85rem" }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>{item.name}</div>
                          <div style={{ color: "#6b7280" }}>
                            {item.quantity} × Rs. {item.price} = Rs. {item.quantity * item.price}
                          </div>
                        </div>
                        <button
                          onClick={() => removeFromCart(activePharmacyId, item.medicineId)}
                          style={{ background: "none", border: "none", color: "#dc2626", cursor: "pointer", fontWeight: 700 }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, margin: "12px 0" }}>
                      <span>Total</span>
                      <span>Rs. {getCartTotal(activePharmacyId)}</span>
                    </div>
                    <button
                      onClick={() => {
                        setShowCartDropdown(false);
                        navigate(`/checkout/${activePharmacyId}`);
                      }}
                      style={{
                        width: "100%",
                        background: "linear-gradient(135deg,#059669,#10b981)",
                        color: "#fff",
                        border: "none",
                        borderRadius: "8px",
                        padding: "10px",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Checkout
                    </button>
                  </>
                )}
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

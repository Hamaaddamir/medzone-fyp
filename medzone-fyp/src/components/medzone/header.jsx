import { Link, NavLink, useLocation } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext.jsx";
import { useCart } from "../../context/CartContext.jsx";
import { useSocket } from "../../context/SocketContext";
import MedicineSearch from "./medicinesearch";
import UserDropdown from "./UserDropdown";
import CartDropdown from "./CartDropdown";
import MedZoneLogo from "./MedZoneLogo";
import "./header.css";

function Header() {
  const { user, isAuthenticated } = useAuth();
  const { activePharmacyId, getCartItemCount } = useCart();
  const socketCtx = useSocket();
  const unreadNotifCount = socketCtx?.unreadNotifCount || 0;

  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const togglerRef = useRef(null);

  const [showCartDropdown, setShowCartDropdown] = useState(false);
  const cartDropdownRef = useRef(null);
  const cartTogglerRef = useRef(null);

  // Mobile menu drawer state
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Close mobile drawer on Escape or resize
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    }
    function onResize() {
      if (window.innerWidth >= 768) setMobileDrawerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // On mobile the cart dropdown becomes full-screen. Mark the body so CSS can
  // hide the floating ChatWidget and View Map FAB which would otherwise overlap
  // the cart panel and be unreachable/confusing.
  const location = useLocation();
  useEffect(() => {
    const isMobile = window.innerWidth < 768;
    if (showCartDropdown && isMobile) {
      document.body.classList.add("cart-open-mobile");
    } else {
      document.body.classList.remove("cart-open-mobile");
    }
    return () => document.body.classList.remove("cart-open-mobile");
  }, [showCartDropdown]);

  // Close cart dropdown on route change (navigating away from cart)
  useEffect(() => {
    setShowCartDropdown(false);
  }, [location.pathname]);

  // Prevent background scroll when mobile drawer is open
  useEffect(() => {
    if (mobileDrawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileDrawerOpen]);

  // Outside click for cart dropdown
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

  // Outside click for user profile dropdown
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
          {/* Left: Mobile 3-dot menu button on phone / spacer on desktop */}
          <div className="header-left d-flex align-items-center" style={{ flex: 1 }}>
            <button
              className="header-mobile-menu-btn d-md-none"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Toggle navigation menu"
              title="Menu"
            >
              <i className="bi bi-three-dots-vertical"></i>
            </button>
          </div>

          {/* Center: Logo */}
          <div className="header-center flex-grow-1 flex-md-grow-0 text-center">
            <Link to="/medzone" className="logo" aria-label="MedZone Home">
              <MedZoneLogo tone="light" size="md" showTagline />
            </Link>
          </div>

          {/* Right: Cart Icon next to Login/User button */}
          <div className="header-right-actions d-flex align-items-center justify-content-end gap-2 ms-auto" style={{ flex: 1 }}>
            {/* Cart Icon Button */}
            <div className="position-relative">
              <button
                ref={cartTogglerRef}
                onClick={() => setShowCartDropdown((prev) => !prev)}
                aria-expanded={showCartDropdown}
                aria-label="Cart"
                className="header-cart-btn"
              >
                <i className="bi bi-cart3"></i>
                {activePharmacyId && getCartItemCount(activePharmacyId) > 0 && (
                  <span className="header-cart-badge">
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

            {/* Auth / User button */}
            <div className="header-auth position-relative">
              {isAuthenticated && user ? (
                <div className="user-menu d-flex justify-content-end align-items-center" aria-haspopup="true">
                  <button
                    className="user-button"
                    onClick={() => setShowDropdown((prev) => !prev)}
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
      </div>

      {/* Mobile Drawer (Left Slide-out menu for phone mode) */}
      {mobileDrawerOpen && (
        <div className="mobile-drawer-overlay" onClick={() => setMobileDrawerOpen(false)}>
          <div
            className="mobile-drawer-content"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Mobile Navigation"
          >
            <div className="mobile-drawer-header">
              <div className="mobile-drawer-brand">
                <MedZoneLogo tone="light" size="sm" />
              </div>
              <button
                className="mobile-drawer-close"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close menu"
              >
                <i className="bi bi-x-lg"></i>
              </button>
            </div>

            <div className="mobile-drawer-search">
              <MedicineSearch onSearch={() => setMobileDrawerOpen(false)} />
            </div>

            <nav className="mobile-drawer-nav">
              <NavLink
                to="/medzone"
                end
                className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                onClick={() => setMobileDrawerOpen(false)}
              >
                <i className="bi bi-house-door me-2"></i>Home
              </NavLink>

              <NavLink
                to="/medzone/pharmacies"
                className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                onClick={() => setMobileDrawerOpen(false)}
              >
                <i className="bi bi-hospital me-2"></i>Pharmacies
              </NavLink>

              <NavLink
                to="/medzone/medicines"
                className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                onClick={() => setMobileDrawerOpen(false)}
              >
                <i className="bi bi-capsule me-2"></i>Medicines
              </NavLink>

              <NavLink
                to="/medzone/emergency"
                className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                onClick={() => setMobileDrawerOpen(false)}
              >
                <i className="bi bi-heart-pulse me-2"></i>Emergency
              </NavLink>

              <NavLink
                to="/medzone/about"
                className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                onClick={() => setMobileDrawerOpen(false)}
              >
                <i className="bi bi-info-circle me-2"></i>About
              </NavLink>

              {isAuthenticated && (
                <>
                  <div className="mobile-drawer-divider"></div>
                  <NavLink
                    to="/medzone/chats"
                    className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                    onClick={() => setMobileDrawerOpen(false)}
                  >
                    <i className="bi bi-chat-dots me-2"></i>Chats
                  </NavLink>

                  <NavLink
                    to="/medzone/live-tracking"
                    className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                    onClick={() => setMobileDrawerOpen(false)}
                  >
                    <i className="bi bi-broadcast me-2"></i>Live Tracking
                  </NavLink>

                  <NavLink
                    to="/medzone/track-order"
                    className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                    onClick={() => setMobileDrawerOpen(false)}
                  >
                    <i className="bi bi-geo-alt me-2"></i>Track Order
                  </NavLink>

                  <NavLink
                    to="/medzone/notifications"
                    className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                    onClick={() => setMobileDrawerOpen(false)}
                  >
                    <i className="bi bi-bell me-2"></i>Notifications
                    {unreadNotifCount > 0 && (
                      <span className="nav-badge ms-auto">{unreadNotifCount}</span>
                    )}
                  </NavLink>
                </>
              )}
            </nav>

            {!isAuthenticated && (
              <div className="mobile-drawer-footer">
                <Link
                  to="/login"
                  className="mobile-drawer-btn login"
                  onClick={() => setMobileDrawerOpen(false)}
                >
                  Login
                </Link>
                <Link
                  to="/signup"
                  className="mobile-drawer-btn signup"
                  onClick={() => setMobileDrawerOpen(false)}
                >
                  Sign Up
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

export default Header;

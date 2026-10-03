import { useNavigate, NavLink } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useSocket } from "../../context/SocketContext";
import MedZoneLogo from "./MedZoneLogo";
import "./header.css";

const PHARMACIST_LINKS = [
  { to: "/pharmacist/dashboard", icon: "bi bi-speedometer2", label: "Dashboard" },
  { to: "/pharmacist/medicines", icon: "bi bi-capsule", label: "Medicines" },
  { to: "/pharmacist/orders", icon: "bi bi-bag-check", label: "Orders" },
  { to: "/pharmacist/purchases", icon: "bi bi-truck", label: "Purchases" },
  { to: "/pharmacist/profit", icon: "bi bi-graph-up-arrow", label: "Profit" },
  { to: "/pharmacist/stock-adjustments", icon: "bi bi-sliders", label: "Adjustments" },
  { to: "/pharmacist/controlled-drugs", icon: "bi bi-shield-lock", label: "Controlled" },
  { to: "/pharmacist/customers", icon: "bi bi-journal-text", label: "Udhaar" },
  { to: "/pharmacist/employees", icon: "bi bi-people", label: "Team" },
  { to: "/pharmacist/billing", icon: "bi bi-credit-card", label: "Billing" },
  { to: "/pharmacist/expiry-alerts", icon: "bi bi-exclamation-triangle", label: "Expiry Alerts" },
  { to: "/pharmacist/chat", icon: "bi bi-chat-dots", label: "Chat" },
  { to: "/pharmacist/notifications", icon: "bi bi-bell", label: "Notifications" },
  { to: "/pharmacist/profile", icon: "bi bi-person-gear", label: "Profile" },
];

function PharmacistHeader({ locked = false }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const socketCtx = useSocket();
  const unreadNotifCount = socketCtx?.unreadNotifCount || 0;

  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const togglerRef = useRef(null);

  // Mobile drawer
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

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
      if (e.key === "Escape") {
        setShowDropdown(false);
        setMobileDrawerOpen(false);
      }
    }
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [showDropdown]);

  // Prevent background scroll when mobile drawer is open
  useEffect(() => {
    document.body.style.overflow = mobileDrawerOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileDrawerOpen]);

  // Close drawer on resize to desktop
  useEffect(() => {
    function onResize() {
      if (window.innerWidth >= 768) setMobileDrawerOpen(false);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const isAllowed = (to) => !locked || to.includes("/billing") || to.includes("/subscription");

  return (
    <header className="pharmacist-header">
      {/* Left: Mobile 3-dot menu */}
      <div className="header-left d-flex align-items-center">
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
      <div className="header-center">
        <div className="logo-pharmacist">
          <MedZoneLogo tone="light" size="md" />
        </div>
      </div>

      {/* Right: Notifications badge + Profile/Logout Icon */}
      <div className="header-right d-flex align-items-center gap-2">
        {/* Notification badge (mobile) */}
        {unreadNotifCount > 0 && (
          <button
            className="header-cart-btn d-md-none"
            onClick={() => navigate('/pharmacist/notifications')}
            aria-label="Notifications"
            style={{ position: 'relative' }}
          >
            <i className="bi bi-bell"></i>
            <span className="header-cart-badge">{unreadNotifCount}</span>
          </button>
        )}

        <div className="user-menu">
          <button
            ref={togglerRef}
            className="profile-icon-button"
            onClick={() => setShowDropdown(!showDropdown)}
            title="Profile & Logout"
          >
            <div className="profile-icon">
              {user?.name?.charAt(0).toUpperCase() || 'P'}
            </div>
          </button>
          {showDropdown && (
            <div ref={dropdownRef} className="dropdown-menu show">
              <div className="dropdown-header">
                <p className="dropdown-name">{user?.name}</p>
                <p className="dropdown-email">{user?.email}</p>
                <p className="dropdown-role">Pharmacist</p>
              </div>
              <div className="dropdown-divider"></div>
              <button
                className="dropdown-item"
                onClick={() => { setShowDropdown(false); navigate('/pharmacist/profile'); }}
              >
                <i className="bi bi-person-gear me-2"></i>Profile
              </button>
              <button className="dropdown-item" onClick={handleLogout}>
                <i className="bi bi-box-arrow-right me-2"></i>Logout
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="mobile-drawer-overlay" onClick={() => setMobileDrawerOpen(false)}>
          <div
            className="mobile-drawer-content"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Pharmacist Navigation"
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

            <nav className="mobile-drawer-nav">
              {PHARMACIST_LINKS.map((link) => {
                const disabled = !isAllowed(link.to);
                return (
                  <NavLink
                    key={link.to}
                    to={link.to}
                    className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                    onClick={(e) => {
                      if (disabled) { e.preventDefault(); return; }
                      setMobileDrawerOpen(false);
                    }}
                    style={disabled ? { opacity: 0.4, pointerEvents: "none" } : undefined}
                  >
                    <i className={`${link.icon} me-2`}></i>
                    {link.label}
                    {link.label === "Notifications" && unreadNotifCount > 0 && (
                      <span className="nav-badge ms-auto">{unreadNotifCount}</span>
                    )}
                  </NavLink>
                );
              })}
              {locked && (
                <NavLink
                  to="/pharmacist/subscription"
                  className={({ isActive }) => isActive ? "mobile-nav-item active" : "mobile-nav-item"}
                  onClick={() => setMobileDrawerOpen(false)}
                  style={{ fontWeight: 700 }}
                >
                  <i className="bi bi-star-fill me-2"></i>Subscription
                </NavLink>
              )}
            </nav>

            <div className="mobile-drawer-footer">
              <button
                className="mobile-drawer-btn login"
                onClick={() => { setMobileDrawerOpen(false); handleLogout(); }}
              >
                <i className="bi bi-box-arrow-right me-2"></i>Logout
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

export default PharmacistHeader;

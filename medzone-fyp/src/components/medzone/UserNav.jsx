import { NavLink } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../../context/AuthContext.jsx"; // ✅ Fixed .jsx
import { useSocket } from "../../context/SocketContext";
import MedicineSearch from "./medicinesearch";
import "./UserNav.css";

function UserNav() {
    const [menuOpen, setMenuOpen] = useState(false);
    const { isAuthenticated } = useAuth();
    const socketCtx = useSocket();
    const unreadNotifCount = socketCtx?.unreadNotifCount || 0;

    return (
        <div className="user-nav-wrapper">
            <style>{`
                .search-bar-wrapper {
                    position: relative;
                    display: flex;
                    align-items: center;
                    background: #fff;
                    border: 1px solid #e5e7eb;
                    border-radius: 999px;
                    padding: 0;
                    gap: 0;
                    width: 280px;
                    overflow: hidden;
                    transition: all 0.25s ease;
                }
                .search-bar-wrapper:focus-within {
                    border-color: #10b981;
                    box-shadow: 0 0 0 3px rgba(16,185,129,0.1);
                    background: #fff;
                }
                .search-input {
                    width: 100%;
                    height: 40px;
                    padding: 0 40px 0 14px;
                    font-size: 14px;
                    background: transparent;
                    border: none;
                    outline: none;
                    color: #111827;
                    font-family: inherit;
                }
                .search-input::placeholder {
                    color: #9ca3af;
                    font-size: 14px;
                    font-weight: 400;
                }
                .search-btn {
                    position: absolute;
                    right: 12px;
                    top: 50%;
                    transform: translateY(-50%);
                    background: transparent;
                    border: none;
                    padding: 0;
                    font-size: 1rem;
                    color: #6b7280;
                    cursor: pointer;
                    border-radius: 0;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    flex-shrink: 0;
                }
                .search-btn:hover {
                    background: transparent;
                    transform: translateY(-50%) scale(1.05);
                    color: #6b7280;
                }
                @media (max-width: 991px) {
                    .search-bar-wrapper {
                        width: 100%;
                    }
                }
            `}</style>
            <div className="container-fluid px-3 px-md-4">
                <div className="d-flex align-items-center py-2">
                    {/* Left: Search bar — visible on all pages */}
                    <div className="d-none d-lg-flex align-items-center flex-grow-1" style={{ flexBasis: 0, minWidth: 280 }}>
                        <MedicineSearch />
                    </div>

                    {/* Nav Links (Centered) */}
                    <nav className={`user-nav-links ${menuOpen ? 'open' : ''} justify-content-center`} aria-label="Primary">
                        <NavLink
                            to="/medzone"
                            end
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-house-door me-1" aria-hidden="true"></i>Home
                        </NavLink>

                        <NavLink
                            to="/medzone/pharmacies"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-hospital me-1" aria-hidden="true"></i>Pharmacies
                        </NavLink>

                        <NavLink
                            to="/medzone/medicines"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-capsule me-1" aria-hidden="true"></i>Medicines
                        </NavLink>

                        <NavLink
                            to="/medzone/emergency"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-heart-pulse me-1" aria-hidden="true"></i>Emergency
                        </NavLink>

                        <NavLink
                            to="/medzone/about"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-info-circle me-1" aria-hidden="true"></i>About
                        </NavLink>

                        {/* Extra pages — only visible when logged in */}
                        {isAuthenticated && (
                            <>
                                <NavLink
                                    to="/medzone/chats"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                    onClick={() => setMenuOpen(false)}
                                >
                                    <i className="bi bi-chat-dots me-1" aria-hidden="true"></i>Chats
                                </NavLink>

                                {/* The brief asks for this "between Notifications and Orders" — this
                                    nav has no Orders tab (order history is Track Order below, and
                                    Notifications is last), so Live goes ahead of history instead. */}
                                <NavLink
                                    to="/medzone/live-tracking"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                    onClick={() => setMenuOpen(false)}
                                >
                                    <i className="bi bi-broadcast me-1" aria-hidden="true"></i>Live
                                </NavLink>

                                <NavLink
                                    to="/medzone/track-order"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                    onClick={() => setMenuOpen(false)}
                                >
                                    <i className="bi bi-geo-alt me-1" aria-hidden="true"></i>Track Order
                                </NavLink>

                                <NavLink
                                    to="/medzone/notifications"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                    onClick={() => setMenuOpen(false)}
                                >
                                    <i className="bi bi-bell me-1" aria-hidden="true"></i>Notifications
                                    {unreadNotifCount > 0 && (
                                        <span className="nav-badge" aria-live="polite">{unreadNotifCount}</span>
                                    )}
                                </NavLink>
                            </>
                        )}
                    </nav>

                    {/* Right side: hamburger */}
                    <div className="d-flex align-items-center justify-content-end gap-2 flex-grow-1" style={{ flexBasis: 0 }}>
                        <button
                            className="navbar-toggler-btn d-flex d-md-none ms-auto"
                            onClick={() => setMenuOpen(!menuOpen)}
                            aria-label="Toggle navigation"
                            aria-expanded={menuOpen}
                        >
                            <i className={`bi ${menuOpen ? 'bi-x-lg' : 'bi-list'}`} aria-hidden="true"></i>
                        </button>
                    </div>
                </div>

                {/* Mobile Search Bar — visible on all pages */}
                <div className="d-block d-lg-none pb-2">
                    <MedicineSearch />
                </div>
            </div>
        </div>
    );
}

export default UserNav;

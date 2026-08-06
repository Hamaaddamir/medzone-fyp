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
            <div className="container-fluid px-3 px-md-4">
                <div className="d-flex align-items-center py-2">
                    {/* Left Spacer for centering */}
                    <div className="d-none d-md-block flex-grow-1" style={{ flexBasis: 0 }}></div>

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

                    {/* Right side: search + hamburger */}
                    <div className="d-flex align-items-center justify-content-end gap-2 flex-grow-1" style={{ flexBasis: 0 }}>
                        <div className="nav-search d-none d-lg-flex">
                            <MedicineSearch />
                        </div>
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

                {/* Mobile Search Bar */}
                <div className="d-block d-lg-none pb-2">
                    <MedicineSearch />
                </div>
            </div>
        </div>
    );
}

export default UserNav;

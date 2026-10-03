import { NavLink } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../../context/AuthContext.jsx"; // ✅ Fixed .jsx
import { useSocket } from "../../context/SocketContext";
import MedicineSearch from "./medicinesearch";
import "./UserNav.css";

function UserNav() {
    const { isAuthenticated } = useAuth();
    const socketCtx = useSocket();
    const unreadNotifCount = socketCtx?.unreadNotifCount || 0;

    return (
        <div className="user-nav-wrapper d-none d-md-block">
            <div className="container-fluid px-3 px-md-4">
                <div className="d-flex align-items-center justify-content-between py-2 position-relative">
                    {/* Left spacer to balance right search icon and keep links dead center */}
                    <div className="nav-spacer d-none d-lg-block" style={{ width: "42px", flexShrink: 0 }}></div>

                    {/* Nav Links (Centered) */}
                    <nav className="user-nav-links justify-content-center mx-auto" aria-label="Primary">
                        <NavLink
                            to="/medzone"
                            end
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                        >
                            <i className="bi bi-house-door me-1" aria-hidden="true"></i>Home
                        </NavLink>

                        <NavLink
                            to="/medzone/pharmacies"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                        >
                            <i className="bi bi-hospital me-1" aria-hidden="true"></i>Pharmacies
                        </NavLink>

                        <NavLink
                            to="/medzone/medicines"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                        >
                            <i className="bi bi-capsule me-1" aria-hidden="true"></i>Medicines
                        </NavLink>

                        <NavLink
                            to="/medzone/emergency"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                        >
                            <i className="bi bi-heart-pulse me-1" aria-hidden="true"></i>Emergency
                        </NavLink>

                        <NavLink
                            to="/medzone/about"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                        >
                            <i className="bi bi-info-circle me-1" aria-hidden="true"></i>About
                        </NavLink>

                        {/* Extra pages — only visible when logged in */}
                        {isAuthenticated && (
                            <>
                                <NavLink
                                    to="/medzone/chats"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                >
                                    <i className="bi bi-chat-dots me-1" aria-hidden="true"></i>Chats
                                </NavLink>

                                <NavLink
                                    to="/medzone/live-tracking"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                >
                                    <i className="bi bi-broadcast me-1" aria-hidden="true"></i>Live
                                </NavLink>

                                <NavLink
                                    to="/medzone/track-order"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                >
                                    <i className="bi bi-geo-alt me-1" aria-hidden="true"></i>Track Order
                                </NavLink>

                                <NavLink
                                    to="/medzone/notifications"
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                >
                                    <i className="bi bi-bell me-1" aria-hidden="true"></i>Notifications
                                    {unreadNotifCount > 0 && (
                                        <span className="nav-badge" aria-live="polite">{unreadNotifCount}</span>
                                    )}
                                </NavLink>
                            </>
                        )}
                    </nav>

                    {/* Right side: Collapsible Search Icon */}
                    <div className="nav-search-right ms-auto d-flex align-items-center justify-content-end" style={{ flexShrink: 0 }}>
                        <MedicineSearch collapsible={true} />
                    </div>
                </div>
            </div>
        </div>
    );
}

export default UserNav;

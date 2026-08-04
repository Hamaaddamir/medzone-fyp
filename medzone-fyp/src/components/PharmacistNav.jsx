import { NavLink } from "react-router-dom";
import { useState } from "react";
import { useSocket } from "../context/SocketContext";
import "./PharmacistNav.css";

function PharmacistNav() {
    const [menuOpen, setMenuOpen] = useState(false);
    const socketCtx = useSocket();
    const unreadNotifCount = socketCtx?.unreadNotifCount || 0;

    return (
        <div className="pharmacist-nav-wrapper">
            <div className="container-fluid px-3 px-md-4">
                <div className="d-flex align-items-center justify-content-between">
                    {/* Nav links */}
                    <nav className={`pharmacist-nav-links ${menuOpen ? 'open' : ''}`}>
                        <NavLink
                            to="/pharmacist/dashboard"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-speedometer2 me-1"></i>Dashboard
                        </NavLink>
                        <NavLink
                            to="/pharmacist/medicines"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-capsule me-1"></i>Medicines
                        </NavLink>
                        <NavLink
                            to="/pharmacist/orders"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-bag-check me-1"></i>Orders
                        </NavLink>
                        <NavLink
                            to="/pharmacist/billing"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-credit-card me-1"></i>Billing
                        </NavLink>
                        <NavLink
                            to="/pharmacist/chat"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-chat-dots me-1"></i>Chat
                        </NavLink>
                        <NavLink
                            to="/pharmacist/notifications"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-bell me-1"></i>Notifications
                            {unreadNotifCount > 0 && (
                                <span className="nav-badge">{unreadNotifCount}</span>
                            )}
                        </NavLink>
                        <NavLink
                            to="/pharmacist/profile"
                            className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                            onClick={() => setMenuOpen(false)}
                        >
                            <i className="bi bi-person-gear me-1"></i>Profile
                        </NavLink>
                    </nav>

                    {/* Mobile hamburger */}
                    <button
                        className="navbar-toggler-btn d-flex d-md-none ms-auto"
                        onClick={() => setMenuOpen(!menuOpen)}
                        aria-label="Toggle navigation"
                    >
                        <i className={`bi ${menuOpen ? 'bi-x-lg' : 'bi-list'}`}></i>
                    </button>
                </div>
            </div>
        </div>
    );
}

export default PharmacistNav;

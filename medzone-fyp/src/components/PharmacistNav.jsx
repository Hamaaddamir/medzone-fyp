import { NavLink, useNavigate } from "react-router-dom";
import { useState, useEffect, useRef, useCallback } from "react";
import { useSocket } from "../context/SocketContext";
import { useAuth } from "../context/AuthContext";
import useDirectoryChatUnread from "./useDirectoryChatUnread";
import useConversationsUnread from "./useConversationsUnread";
import notificationService from "../services/notification.service";
import creditOverrideService from "../services/creditOverride.service";
import "./PharmacistNav.css";

const fmtExpiry = (d) => {
    if (!d) return "—";
    const date = new Date(d);
    return isNaN(date.getTime())
        ? "—"
        : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

// Whole days until expiry, floored to local midnight on both sides.
const daysLeft = (d) => {
    if (!d) return null;
    const exp = new Date(d);
    if (isNaN(exp.getTime())) return null;
    exp.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((exp - today) / 86400000);
};

const daysLabel = (n) => {
    if (n === null) return "—";
    if (n < 0) return `Expired ${Math.abs(n)}d ago`;
    if (n === 0) return "Expires today";
    return `${n} day${n === 1 ? "" : "s"} left`;
};

function PharmacistNav({ locked = false }) {
    const [menuOpen, setMenuOpen] = useState(false);
    const [bellOpen, setBellOpen] = useState(false);
    const [expiryAlerts, setExpiryAlerts] = useState([]);
    // Batch E2 — credit override requests raised while this manager had no
    // device connected. Read once on mount and on a socket reconnect, never
    // polled: a missed request is already expired by definition, so there is
    // nothing a faster refresh would let them do about it.
    const [missedOverrides, setMissedOverrides] = useState(0);
    const [expiryLoading, setExpiryLoading] = useState(false);
    const bellRef = useRef(null);
    const navigate = useNavigate();
    const socketCtx = useSocket();
    const unreadNotifCount = socketCtx?.unreadNotifCount || 0;
    const { user } = useAuth();

    // One "Chat" tab covers every conversation a pharmacist can have —
    // customers, riders, cashiers and (for a branch manager) the CEO — so its
    // nav badge sums all four sources rather than any one directory alone.
    const isBranchManager = !!user?.parentId;
    const customerUnread = useConversationsUnread();
    const riderChat = useDirectoryChatUnread('/chat/rider-threads');
    const ceoChat = useDirectoryChatUnread('/chat/ceo-managers', isBranchManager);
    const teamChat = useDirectoryChatUnread('/chat/team');
    const chatUnread = customerUnread + riderChat.unread + teamChat.unread + ceoChat.unread;

    // Fetched here rather than in SocketContext: that context is shared with
    // customer sessions, which would 403 on this pharmacist-only endpoint.
    const loadExpiryAlerts = useCallback(async () => {
        setExpiryLoading(true);
        try {
            const res = await notificationService.getExpiryNotifications();
            setExpiryAlerts(res?.data || []);
        } catch {
            // Non-fatal: the badge simply stays empty.
            setExpiryAlerts([]);
        } finally {
            setExpiryLoading(false);
        }
    }, []);

    useEffect(() => {
        loadExpiryAlerts();
    }, [loadExpiryAlerts]);

    // Close the dropdown on any outside click.
    useEffect(() => {
        if (!bellOpen) return;
        const onDocClick = (e) => {
            if (bellRef.current && !bellRef.current.contains(e.target)) setBellOpen(false);
        };
        document.addEventListener("mousedown", onDocClick);
        return () => document.removeEventListener("mousedown", onDocClick);
    }, [bellOpen]);

    const expiryCount = expiryAlerts.length;

    const markRead = async (id) => {
        try {
            await notificationService.markExpiryAsRead(id);
            setExpiryAlerts((prev) => prev.filter((n) => n._id !== id));
        } catch {
            // Leave the row in place if the call failed.
        }
    };

    const markAllRead = async () => {
        try {
            await notificationService.markAllExpiryAsRead();
            setExpiryAlerts([]);
        } catch {
            // no-op
        }
    };

    const viewMedicine = (medicineId) => {
        setBellOpen(false);
        navigate(`/pharmacist/medicines?edit=${medicineId}`);
    };

    useEffect(() => {
        if (locked) return undefined;
        let cancelled = false;
        creditOverrideService.getMissedCount()
            .then((res) => { if (!cancelled) setMissedOverrides(res?.count || 0); })
            .catch(() => { /* informational badge; a failure must not break the nav */ });
        return () => { cancelled = true; };
    }, [locked]);

    const links = [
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

    // When locked, only Billing/Subscription stays usable so the user can subscribe
    const isAllowed = (to) => to.includes("/billing") || to.includes("/subscription");

    return (
        <div className="pharmacist-nav-wrapper">
            <div className="container-fluid px-3 px-md-4">
                <div className="d-flex align-items-center justify-content-between">
                    {/* Nav links */}
                    <nav className={`pharmacist-nav-links ${menuOpen ? 'open' : ''}`}>
                        {links.map((link) => {
                            const disabled = locked && !isAllowed(link.to);
                            return (
                                <NavLink
                                    key={link.to}
                                    to={link.to}
                                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                    onClick={(e) => {
                                        if (disabled) {
                                            e.preventDefault();
                                            return;
                                        }
                                        setMenuOpen(false);
                                    }}
                                    style={disabled ? { opacity: 0.45, pointerEvents: "none", textDecoration: "none" } : undefined}
                                    aria-disabled={disabled}
                                >
                                    <i className={`${link.icon} me-1`}></i>
                                    {disabled && <i className="bi bi-lock-fill me-1"></i>}
                                    {link.label}
                                    {link.label === "Notifications" && unreadNotifCount > 0 && (
                                        <span className="nav-badge">{unreadNotifCount}</span>
                                    )}
                                    {link.label === "Chat" && chatUnread > 0 && (
                                        <span className="nav-badge">{chatUnread > 99 ? "99+" : chatUnread}</span>
                                    )}
                                    {link.label === "Expiry Alerts" && expiryCount > 0 && (
                                        <span className="nav-badge">{expiryCount}</span>
                                    )}
                                    {link.label === "Udhaar" && missedOverrides > 0 && (
                                        <span className="nav-badge" title={`${missedOverrides} override request${missedOverrides === 1 ? "" : "s"} came in while you were offline`}>
                                            {missedOverrides}
                                        </span>
                                    )}
                                </NavLink>
                            );
                        })}
                        {locked && (
                            <NavLink
                                to="/pharmacist/subscription"
                                className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                                onClick={() => setMenuOpen(false)}
                                style={{ fontWeight: 700 }}
                            >
                                <i className="bi bi-star-fill me-1"></i>Subscription
                            </NavLink>
                        )}
                    </nav>

                    <div className="d-flex align-items-center ms-auto">
                        {/* Expiry alert bell */}
                        {!locked && (
                            <div className="expiry-bell-wrap" ref={bellRef}>
                                <button
                                    className="expiry-bell-btn"
                                    onClick={() => {
                                        const next = !bellOpen;
                                        setBellOpen(next);
                                        if (next) loadExpiryAlerts();
                                    }}
                                    aria-label={`Expiry alerts${expiryCount > 0 ? ` (${expiryCount} unread)` : ''}`}
                                    aria-expanded={bellOpen}
                                >
                                    <i className="bi bi-bell-fill"></i>
                                    {expiryCount > 0 && (
                                        <span className="expiry-bell-badge">{expiryCount}</span>
                                    )}
                                </button>

                                {bellOpen && (
                                    <div className="expiry-dropdown">
                                        <div className="expiry-dropdown-header">
                                            <span>Expiry Alerts</span>
                                            {expiryCount > 0 && (
                                                <button className="expiry-mark-all" onClick={markAllRead}>
                                                    Mark all read
                                                </button>
                                            )}
                                        </div>

                                        <div className="expiry-dropdown-body">
                                            {expiryLoading ? (
                                                <div className="expiry-dropdown-empty">Loading…</div>
                                            ) : expiryCount === 0 ? (
                                                <div className="expiry-dropdown-empty">
                                                    <div style={{ fontSize: "1.6rem", marginBottom: "6px" }}>✅</div>
                                                    No expiry alerts.
                                                </div>
                                            ) : (
                                                expiryAlerts.map((n) => {
                                                    const d = daysLeft(n.expiryDate);
                                                    return (
                                                        <div key={n._id} className="expiry-row">
                                                            <div className="expiry-row-main">
                                                                <div className="expiry-row-name">{n.medicineName}</div>
                                                                <div className="expiry-row-meta">
                                                                    {fmtExpiry(n.expiryDate)}
                                                                    <span
                                                                        className={`expiry-row-days ${d !== null && d <= 7 ? 'critical' : ''}`}
                                                                    >
                                                                        {daysLabel(d)}
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <div className="expiry-row-actions">
                                                                <button
                                                                    className="expiry-btn-ghost"
                                                                    onClick={() => markRead(n._id)}
                                                                >
                                                                    Mark Read
                                                                </button>
                                                                <button
                                                                    className="expiry-btn-primary"
                                                                    onClick={() => viewMedicine(n.medicineId)}
                                                                >
                                                                    View Medicine
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Mobile hamburger */}
                        <button
                            className="navbar-toggler-btn d-flex d-md-none"
                            onClick={() => setMenuOpen(!menuOpen)}
                            aria-label="Toggle navigation"
                        >
                            <i className={`bi ${menuOpen ? 'bi-x-lg' : 'bi-list'}`}></i>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default PharmacistNav;

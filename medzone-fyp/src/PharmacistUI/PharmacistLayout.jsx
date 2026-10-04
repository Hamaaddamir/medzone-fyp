import { useEffect, useState, useRef, useCallback } from "react";
import { useNavigate, Link, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useSocket } from "../context/SocketContext";
import SubscriptionGate, { useSubscriptionLock } from "../components/SubscriptionGate";
import ResubmitGate, { useResubmitLock } from "../components/ResubmitGate";
import AccountStatusBanner from "../components/AccountStatusBanner";
import ManagerOverridePopup from "../components/ManagerOverridePopup";
import MedZoneLogo from "../components/medzone/MedZoneLogo";
import useDirectoryChatUnread from "../components/useDirectoryChatUnread";
import useConversationsUnread from "../components/useConversationsUnread";
import notificationService from "../services/notification.service";
import creditOverrideService from "../services/creditOverride.service";
import "./pharmacist.css";
import "./PharmacistLayout.css";

// Grouped sections for the pharmacy portal sidebar, adopting the exact
// clean grouping, colors, and layout of the Admin Panel.
const NAV_SECTIONS = [
    {
        label: "Overview",
        items: [
            { to: "/pharmacist/dashboard", icon: "bi-grid-1x2-fill", label: "Dashboard" },
            { to: "/pharmacist/orders", icon: "bi-bag-check-fill", label: "Orders" },
        ],
    },
    {
        label: "Inventory",
        items: [
            { to: "/pharmacist/medicines", icon: "bi-capsule", label: "Medicines" },
            { to: "/pharmacist/stock-adjustments", icon: "bi-sliders", label: "Adjustments" },
            { to: "/pharmacist/purchases", icon: "bi-truck", label: "Purchases" },
            { to: "/pharmacist/controlled-drugs", icon: "bi-shield-lock-fill", label: "Controlled Drugs" },
            { to: "/pharmacist/expiry-alerts", icon: "bi-exclamation-triangle-fill", label: "Expiry Alerts", badgeType: "expiry" },
        ],
    },
    {
        label: "Sales & Finance",
        items: [
            { to: "/pharmacist/profit", icon: "bi-graph-up-arrow", label: "Profit Analysis" },
            { to: "/pharmacist/customers", icon: "bi-journal-text", label: "Udhaar", badgeType: "udhaar" },
            { to: "/pharmacist/billing", icon: "bi-credit-card-2-front-fill", label: "Billing" },
            { to: "/pharmacist/subscription", icon: "bi-star-fill", label: "Subscription" },
        ],
    },
    {
        label: "Operations",
        items: [
            { to: "/pharmacist/employees", icon: "bi-people-fill", label: "Team" },
            { to: "/pharmacist/reviews", icon: "bi-star", label: "Reviews" },
            { to: "/pharmacist/chat", icon: "bi-chat-dots-fill", label: "Chat", badgeType: "chat" },
            { to: "/pharmacist/notifications", icon: "bi-bell-fill", label: "Notifications", badgeType: "notifications" },
            { to: "/pharmacist/profile", icon: "bi-person-gear", label: "Profile" },
        ],
    },
];

const titleForPath = (pathname) => {
    if (pathname.includes("/pharmacist/dashboard")) return "Dashboard";
    if (pathname.includes("/pharmacist/medicines")) return "Medicines";
    if (pathname.includes("/pharmacist/orders")) return "Orders";
    if (pathname.includes("/pharmacist/purchases")) return "Purchases";
    if (pathname.includes("/pharmacist/profit")) return "Profit Analysis";
    if (pathname.includes("/pharmacist/stock-adjustments")) return "Stock Adjustments";
    if (pathname.includes("/pharmacist/controlled-drugs")) return "Controlled Drugs";
    if (pathname.includes("/pharmacist/customers")) return "Customer Udhaar";
    if (pathname.includes("/pharmacist/employees")) return "Team Management";
    if (pathname.includes("/pharmacist/billing")) return "Billing";
    if (pathname.includes("/pharmacist/subscription")) return "Subscription";
    if (pathname.includes("/pharmacist/expiry-alerts")) return "Expiry Alerts";
    if (pathname.includes("/pharmacist/reviews")) return "Reviews";
    if (pathname.includes("/pharmacist/chat")) return "Chat";
    if (pathname.includes("/pharmacist/notifications")) return "Notifications";
    if (pathname.includes("/pharmacist/profile")) return "Profile";
    return "Pharmacy Portal";
};

const fmtExpiry = (d) => {
    if (!d) return "—";
    const date = new Date(d);
    return isNaN(date.getTime())
        ? "—"
        : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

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

const PharmacistLayout = () => {
    const { user, logout, refreshUser, loading } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const { locked } = useSubscriptionLock();
    const { locked: resubmitLocked } = useResubmitLock();

    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [bellOpen, setBellOpen] = useState(false);
    const [expiryAlerts, setExpiryAlerts] = useState([]);
    const [expiryLoading, setExpiryLoading] = useState(false);
    const [missedOverrides, setMissedOverrides] = useState(0);
    const bellRef = useRef(null);

    const socketCtx = useSocket();
    const unreadNotifCount = socketCtx?.unreadNotifCount || 0;

    // Chat unread count calculation
    const isBranchManager = !!user?.parentId;
    const customerUnread = useConversationsUnread();
    const riderChat = useDirectoryChatUnread("/chat/rider-threads");
    const ceoChat = useDirectoryChatUnread("/chat/ceo-managers", isBranchManager);
    const teamChat = useDirectoryChatUnread("/chat/team");
    const chatUnread = customerUnread + riderChat.unread + teamChat.unread + ceoChat.unread;

    // Refresh user verification / subscription on mount
    useEffect(() => {
        refreshUser();
    }, [refreshUser]);

    // Close mobile sidebar upon route change
    useEffect(() => {
        setSidebarOpen(false);
    }, [location.pathname]);

    // Close expiry bell dropdown on outside click
    useEffect(() => {
        if (!bellOpen) return;
        const onDocClick = (e) => {
            if (bellRef.current && !bellRef.current.contains(e.target)) setBellOpen(false);
        };
        document.addEventListener("mousedown", onDocClick);
        return () => document.removeEventListener("mousedown", onDocClick);
    }, [bellOpen]);

    // Load expiry alerts
    const loadExpiryAlerts = useCallback(async () => {
        setExpiryLoading(true);
        try {
            const res = await notificationService.getExpiryNotifications();
            setExpiryAlerts(res?.data || []);
        } catch {
            setExpiryAlerts([]);
        } finally {
            setExpiryLoading(false);
        }
    }, []);

    useEffect(() => {
        loadExpiryAlerts();
    }, [loadExpiryAlerts]);

    // Load missed credit overrides count for Udhaar badge
    useEffect(() => {
        if (locked) return undefined;
        let cancelled = false;
        creditOverrideService
            .getMissedCount()
            .then((res) => {
                if (!cancelled) setMissedOverrides(res?.count || 0);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [locked]);

    const markRead = async (id) => {
        try {
            await notificationService.markExpiryAsRead(id);
            setExpiryAlerts((prev) => prev.filter((n) => n._id !== id));
        } catch {}
    };

    const markAllRead = async () => {
        try {
            await notificationService.markAllExpiryAsRead();
            setExpiryAlerts([]);
        } catch {}
    };

    const viewMedicine = (medicineId) => {
        setBellOpen(false);
        navigate(`/pharmacist/medicines?edit=${medicineId}`);
    };

    const handleLogout = async () => {
        await logout();
        navigate("/login");
    };

    if (loading) return null;

    const pageTitle = titleForPath(location.pathname);
    const expiryCount = expiryAlerts.length;
    const showBanner = user && user.role === "pharmacist" && !user.isApproved;
    const isAllowed = (to) => to.includes("/billing") || to.includes("/subscription");

    const renderBadge = (badgeType) => {
        if (badgeType === "expiry" && expiryCount > 0) {
            return <span className="nav-badge expiry-badge">{expiryCount}</span>;
        }
        if (badgeType === "udhaar" && missedOverrides > 0) {
            return (
                <span className="nav-badge udhaar-badge" title={`${missedOverrides} missed credit override requests`}>
                    {missedOverrides}
                </span>
            );
        }
        if (badgeType === "chat" && chatUnread > 0) {
            return <span className="nav-badge chat-badge">{chatUnread > 99 ? "99+" : chatUnread}</span>;
        }
        if (badgeType === "notifications" && unreadNotifCount > 0) {
            return <span className="nav-badge notif-badge">{unreadNotifCount}</span>;
        }
        return null;
    };

    // If account requires document resubmission, lock navigation to resubmit gate
    if (resubmitLocked) {
        return (
            <div className="admin-dashboard-layout pharmacist-dashboard-layout">
                <aside className="admin-sidebar">
                    <div className="sidebar-header">
                    <div className="sidebar-brand" style={{ flexDirection: "column", alignItems: "flex-start", gap: "2px" }}>
                            <MedZoneLogo tone="brand" size="md" />
                            <span className="sidebar-brand-tag" style={{ marginLeft: "4px" }}>Pharmacy</span>
                        </div>
                    </div>
                    <div className="sidebar-footer">
                        <button onClick={handleLogout} className="btn-logout">
                            <i className="bi bi-box-arrow-right"></i> Logout
                        </button>
                    </div>
                </aside>
                <main className="admin-main">
                    <AccountStatusBanner />
                    <ResubmitGate />
                </main>
            </div>
        );
    }

    return (
        <div className="admin-dashboard-layout pharmacist-dashboard-layout">
            {/* Mobile backdrop overlay */}
            {sidebarOpen && (
                <div
                    className="sidebar-overlay d-md-none"
                    onClick={() => setSidebarOpen(false)}
                ></div>
            )}

            {/* Sidebar navigation */}
            <aside className={`admin-sidebar ${sidebarOpen ? "open" : ""}`}>
                <div className="sidebar-header">
                    <div className="sidebar-brand" style={{ flexDirection: "column", alignItems: "flex-start", gap: "2px" }}>
                        <MedZoneLogo tone="brand" size="md" />
                        <span className="sidebar-brand-tag" style={{ marginLeft: "4px" }}>Pharmacy</span>
                    </div>
                    <button
                        className="sidebar-close-btn d-md-none"
                        onClick={() => setSidebarOpen(false)}
                        aria-label="Close menu"
                    >
                        <i className="bi bi-x-lg"></i>
                    </button>
                </div>

                <nav className="sidebar-nav">
                    {NAV_SECTIONS.map((section) => (
                        <div className="sidebar-group" key={section.label}>
                            <span className="sidebar-group-label">{section.label}</span>
                            {section.items.map((item) => {
                                const disabled = locked && !isAllowed(item.to);
                                const isActive =
                                    location.pathname === item.to ||
                                    (item.to !== "/pharmacist/dashboard" && location.pathname.startsWith(item.to));

                                return (
                                    <Link
                                        key={item.to}
                                        to={disabled ? "#" : item.to}
                                        onClick={(e) => {
                                            if (disabled) {
                                                e.preventDefault();
                                                return;
                                            }
                                            setSidebarOpen(false);
                                        }}
                                        className={`nav-link ${isActive ? "active" : ""}`}
                                        style={disabled ? { opacity: 0.45, pointerEvents: "none" } : undefined}
                                        aria-disabled={disabled}
                                    >
                                        <span className="nav-icon">
                                            <i className={`bi ${item.icon}`}></i>
                                        </span>
                                        <span className="nav-text">
                                            {item.label}
                                            {disabled && <i className="bi bi-lock-fill ms-1 text-muted"></i>}
                                        </span>
                                        {renderBadge(item.badgeType)}
                                    </Link>
                                );
                            })}
                        </div>
                    ))}
                </nav>

                <div className="sidebar-footer">
                    <div className="sidebar-user">
                        <span className="sidebar-user-avatar">
                            {(user?.name || "P").trim().charAt(0).toUpperCase()}
                        </span>
                        <div className="sidebar-user-meta">
                            <span className="sidebar-user-name">{user?.name || "Pharmacist"}</span>
                            <span className="sidebar-user-role">{user?.pharmacyName || "Pharmacy Staff"}</span>
                        </div>
                    </div>
                    <button onClick={handleLogout} className="btn-logout">
                        <i className="bi bi-box-arrow-right"></i> Logout
                    </button>
                </div>
            </aside>

            {/* Main Content Area */}
            <main className="admin-main">
                {/* Mobile top bar */}
                <div className="admin-mobile-topbar d-md-none">
                    <button
                        className="sidebar-toggle-btn"
                        onClick={() => setSidebarOpen(true)}
                        aria-label="Open menu"
                    >
                        <i className="bi bi-list"></i>
                    </button>
                    <h3 className="mobile-title">{pageTitle}</h3>
                    <div className="d-flex align-items-center gap-2">
                        <Link
                            to="/pharmacist/notifications"
                            className="admin-header-icon-btn"
                            aria-label="Notifications"
                        >
                            <i className="bi bi-bell"></i>
                            {unreadNotifCount > 0 && (
                                <span className="admin-header-badge">{unreadNotifCount}</span>
                            )}
                        </Link>
                        <button onClick={handleLogout} className="admin-header-logout" aria-label="Log out">
                            <i className="bi bi-box-arrow-right"></i>
                        </button>
                    </div>
                </div>

                {/* Desktop top bar with breadcrumbs and actions */}
                <div className="admin-header-bar d-none d-md-flex">
                    <div className="admin-header-left">
                        <span className="admin-header-label">Pharmacy Portal</span>
                        <i className="bi bi-chevron-right admin-header-sep"></i>
                        <span className="admin-header-page">{pageTitle}</span>
                        {user?.pharmacyName && (
                            <span className="admin-header-pharmacy-pill ms-2">
                                <i className="bi bi-hospital me-1"></i>
                                {user.pharmacyName}
                            </span>
                        )}
                    </div>

                    <div className="admin-header-actions">
                        {/* Expiry alerts quick bell */}
                        {!locked && (
                            <div className="expiry-bell-wrap" ref={bellRef}>
                                <button
                                    className="admin-header-icon-btn"
                                    onClick={() => {
                                        const next = !bellOpen;
                                        setBellOpen(next);
                                        if (next) loadExpiryAlerts();
                                    }}
                                    aria-label={`Expiry alerts${expiryCount > 0 ? ` (${expiryCount} unread)` : ""}`}
                                    title="Expiry Alerts"
                                >
                                    <i className="bi bi-exclamation-triangle"></i>
                                    {expiryCount > 0 && (
                                        <span className="admin-header-badge">{expiryCount}</span>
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
                                                                        className={`expiry-row-days ${
                                                                            d !== null && d <= 7 ? "critical" : ""
                                                                        }`}
                                                                    >
                                                                        {daysLabel(d)}
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <div className="expiry-row-actions">
                                                                {n.medicineId && (
                                                                    <button
                                                                        className="expiry-action-btn view"
                                                                        onClick={() => viewMedicine(n.medicineId)}
                                                                    >
                                                                        View
                                                                    </button>
                                                                )}
                                                                <button
                                                                    className="expiry-action-btn"
                                                                    onClick={() => markRead(n._id)}
                                                                >
                                                                    Dismiss
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                        <div className="expiry-dropdown-footer">
                                            <Link
                                                to="/pharmacist/expiry-alerts"
                                                className="expiry-view-all"
                                                onClick={() => setBellOpen(false)}
                                            >
                                                View all alerts →
                                            </Link>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Quick Chat icon */}
                        <Link
                            to="/pharmacist/chat"
                            className="admin-header-icon-btn"
                            title="Chat"
                        >
                            <i className="bi bi-chat-dots"></i>
                            {chatUnread > 0 && (
                                <span className="admin-header-badge">{chatUnread > 99 ? "99+" : chatUnread}</span>
                            )}
                        </Link>

                        {/* Quick Notifications icon */}
                        <Link
                            to="/pharmacist/notifications"
                            className="admin-header-icon-btn"
                            title="Notifications"
                        >
                            <i className="bi bi-bell"></i>
                            {unreadNotifCount > 0 && (
                                <span className="admin-header-badge">{unreadNotifCount}</span>
                            )}
                        </Link>

                        {/* Profile icon */}
                        <Link
                            to="/pharmacist/profile"
                            className="admin-header-icon-btn"
                            title="Profile"
                        >
                            <i className="bi bi-person-gear"></i>
                        </Link>

                        <button onClick={handleLogout} className="admin-header-logout">
                            <i className="bi bi-box-arrow-right"></i> Logout
                        </button>
                    </div>
                </div>

                {/* Urgency & Enforcement Banners */}
                <AccountStatusBanner />

                {showBanner && (
                    <div className={`verification-banner ${user.rejectionReason ? "rejected" : ""}`}>
                        {user.rejectionReason ? (
                            <>
                                <span className="verification-banner-icon">❌</span>
                                <span>
                                    <strong>Rejected:</strong> {user.rejectionReason}. Please re-upload documents.
                                </span>
                            </>
                        ) : (
                            <>
                                <span className="verification-banner-icon">⏳</span>
                                <span>Your account is under review. Admin is verifying your documents.</span>
                            </>
                        )}
                    </div>
                )}

                {/* Dashboard / Subpage Content */}
                <div className="admin-content-wrapper">
                    <SubscriptionGate>
                        <Outlet />
                    </SubscriptionGate>
                </div>

                <ManagerOverridePopup />
            </main>
        </div>
    );
};

export default PharmacistLayout;

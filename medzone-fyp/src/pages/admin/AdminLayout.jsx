import { useAuth } from '../../context/AuthContext';
import { useNavigate, Link, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import UnreadBadge from '../../components/UnreadBadge';
import MedZoneLogo from '../../components/medzone/MedZoneLogo';
import './AdminDashboard.css';

// The sidebar, grouped so thirteen links read as four short lists instead of one
// long scroll. Order and destinations are unchanged — only the presentation.
const NAV_SECTIONS = [
    {
        label: 'Overview',
        items: [
            { to: '/admin/dashboard', icon: 'bi-grid-1x2-fill', label: 'Dashboard' },
        ],
    },
    {
        label: 'Directory',
        items: [
            { to: '/admin/pharmacies', icon: 'bi-hospital-fill', label: 'Pharmacies' },
            { to: '/admin/users', icon: 'bi-people-fill', label: 'Users' },
            { to: '/admin/reviews', icon: 'bi-star-fill', label: 'Reviews' },
            { to: '/admin/branch-requests', icon: 'bi-shop', label: 'Branch Requests' },
            { to: '/admin/pharmacy-records', icon: 'bi-folder2-open', label: 'Pharmacy Records' },
        ],
    },
    {
        label: 'Delivery',
        items: [
            { to: '/admin/riders', icon: 'bi-scooter', label: 'Riders' },
            { to: '/admin/tracking', icon: 'bi-geo-alt-fill', label: 'Rider Tracking' },
            { to: '/admin/shifts', icon: 'bi-clock-history', label: 'Shifts' },
        ],
    },
    {
        label: 'Finance',
        items: [
            { to: '/admin/payments', icon: 'bi-credit-card-2-front-fill', label: 'Payments' },
            { to: '/admin/rider-payments', icon: 'bi-cash-coin', label: 'Rider Payments' },
            { to: '/admin/settlements', icon: 'bi-receipt', label: 'Weekly Settlement' },
        ],
    },
];

// Falls back to "Admin Panel" for anything not in the nav (e.g. a deep link).
const titleForPath = (pathname) => {
    if (pathname.startsWith('/admin/notifications')) return 'Notifications';
    for (const section of NAV_SECTIONS) {
        const hit = section.items.find((i) => pathname.startsWith(i.to));
        if (hit) return hit.label;
    }
    return 'Admin Panel';
};

function AdminLayout() {
    const { user, logout, loading } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const [sidebarOpen, setSidebarOpen] = useState(false);

    useEffect(() => {
        // Wait for auth check to complete before redirecting
        // Without this, user is null during the initial cookie verification
        // and would incorrectly redirect to /login
        if (loading) return;
        if (!user || user.role !== 'admin') {
            navigate('/login-admin');
            return;
        }
    }, [user, loading, navigate]);

    // Close sidebar on navigation (for mobile)
    useEffect(() => {
        setSidebarOpen(false);
    }, [location.pathname]);

    const handleLogout = async () => {
        await logout();
        navigate('/login-admin');
    };

    // Show nothing while we're still verifying the auth cookie
    if (loading) return null;

    const pageTitle = titleForPath(location.pathname);

    return (
        <div className="admin-dashboard-layout">
            {/* Mobile overlay */}
            {sidebarOpen && (
                <div
                    className="sidebar-overlay d-md-none"
                    onClick={() => setSidebarOpen(false)}
                ></div>
            )}

            {/* Sidebar */}
            <aside className={`admin-sidebar ${sidebarOpen ? 'open' : ''}`}>
                <div className="sidebar-header">
                    <div className="sidebar-brand">
                        <MedZoneLogo tone="brand" size="md" />
                        <span className="sidebar-brand-tag">Admin</span>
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
                            {section.items.map((item) => (
                                <Link
                                    key={item.to}
                                    to={item.to}
                                    className={`nav-link ${location.pathname === item.to ? 'active' : ''}`}
                                >
                                    <span className="nav-icon"><i className={`bi ${item.icon}`}></i></span>
                                    <span className="nav-text">{item.label}</span>
                                </Link>
                            ))}
                        </div>
                    ))}

                    <div className="sidebar-group">
                        <span className="sidebar-group-label">Activity</span>
                        <Link
                            to="/admin/notifications"
                            className={`nav-link ${location.pathname === '/admin/notifications' ? 'active' : ''}`}
                        >
                            <span className="nav-icon"><i className="bi bi-bell-fill"></i></span>
                            <span className="nav-text">Notifications</span>
                            <UnreadBadge />
                        </Link>
                    </div>
                </nav>

                <div className="sidebar-footer">
                    <div className="sidebar-user">
                        <span className="sidebar-user-avatar">
                            {(user?.name || 'A').trim().charAt(0).toUpperCase()}
                        </span>
                        <div className="sidebar-user-meta">
                            <span className="sidebar-user-name">{user?.name || 'Administrator'}</span>
                            <span className="sidebar-user-role">Administrator</span>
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
                    <button onClick={handleLogout} className="admin-header-logout" aria-label="Log out">
                        <i className="bi bi-box-arrow-right"></i>
                    </button>
                </div>

                {/* Top bar with logout — visible on every admin page (desktop) */}
                <div className="admin-header-bar d-none d-md-flex">
                    <div className="admin-header-left">
                        <span className="admin-header-label">Admin Panel</span>
                        <i className="bi bi-chevron-right admin-header-sep"></i>
                        <span className="admin-header-page">{pageTitle}</span>
                    </div>
                    <button onClick={handleLogout} className="admin-header-logout">
                        <i className="bi bi-box-arrow-right"></i> Logout
                    </button>
                </div>

                <div className="admin-content-wrapper">
                    <Outlet />
                </div>
            </main>
        </div>
    );
}

export default AdminLayout;

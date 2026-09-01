import { useAuth } from '../../context/AuthContext';
import { useNavigate, Link, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import UnreadBadge from '../../components/UnreadBadge';
import './AdminDashboard.css';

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
                    <div className="d-flex justify-content-between align-items-center">
                        <div>
                            <h2>Admin Panel</h2>
                            <p>MeDZone</p>
                        </div>
                        <button 
                            className="sidebar-close-btn d-md-none"
                            onClick={() => setSidebarOpen(false)}
                        >
                            <i className="bi bi-x-lg"></i>
                        </button>
                    </div>
                </div>
                <nav className="sidebar-nav">
                    <Link to="/admin/dashboard" className={`nav-link ${location.pathname === '/admin/dashboard' ? 'active' : ''}`}>
                        <span className="nav-icon">📊</span>
                        Dashboard
                    </Link>
                    <Link to="/admin/pharmacies" className={`nav-link ${location.pathname === '/admin/pharmacies' ? 'active' : ''}`}>
                        <span className="nav-icon">🏥</span>
                        Pharmacies
                    </Link>
                    <Link to="/admin/users" className={`nav-link ${location.pathname === '/admin/users' ? 'active' : ''}`}>
                        <span className="nav-icon">👥</span>
                        Users
                    </Link>
                    <Link to="/admin/reviews" className={`nav-link ${location.pathname === '/admin/reviews' ? 'active' : ''}`}>
                        <span className="nav-icon">⭐</span>
                        Reviews
                    </Link>
                    <Link to="/admin/payments" className={`nav-link ${location.pathname === '/admin/payments' ? 'active' : ''}`}>
                        <span className="nav-icon">💰</span>
                        Payments
                    </Link>
                    <Link to="/admin/branch-requests" className={`nav-link ${location.pathname === '/admin/branch-requests' ? 'active' : ''}`}>
                        <span className="nav-icon">🏬</span>
                        Branch Requests
                    </Link>
                    <Link to="/admin/pharmacy-records" className={`nav-link ${location.pathname === '/admin/pharmacy-records' ? 'active' : ''}`}>
                        <span className="nav-icon">📋</span>
                        Pharmacy Records
                    </Link>
                    <Link to="/admin/riders" className={`nav-link ${location.pathname === '/admin/riders' ? 'active' : ''}`}>
                        <span className="nav-icon">🛵</span>
                        Riders
                    </Link>
                    <Link to="/admin/rider-payments" className={`nav-link ${location.pathname === '/admin/rider-payments' ? 'active' : ''}`}>
                        <span className="nav-icon">💵</span>
                        Rider Payments
                    </Link>
                    <Link to="/admin/settlements" className={`nav-link ${location.pathname === '/admin/settlements' ? 'active' : ''}`}>
                        <span className="nav-icon">🧾</span>
                        Weekly Settlement
                    </Link>
                    <Link to="/admin/tracking" className={`nav-link ${location.pathname === '/admin/tracking' ? 'active' : ''}`}>
                        <span className="nav-icon">🗺️</span>
                        Rider Tracking
                    </Link>
                    <Link to="/admin/shifts" className={`nav-link ${location.pathname === '/admin/shifts' ? 'active' : ''}`}>
                        <span className="nav-icon">🕐</span>
                        Shifts
                    </Link>
                    <Link to="/admin/statistics" className={`nav-link ${location.pathname === '/admin/statistics' ? 'active' : ''}`}>
                        <span className="nav-icon">📈</span>
                        Statistics
                    </Link>
                    <Link to="/admin/notifications" className={`nav-link ${location.pathname === '/admin/notifications' ? 'active' : ''}`}>
                        <span className="nav-icon">🔔</span>
                        Notifications
                        <UnreadBadge />
                    </Link>
                </nav>
                <div className="sidebar-footer">
                    <button onClick={handleLogout} className="btn-logout">
                        <i className="bi bi-box-arrow-right me-2"></i>Logout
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
                    >
                        <i className="bi bi-list"></i>
                    </button>
                    <h3 className="mobile-title">Admin Panel</h3>
                    <div className="ms-auto">
                         <button onClick={handleLogout} className="btn btn-sm btn-outline-danger">
                             <i className="bi bi-box-arrow-right"></i>
                         </button>
                    </div>
                </div>

                {/* Fixed top bar with logout — visible on every admin page */}
                <div className="admin-header-bar">
                    <span className="admin-header-label">Admin Panel</span>
                    <button
                        onClick={handleLogout}
                        style={{
                            backgroundColor: '#ef4444',
                            color: 'white',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '8px 20px',
                            fontSize: '14px',
                            fontWeight: '600',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            marginLeft: 'auto',
                            flexShrink: 0
                        }}
                    >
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

import { useAuth } from '../../context/AuthContext';
import { useNavigate, Link } from 'react-router-dom';
import { useEffect } from 'react';
import './AdminDashboard.css';

function AdminDashboard() {
    const { user, logout } = useAuth();
    const navigate = useNavigate();

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/login');
            return;
        }
    }, [user, navigate]);

    const handleLogout = () => {
        logout();
        navigate('/login');
    };

    return (
        <div className="admin-dashboard-layout">
            <aside className="admin-sidebar">
                <div className="sidebar-header">
                    <h2>Admin Panel</h2>
                    <p>MedZone</p>
                </div>
                <nav className="sidebar-nav">
                    <Link to="/admin/statistics" className="nav-link">
                        <span className="nav-icon">📊</span>
                        Dashboard
                    </Link>
                    <Link to="/admin/pharmacies" className="nav-link">
                        <span className="nav-icon">🏥</span>
                        Pharmacies
                    </Link>
                    <Link to="/admin/users" className="nav-link">
                        <span className="nav-icon">👥</span>
                        Users
                    </Link>
                    <Link to="/admin/payments" className="nav-link">
                        <span className="nav-icon">💰</span>
                        Payments
                    </Link>
                </nav>
                <div className="sidebar-footer">
                    <button onClick={handleLogout} className="btn-logout">
                        Logout
                    </button>
                </div>
            </aside>
            <main className="admin-main">
                <div className="welcome-section">
                    <h1>Welcome to Admin Dashboard</h1>
                    <p>Select a section from the sidebar to manage your platform</p>

                    <div className="quick-links">
                        <Link to="/admin/statistics" className="quick-link-card">
                            <span className="quick-icon">📊</span>
                            <h3>View Statistics</h3>
                            <p>Platform metrics and analytics</p>
                        </Link>
                        <Link to="/admin/pharmacies" className="quick-link-card">
                            <span className="quick-icon">🏥</span>
                            <h3>Manage Pharmacies</h3>
                            <p>Approve or reject applications</p>
                        </Link>
                        <Link to="/admin/users" className="quick-link-card">
                            <span className="quick-icon">👥</span>
                            <h3>View Users</h3>
                            <p>See all registered users</p>
                        </Link>
                        <Link to="/admin/payments" className="quick-link-card">
                            <span className="quick-icon">💰</span>
                            <h3>Track Payments</h3>
                            <p>Monitor subscriptions and revenue</p>
                        </Link>
                    </div>
                </div>
            </main>
        </div>
    );
}

export default AdminDashboard;

import { useAuth } from '../../context/AuthContext';
import { Link } from 'react-router-dom';
import './AdminDashboard.css';

function AdminDashboard() {
    return (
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
    );
}

export default AdminDashboard;

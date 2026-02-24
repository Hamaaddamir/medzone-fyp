import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import adminService from '../../services/admin.service';
import './AdminPages.css';

function Statistics() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [stats, setStats] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/login');
            return;
        }
        fetchStatistics();
    }, [user, navigate]);

    const fetchStatistics = async () => {
        setLoading(true);
        setError('');
        try {
            const response = await adminService.getStatistics();
            setStats(response.data);
        } catch (err) {
            setError(err.message || 'Failed to load statistics');
        } finally {
            setLoading(false);
        }
    };

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    if (error) {
        return (
            <div className="admin-page">
                <div className="error-message">{error}</div>
            </div>
        );
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Dashboard Statistics</h1>
                <p>Overview of platform metrics and activity</p>
            </div>

            <div className="stats-grid">
                <div className="stat-card primary">
                    <div className="stat-icon">👥</div>
                    <div className="stat-info">
                        <h3>Total Users</h3>
                        <p className="stat-number">{stats?.totalUsers || 0}</p>
                        <span className="stat-label">Registered users</span>
                    </div>
                </div>

                <div className="stat-card success">
                    <div className="stat-icon">🏥</div>
                    <div className="stat-info">
                        <h3>Total Pharmacies</h3>
                        <p className="stat-number">{stats?.totalPharmacists || 0}</p>
                        <span className="stat-label">Registered pharmacies</span>
                    </div>
                </div>

                <div className="stat-card warning">
                    <div className="stat-icon">⏳</div>
                    <div className="stat-info">
                        <h3>Pending Approvals</h3>
                        <p className="stat-number">{stats?.pendingApprovals || 0}</p>
                        <span className="stat-label">Awaiting review</span>
                    </div>
                </div>

                <div className="stat-card info">
                    <div className="stat-icon">✅</div>
                    <div className="stat-info">
                        <h3>Approved Pharmacies</h3>
                        <p className="stat-number">{stats?.approvedPharmacists || 0}</p>
                        <span className="stat-label">Active pharmacies</span>
                    </div>
                </div>

                <div className="stat-card revenue">
                    <div className="stat-icon">💰</div>
                    <div className="stat-info">
                        <h3>Total Revenue</h3>
                        <p className="stat-number">${stats?.totalRevenue?.toFixed(2) || '0.00'}</p>
                        <span className="stat-label">All-time earnings</span>
                    </div>
                </div>

                <div className="stat-card active">
                    <div className="stat-icon">📊</div>
                    <div className="stat-info">
                        <h3>Active Subscriptions</h3>
                        <p className="stat-number">{stats?.activeSubscriptions || 0}</p>
                        <span className="stat-label">Current subscribers</span>
                    </div>
                </div>
            </div>

            <div className="stats-details">
                <div className="detail-section">
                    <h2>Subscription Breakdown</h2>
                    <div className="subscription-stats">
                        <div className="subscription-item">
                            <span className="plan-name">Free Plan</span>
                            <span className="plan-count">{stats?.subscriptionBreakdown?.free || 0}</span>
                        </div>
                        <div className="subscription-item">
                            <span className="plan-name">Basic Plan</span>
                            <span className="plan-count">{stats?.subscriptionBreakdown?.basic || 0}</span>
                        </div>
                        <div className="subscription-item">
                            <span className="plan-name">Premium Plan</span>
                            <span className="plan-count">{stats?.subscriptionBreakdown?.premium || 0}</span>
                        </div>
                    </div>
                </div>

                <div className="detail-section">
                    <h2>Recent Activity</h2>
                    <div className="activity-list">
                        {stats?.recentActivity && stats.recentActivity.length > 0 ? (
                            stats.recentActivity.map((activity, index) => (
                                <div key={index} className="activity-item">
                                    <span className="activity-date">
                                        {new Date(activity.date).toLocaleDateString()}
                                    </span>
                                    <span className="activity-description">{activity.description}</span>
                                </div>
                            ))
                        ) : (
                            <p className="no-data">No recent activity</p>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default Statistics;

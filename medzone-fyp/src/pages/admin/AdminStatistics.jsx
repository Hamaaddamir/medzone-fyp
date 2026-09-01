import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './AdminPages.css';

function AdminStatistics() {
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
            // First, try a dedicated admin stats endpoint (if you add one later)
            const response = await api.get('/admin/statistics');
            setStats(response.data);
        } catch {
            // Fallback: calculate everything from existing endpoints
            try {
                const [usersRes, branchRequestsRes] = await Promise.allSettled([
                    api.get('/auth/users'),
                    api.get('/branch-requests'),
                ]);
                const allUsers = usersRes.status === 'fulfilled' ? (usersRes.value.data?.data || []) : [];
                const branchRequests = branchRequestsRes.status === 'fulfilled' ? (branchRequestsRes.value.data?.data || []) : [];

                // A "pharmacy" account is either an independent pharmacist signup or
                // a CEO (large-scale) signup — both go through the same admin
                // approval queue. Filtering on role === 'pharmacist' alone silently
                // dropped every pending (and approved) CEO from this page.
                const pharmacists = allUsers.filter(u => u.role === 'pharmacist' || u.role === 'ceo');
                const normalUsers = allUsers.filter(u => u.role === 'user');
                const pending = pharmacists.filter(p => !p.isApproved);
                const approved = pharmacists.filter(p => p.isApproved);

                // A branch request (a CEO asking to open a new branch + manager) is
                // a separate queue entirely (backend/models/BranchRequest.js) and
                // never becomes a User until an admin approves it, so it was
                // invisible here regardless of the User filter above.
                const pendingBranchRequests = branchRequests.filter(r => ['pending', 'resubmit_required'].includes(r.status));

                setStats({
                    totalUsers: normalUsers.length,
                    totalPharmacists: pharmacists.length,
                    pendingApprovals: pending.length + pendingBranchRequests.length,
                    approvedPharmacists: approved.length,
                    totalRevenue: 0, // TODO: wire up orders endpoint later
                    activeSubscriptions: approved.length,
                    subscriptionBreakdown: {
                        free: approved.filter(p => !p.subscriptionPlan || p.subscriptionPlan === 'free').length,
                        monthly: approved.filter(p => p.subscriptionPlan === 'monthly').length,
                        yearly: approved.filter(p => p.subscriptionPlan === 'yearly').length
                    },
                    recentActivity: approved
                        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                        .slice(0, 5)
                        .map(p => ({
                            date: p.createdAt,
                            description: `${p.pharmacyName || p.name} registered as pharmacist`
                        }))
                });
            } catch (err) {
                setError(err.message || 'Failed to load statistics');
            }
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
                        <p className="stat-number">Rs {stats?.totalRevenue?.toFixed(2) || '0.00'}</p>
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
                            <span className="plan-name">Monthly Plan</span>
                            <span className="plan-count">{stats?.subscriptionBreakdown?.monthly || 0}</span>
                        </div>
                        <div className="subscription-item">
                            <span className="plan-name">Yearly Plan</span>
                            <span className="plan-count">{stats?.subscriptionBreakdown?.yearly || 0}</span>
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
                            <div className="empty-state">
                                <div className="empty-icon">📋</div>
                                <h3>No Recent Activity</h3>
                                <p>Actions will appear here as they happen.</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default AdminStatistics;
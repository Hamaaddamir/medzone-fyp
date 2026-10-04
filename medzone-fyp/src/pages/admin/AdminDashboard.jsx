import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './AdminDashboard.css';
import './AdminPages.css';

function AdminDashboard() {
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
        fetchDashboardData();
    }, [user, navigate]);

    const fetchDashboardData = async () => {
        setLoading(true);
        setError('');
        try {
            // Fetch users, reviews, payments, and branch requests in parallel
            const [usersRes, reviewsRes, paymentsRes, branchRequestsRes, blockedRes] = await Promise.allSettled([
                api.get('/auth/users'),
                api.get('/reviews'),
                api.get('/admin/payments'),
                api.get('/branch-requests'),
                api.get('/admin/controlled-blocked'),
            ]);

            const allUsers = usersRes.status === 'fulfilled' ? (usersRes.value.data?.data || []) : [];
            const reviews = reviewsRes.status === 'fulfilled' ? (reviewsRes.value.data?.data || []) : [];
            const payments = paymentsRes.status === 'fulfilled' ? (paymentsRes.value.data?.data || []) : [];
            const branchRequests = branchRequestsRes.status === 'fulfilled' ? (branchRequestsRes.value.data?.data || []) : [];
            const controlledBlocked = blockedRes.status === 'fulfilled' ? (blockedRes.value.data?.data?.count || 0) : 0;

            // A "pharmacy" account is either an independent pharmacist signup or a
            // CEO (large-scale) signup — both go through the same admin approval
            // queue. Filtering on role === 'pharmacist' alone silently dropped
            // every pending (and approved) CEO from this page's stats.
            const pharmacists = allUsers.filter(u => u.role === 'pharmacist' || u.role === 'ceo');
            const normalUsers = allUsers.filter(u => u.role === 'user');
            const pending = pharmacists.filter(p => !p.isApproved);

            // A branch request (a CEO asking to open a new branch + manager) is a
            // separate queue entirely — backend/models/BranchRequest.js — and never
            // becomes a User until an admin approves it, so it was invisible here
            // no matter how the User filter above was written. 'resubmit_required'
            // still counts as pending: the admin asked for better documents, the
            // request hasn't been approved or rejected yet.
            const pendingBranchRequests = branchRequests.filter(r => ['pending', 'resubmit_required'].includes(r.status));

            // Total revenue from payment history — only completed payments count
            const totalRevenue = payments.reduce((sum, payment) => {
                return sum + (payment.paymentHistory?.reduce((total, p) => total + (p.status === 'completed' ? (p.amount || 0) : 0), 0) || 0);
            }, 0);

            // Platform rating from reviews
            const avgRating = reviews.length > 0
                ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
                : '0.0';

            // Build recent activity feed (last 5 actions)
            const activity = [];

            // Pharmacist registrations
            pharmacists
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .slice(0, 3)
                .forEach(p => {
                    activity.push({
                        id: `pharm-${p._id}`,
                        type: p.isApproved ? 'approved' : 'pending',
                        date: p.createdAt,
                        description: p.isApproved
                            ? `${p.pharmacyName || p.name} approved as pharmacy`
                            : `${p.pharmacyName || p.name} registered — pending approval`
                    });
                });

            // Branch requests — the same pending queue counted into
            // pendingApprovals below, surfaced here too so the two numbers agree.
            pendingBranchRequests
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .slice(0, 3)
                .forEach(r => {
                    activity.push({
                        id: `branch-${r._id}`,
                        type: 'pending',
                        date: r.createdAt,
                        description: `New branch request — ${r.branchName} (${r.ceoId?.name || 'CEO'}) awaiting approval`,
                    });
                });

            // New reviews
            reviews
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .slice(0, 3)
                .forEach(r => {
                    activity.push({
                        id: `review-${r._id}`,
                        type: 'review',
                        date: r.createdAt,
                        description: `New review added — ${r.rating}★ for ${r.pharmacyId?.pharmacyName || 'a pharmacy'}`
                    });
                });

            // Sort combined activity by date, take last 5
            const recentActivity = activity
                .sort((a, b) => new Date(b.date) - new Date(a.date))
                .slice(0, 5);

            setStats({
                totalUsers: normalUsers.length,
                totalPharmacies: pharmacists.length,
                pendingApprovals: pending.length + pendingBranchRequests.length,
                totalRevenue,
                controlledBlocked,
                platformRating: avgRating,
                reviewCount: reviews.length,
                recentActivity
            });
        } catch (err) {
            setError(err.message || 'Failed to load dashboard data');
        } finally {
            setLoading(false);
        }
    };


    if (loading) {
        return (
            <div className="admin-loading">
                <span className="loading-spinner"></span>
                Loading dashboard...
            </div>
        );
    }

    if (error) {
        return (
            <div className="admin-page">
                <div className="error-message">
                    <i className="bi bi-exclamation-triangle-fill"></i>
                    {error}
                </div>
            </div>
        );
    }

    return (
        <div className="admin-page">
            <div className="page-header admin-dashboard-header">
                <div>
                    <h1>Dashboard</h1>
                    <p>Platform overview for {user?.name || 'the MeDZone team'}</p>
                </div>
                <div className="page-header-actions">
                    <span className="admin-dashboard-date">
                        <i className="bi bi-calendar3"></i>
                        {new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                    </span>
                </div>
            </div>

            {/* Top Stats Row */}
            <div className="dashboard-stats-grid">
                <div className="dashboard-stat-card stat-blue">
                    <div className="stat-icon-circle">
                        <i className="bi bi-people-fill" style={{ color: '#2563eb' }}></i>
                    </div>
                    <div className="stat-info">
                        <h3>Total Users</h3>
                        <p className="stat-number">{stats?.totalUsers || 0}</p>
                        <span className="stat-label">Registered users</span>
                    </div>
                </div>

                <div className="dashboard-stat-card stat-green">
                    <div className="stat-icon-circle">
                        <i className="bi bi-hospital-fill" style={{ color: '#059669' }}></i>
                    </div>
                    <div className="stat-info">
                        <h3>Total Pharmacies</h3>
                        <p className="stat-number">{stats?.totalPharmacies || 0}</p>
                        <span className="stat-label">Registered pharmacies</span>
                    </div>
                </div>

                <div className="dashboard-stat-card stat-orange">
                    <div className="stat-icon-circle">
                        <i className="bi bi-hourglass-split" style={{ color: '#d97706' }}></i>
                    </div>
                    <div className="stat-info">
                        <h3>Pending Approvals</h3>
                        <p className="stat-number">
                            {stats?.pendingApprovals || 0}
                            {stats?.pendingApprovals > 0 && (
                                <span className="pending-badge">Action needed</span>
                            )}
                        </p>
                        <span className="stat-label">Awaiting review</span>
                    </div>
                </div>

                <div className="dashboard-stat-card stat-purple">
                    <div className="stat-icon-circle">
                        <i className="bi bi-cash-stack" style={{ color: '#7c3aed' }}></i>
                    </div>
                    <div className="stat-info">
                        <h3>Total Revenue</h3>
                        <p className="stat-number">Rs {(stats?.totalRevenue || 0).toFixed(2)}</p>
                        <span className="stat-label">All-time earnings</span>
                    </div>
                </div>

                <div className="dashboard-stat-card stat-gold">
                    <div className="stat-icon-circle">
                        <i className="bi bi-star-fill" style={{ color: '#ea580c' }}></i>
                    </div>
                    <div className="stat-info">
                        <h3>Platform Rating</h3>
                        <p className="stat-number">{stats?.platformRating || '0.0'}</p>
                        <span className="stat-label">{stats?.reviewCount || 0} reviews</span>
                    </div>
                </div>

                <div className="dashboard-stat-card stat-orange">
                    <div className="stat-icon-circle">
                        <i className="bi bi-shield-exclamation" style={{ color: '#b45309' }}></i>
                    </div>
                    <div className="stat-info">
                        <h3>Controlled Drug Attempts Blocked</h3>
                        <p className="stat-number">{stats?.controlledBlocked || 0}</p>
                        <span className="stat-label">
                            {stats?.controlledBlocked || 0} controlled drug purchase attempt{stats?.controlledBlocked === 1 ? '' : 's'} blocked this month
                        </span>
                    </div>
                </div>
            </div>

            {/* Recent Activity + Quick Actions */}
            <div className="dashboard-sections">
                <div className="dashboard-section">
                    <div className="section-header">
                        <div>
                            <h2>Recent Activity</h2>
                            <p>Latest actions across the platform</p>
                        </div>
                    </div>
                    <div className="activity-list">
                        {stats?.recentActivity && stats.recentActivity.length > 0 ? (
                            stats.recentActivity.map((activity) => (
                                <div key={activity.id} className={`activity-item activity-${activity.type}`}>
                                    <span className="activity-dot"></span>
                                    <div className="activity-content">
                                        <span className="activity-description">{activity.description}</span>
                                        <span className="activity-date">
                                            {new Date(activity.date).toLocaleDateString()} · {new Date(activity.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                    </div>
                                </div>
                            ))
                        ) : (
                            <div className="empty-state">
                                <div className="empty-icon"><i className="bi bi-clipboard2"></i></div>
                                <h3>No Recent Activity</h3>
                                <p>Actions will appear here as they happen.</p>
                            </div>
                        )}
                    </div>
                </div>

                <div className="dashboard-section">
                    <div className="section-header">
                        <div>
                            <h2>Quick Actions</h2>
                            <p>Common admin tasks</p>
                        </div>
                    </div>
                    <div className="quick-actions">
                        <Link to="/admin/pharmacies" className="btn-action btn-action-primary">
                            <span className="action-icon"><i className="bi bi-hospital-fill"></i></span>
                            Approve Pharmacies
                            <i className="bi bi-chevron-right action-arrow"></i>
                        </Link>
                        <Link to="/admin/reviews" className="btn-action btn-action-blue">
                            <span className="action-icon"><i className="bi bi-star-fill"></i></span>
                            View Reviews
                            <i className="bi bi-chevron-right action-arrow"></i>
                        </Link>
                        <Link to="/admin/users" className="btn-action btn-action-indigo">
                            <span className="action-icon"><i className="bi bi-people-fill"></i></span>
                            Manage Users
                            <i className="bi bi-chevron-right action-arrow"></i>
                        </Link>
                        <Link to="/admin/payments" className="btn-action btn-action-amber">
                            <span className="action-icon"><i className="bi bi-credit-card-2-front-fill"></i></span>
                            Track Payments
                            <i className="bi bi-chevron-right action-arrow"></i>
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default AdminDashboard;

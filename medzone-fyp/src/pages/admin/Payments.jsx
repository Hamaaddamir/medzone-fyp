import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api'; // 👈 CHANGED: use api directly instead of adminService
import './AdminPages.css';

function Payments() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [payments, setPayments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [filterPlan, setFilterPlan] = useState('all');

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/login');
            return;
        }
        fetchPayments();
    }, [user, navigate]);

    const fetchPayments = async () => {
        setLoading(true);
        setError('');
        try {
            // 👇 CHANGED: Try to fetch, but if endpoint doesn't exist, show empty state instead of error
            const response = await api.get('/admin/payments');
            setPayments(response.data?.data || []);
        } catch (err) {
            // If endpoint doesn't exist (404), just show empty state — don't crash
            if (err.response?.status === 404) {
                setPayments([]);
            } else {
                setError(err.message || 'Failed to load payments');
            }
        } finally {
            setLoading(false);
        }
    };

    const filteredPayments = payments.filter(payment => {
        const statusMatch = filterStatus === 'all' || payment.subscriptionStatus === filterStatus;
        const planMatch = filterPlan === 'all' || payment.subscriptionPlan === filterPlan;
        return statusMatch && planMatch;
    });

    const totalRevenue = payments.reduce((sum, payment) => {
        return sum + (payment.paymentHistory?.reduce((total, p) => total + (p.status === 'completed' ? (p.amount || 0) : 0), 0) || 0);
    }, 0);

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Payment Management</h1>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="stats-row">
                <div className="stat-card revenue centered">
                    <div className="stat-icon-circle icon-amber"><i className="bi bi-cash-stack"></i></div>
                    <h3>Total Revenue</h3>
                    <p className="stat-number">Rs {totalRevenue.toFixed(2)}</p>
                </div>
                <div className="stat-card success centered">
                    <div className="stat-icon-circle icon-green"><i className="bi bi-check-circle"></i></div>
                    <h3>Active Subscriptions</h3>
                    <p className="stat-number">
                        {payments.filter(p => p.subscriptionStatus === 'active').length}
                    </p>
                </div>
                <div className="stat-card primary centered">
                    <div className="stat-icon-circle icon-blue"><i className="bi bi-shop"></i></div>
                    <h3>Total Pharmacies</h3>
                    <p className="stat-number">{payments.length}</p>
                </div>
            </div>

            <div className="filter-bar">
                <div className="filter-group">
                    <label>Status:</label>
                    <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                        <option value="all">All</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        <option value="expired">Expired</option>
                        <option value="pending">Pending</option>
                    </select>
                </div>
                <div className="filter-group">
                    <label>Plan:</label>
                    <select value={filterPlan} onChange={(e) => setFilterPlan(e.target.value)}>
                        <option value="all">All</option>
                        <option value="free">Free</option>
                        <option value="monthly">Monthly</option>
                        <option value="yearly">Yearly</option>
                    </select>
                </div>
            </div>

            <div className="admin-content">
                <div className="payment-list">
                    <h2>Subscription Details ({filteredPayments.length})</h2>
                    {filteredPayments.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px', color: '#9ca3af' }}>
                            <div style={{ fontSize: '3rem', marginBottom: '16px' }}>💳</div>
                            <h3 style={{ color: '#374151', marginBottom: '8px' }}>No Payment Records Found</h3>
                            <p>Payment tracking will appear here once pharmacies start subscribing.</p>
                        </div>
                    ) : (
                        <div className="table-container">
                            <table className="payment-table">
                                <thead>
                                    <tr>
                                        <th><i className="bi bi-shop"></i> Pharmacy</th>
                                        <th><i className="bi bi-envelope"></i> Email</th>
                                        <th><i className="bi bi-tag"></i> Plan</th>
                                        <th><i className="bi bi-check-circle"></i> Status</th>
                                        <th><i className="bi bi-calendar"></i> Start Date</th>
                                        <th><i className="bi bi-calendar"></i> End Date</th>
                                        <th><i className="bi bi-cash"></i> Total Paid</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredPayments.map((payment) => (
                                        <tr key={payment._id}>
                                            <td>{payment.pharmacyName || payment.name}</td>
                                            <td>{payment.email}</td>
                                            <td>
                                                <span className={`plan-badge ${payment.subscriptionPlan || 'free'}`}>
                                                    {payment.subscriptionPlan || 'Free'}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={`badge ${payment.subscriptionStatus || 'pending'}`}>
                                                    {payment.subscriptionStatus || 'Pending'}
                                                </span>
                                            </td>
                                            <td>
                                                {payment.subscriptionStartDate
                                                    ? new Date(payment.subscriptionStartDate).toLocaleDateString()
                                                    : '-'}
                                            </td>
                                            <td>
                                                {payment.subscriptionEndDate
                                                    ? new Date(payment.subscriptionEndDate).toLocaleDateString()
                                                    : '-'}
                                            </td>
                                            <td>
                                                Rs {(payment.paymentHistory?.reduce((sum, p) => sum + (p.status === 'completed' ? (p.amount || 0) : 0), 0) || 0).toFixed(2)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default Payments;
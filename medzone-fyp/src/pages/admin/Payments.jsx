import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './AdminPages.css';

// Total of the completed rows in one pharmacy's payment history. Pending and
// failed attempts are deliberately excluded — this is money actually received.
const paidTotal = (payment) =>
    payment.paymentHistory?.reduce((sum, p) => sum + (p.status === 'completed' ? (p.amount || 0) : 0), 0) || 0;

const money = (value) =>
    `Rs ${Number(value || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatDate = (value) =>
    value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

function Payments() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [payments, setPayments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [filterPlan, setFilterPlan] = useState('all');
    const [search, setSearch] = useState('');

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

    const filteredPayments = useMemo(() => {
        const q = search.trim().toLowerCase();
        return payments.filter((payment) => {
            const statusMatch = filterStatus === 'all' || payment.subscriptionStatus === filterStatus;
            const planMatch = filterPlan === 'all' || payment.subscriptionPlan === filterPlan;
            const searchMatch =
                !q ||
                payment.pharmacyName?.toLowerCase().includes(q) ||
                payment.name?.toLowerCase().includes(q) ||
                payment.email?.toLowerCase().includes(q);
            return statusMatch && planMatch && searchMatch;
        });
    }, [payments, filterStatus, filterPlan, search]);

    const totalRevenue = useMemo(
        () => payments.reduce((sum, payment) => sum + paidTotal(payment), 0),
        [payments]
    );

    const filteredRevenue = useMemo(
        () => filteredPayments.reduce((sum, payment) => sum + paidTotal(payment), 0),
        [filteredPayments]
    );

    const hasFilters = filterStatus !== 'all' || filterPlan !== 'all' || search.trim() !== '';

    const clearFilters = () => {
        setFilterStatus('all');
        setFilterPlan('all');
        setSearch('');
    };

    if (loading) {
        return (
            <div className="admin-loading">
                <span className="loading-spinner"></span>
                Loading payments...
            </div>
        );
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <div>
                    <h1>Payment Management</h1>
                    <p>Subscription revenue and plan status across every pharmacy</p>
                </div>
                <div className="page-header-actions">
                    <button type="button" className="btn-ghost" onClick={fetchPayments}>
                        <i className="bi bi-arrow-clockwise"></i> Refresh
                    </button>
                </div>
            </div>

            {error && (
                <div className="error-message">
                    <i className="bi bi-exclamation-triangle-fill"></i>
                    {error}
                </div>
            )}

            <div className="stats-row">
                <div className="stat-card revenue with-icon">
                    <div className="stat-icon-circle icon-amber"><i className="bi bi-cash-stack"></i></div>
                    <div className="stat-info">
                        <h3>Total Revenue</h3>
                        <p className="stat-number">{money(totalRevenue)}</p>
                        <span className="stat-label">Completed payments only</span>
                    </div>
                </div>
                <div className="stat-card success with-icon">
                    <div className="stat-icon-circle icon-green"><i className="bi bi-check-circle-fill"></i></div>
                    <div className="stat-info">
                        <h3>Active Subscriptions</h3>
                        <p className="stat-number">{payments.filter((p) => p.subscriptionStatus === 'active').length}</p>
                        <span className="stat-label">Currently paying</span>
                    </div>
                </div>
                <div className="stat-card primary with-icon">
                    <div className="stat-icon-circle icon-blue"><i className="bi bi-shop"></i></div>
                    <div className="stat-info">
                        <h3>Total Pharmacies</h3>
                        <p className="stat-number">{payments.length}</p>
                        <span className="stat-label">On a plan</span>
                    </div>
                </div>
                <div className="stat-card warning with-icon">
                    <div className="stat-icon-circle icon-red"><i className="bi bi-exclamation-circle-fill"></i></div>
                    <div className="stat-info">
                        <h3>Expired</h3>
                        <p className="stat-number">{payments.filter((p) => p.subscriptionStatus === 'expired').length}</p>
                        <span className="stat-label">Needs renewal</span>
                    </div>
                </div>
            </div>

            {/* Search + filters */}
            <div className="admin-toolbar">
                <div className="search-wrapper">
                    <i className="bi bi-search"></i>
                    <input
                        type="text"
                        className="search-input"
                        placeholder="Search pharmacy or email..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                <div className="filter-group">
                    <label htmlFor="paymentStatusFilter">Status</label>
                    <select
                        id="paymentStatusFilter"
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                    >
                        <option value="all">All</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        <option value="expired">Expired</option>
                        <option value="pending">Pending</option>
                    </select>
                </div>
                <div className="filter-group">
                    <label htmlFor="paymentPlanFilter">Plan</label>
                    <select
                        id="paymentPlanFilter"
                        value={filterPlan}
                        onChange={(e) => setFilterPlan(e.target.value)}
                    >
                        <option value="all">All</option>
                        <option value="free">Free</option>
                        <option value="monthly">Monthly</option>
                        <option value="yearly">Yearly</option>
                    </select>
                </div>
                {hasFilters && (
                    <button type="button" className="btn-ghost" onClick={clearFilters}>
                        <i className="bi bi-x-circle"></i> Clear
                    </button>
                )}
            </div>

            <div className="admin-card">
                <div className="admin-card-head">
                    <div>
                        <h2>
                            <i className="bi bi-receipt"></i>
                            Subscription Records
                            <span className="count-pill">{filteredPayments.length}</span>
                        </h2>
                        {hasFilters && <p>Showing {money(filteredRevenue)} of {money(totalRevenue)} total revenue</p>}
                    </div>
                </div>

                {filteredPayments.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-icon"><i className="bi bi-credit-card-2-front"></i></div>
                        <h3>No payment records found</h3>
                        <p>
                            {hasFilters
                                ? 'No pharmacy matches the current filters.'
                                : 'Payment tracking will appear here once pharmacies start subscribing.'}
                        </p>
                    </div>
                ) : (
                    <>
                        {/* Desktop table */}
                        <div className="table-container desktop-only">
                            <table className="payment-table">
                                <thead>
                                    <tr>
                                        <th><i className="bi bi-shop"></i> Pharmacy</th>
                                        <th><i className="bi bi-tag"></i> Plan</th>
                                        <th><i className="bi bi-check-circle"></i> Status</th>
                                        <th><i className="bi bi-calendar-event"></i> Start</th>
                                        <th><i className="bi bi-calendar-check"></i> End</th>
                                        <th><i className="bi bi-cash"></i> Total Paid</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredPayments.map((payment) => (
                                        <tr key={payment._id}>
                                            <td>
                                                <div className="cell-identity-text">
                                                    <div className="cell-identity-name">
                                                        {payment.pharmacyName || payment.name}
                                                    </div>
                                                    <div className="cell-identity-sub">{payment.email}</div>
                                                </div>
                                            </td>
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
                                            <td>{formatDate(payment.subscriptionStartDate)}</td>
                                            <td>{formatDate(payment.subscriptionEndDate)}</td>
                                            <td className="cell-amount">{money(paidTotal(payment))}</td>
                                        </tr>
                                    ))}
                                </tbody>
                                <tfoot>
                                    <tr>
                                        <td colSpan={5}>Total ({filteredPayments.length} pharmacies)</td>
                                        <td className="cell-amount">{money(filteredRevenue)}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>

                        {/* Mobile stacked cards */}
                        <div className="mobile-records admin-card-body">
                            {filteredPayments.map((payment) => (
                                <div className="mobile-record" key={payment._id}>
                                    <div className="mobile-record-head">
                                        <div>
                                            <div className="mobile-record-title">
                                                {payment.pharmacyName || payment.name}
                                            </div>
                                            <div className="mobile-record-sub">{payment.email}</div>
                                        </div>
                                        <span className={`badge ${payment.subscriptionStatus || 'pending'}`}>
                                            {payment.subscriptionStatus || 'Pending'}
                                        </span>
                                    </div>
                                    <div className="mobile-record-rows">
                                        <div className="mobile-record-row">
                                            <span className="label">Plan</span>
                                            <span className={`plan-badge ${payment.subscriptionPlan || 'free'}`}>
                                                {payment.subscriptionPlan || 'Free'}
                                            </span>
                                        </div>
                                        <div className="mobile-record-row">
                                            <span className="label">Start</span>
                                            <span className="value">{formatDate(payment.subscriptionStartDate)}</span>
                                        </div>
                                        <div className="mobile-record-row">
                                            <span className="label">End</span>
                                            <span className="value">{formatDate(payment.subscriptionEndDate)}</span>
                                        </div>
                                        <div className="mobile-record-row">
                                            <span className="label">Total paid</span>
                                            <span className="value cell-amount">{money(paidTotal(payment))}</span>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

export default Payments;

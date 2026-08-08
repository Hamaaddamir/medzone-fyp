import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import billingService from '../services/billing.service';
import "./pharmacist.css";

const Billing = () => {
    const navigate = useNavigate();
    const [billingInfo, setBillingInfo] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');

    const fetchBillingInfo = useCallback(async () => {
        try {
            const data = await billingService.getBillingInfo();
            setBillingInfo(data);
            setError('');
        } catch (err) {
            setError('Failed to load billing information');
            console.error(err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        fetchBillingInfo();
    }, [fetchBillingInfo]);

    const handleRefresh = () => {
        setRefreshing(true);
        fetchBillingInfo();
    };

    if (loading) {
        return (
            <div className="pharmacist-container">
                <div className="skeleton-grid">
                    {[1, 2].map((i) => (
                        <div className="skeleton-card" key={i}>
                            <div className="skeleton-title"></div>
                            <div className="skeleton-line short"></div>
                            <div className="skeleton-line medium"></div>
                            <div className="skeleton-line long"></div>
                        </div>
                    ))}
                </div>
                <div className="skeleton-card" style={{ padding: '24px'}} ></div>
        </div>
        );
    }

    const isActive = billingInfo?.subscriptionStatus === 'active';
    const planName = billingInfo?.subscriptionPlan === 'premium' ? 'Annual' : 'Basic Monthly';
    const expiryDate = billingInfo?.subscriptionExpiry || billingInfo?.expiryDate;

    // Build payment history — prefer server data, else derive from active subscription
    const paymentHistory = (billingInfo?.paymentHistory && billingInfo.paymentHistory.length > 0)
        ? billingInfo.paymentHistory
        : (isActive
            ? [{
                date: new Date().toISOString(),
                description: `${planName} Subscription`,
                amount: billingInfo?.subscriptionPlan === 'premium' ? 25000 : 1000,
                status: 'Paid',
            }]
            : []);

    return (
        <>

            <div className="pharmacist-container">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h2 style={{ margin: 0 }}>Billing & Subscription</h2>
                    <button
                        className="btn-secondary"
                        onClick={handleRefresh}
                        disabled={refreshing}
                    >
                        {refreshing ? 'Refreshing...' : '🔄 Refresh'}
                    </button>
                </div>

                <div className="billing-grid">
                    {/* Current Plan Card */}
                    <div className="billing-card current-plan">
                        <h3>Current Plan</h3>
                        {isActive ? (
                            <>
                                <div className="plan-name">{planName}</div>
                                <div className="plan-status">
                                    Status: <span className="status-active">Active</span>
                                </div>
                                <div className="plan-expiry">
                                    Expires on: {expiryDate ? new Date(expiryDate).toLocaleDateString() : 'Never'}
                                </div>
                                <div style={{ marginTop: '12px' }}>
                                    <span className="badge status-completed">✓ Subscribed</span>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="plan-name">Free</div>
                                <div className="plan-status">
                                    Status: <span className="status-none">Inactive</span>
                                </div>
                                <div className="plan-expiry">
                                    Expires on: Never
                                </div>
                            </>
                        )}
                        <button className="btn-primary" style={{ marginTop: '20px' }} onClick={() => navigate('/pharmacist/subscription')}>Upgrade Plan</button>
                    </div>

                    {/* Subscribe Now — redirects to subscription plans (Stripe Checkout) */}
                    <div className="billing-card payment-method">
                        <h3>Payment Method</h3>
                        <p>No payment method saved. Subscribe to a plan to get started.</p>
                        <button className="btn-secondary" onClick={() => navigate('/pharmacist/subscription')}>Subscribe Now</button>
                    </div>
                </div>

                {/* Payment History */}
                <div className="payment-history-section">
                    <h3>Payment History</h3>
                    <div className="table-container">
                        <table className="pharmacist-table">
                            <thead>
                                <tr>
                                    <th>Date</th>
                                    <th>Description</th>
                                    <th>Amount</th>
                                    <th>Status</th>
                                    <th>Invoice</th>
                                </tr>
                            </thead>
                            <tbody>
                                {paymentHistory.length > 0 ? (
                                    paymentHistory.map((payment, index) => (
                                        <tr key={index}>
                                            <td>{new Date(payment.date).toLocaleDateString()}</td>
                                            <td>{payment.description}</td>
                                            <td>Rs. {payment.amount.toLocaleString()}</td>
                                            <td><span className={`badge status-${payment.status.toLowerCase()}`}>{payment.status}</span></td>
                                            <td><button className="btn-text">Download</button></td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td colSpan="5" className="text-center">No payment history found</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </>
    );
};

export default Billing;
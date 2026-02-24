import { useState, useEffect } from 'react';
import billingService from '../services/billing.service';
import "./pharmacist.css";

const Billing = () => {
    const [billingInfo, setBillingInfo] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        const fetchBillingInfo = async () => {
            try {
                const data = await billingService.getBillingInfo();
                setBillingInfo(data);
            } catch (err) {
                setError('Failed to load billing information');
                console.error(err);
            } finally {
                setLoading(false);
            }
        };

        fetchBillingInfo();
    }, []);

    if (loading) return <div className="pharmacist-container">Loading...</div>;
    if (error) return <div className="pharmacist-container error-message">{error}</div>;

    return (
        <>

            <div className="pharmacist-container">
                <h2>Billing & Subscription</h2>

                <div className="billing-grid">
                    {/* Current Plan Card */}
                    <div className="billing-card current-plan">
                        <h3>Current Plan</h3>
                        <div className="plan-name">{billingInfo?.subscriptionPlan || 'Free'}</div>
                        <div className="plan-status">
                            Status: <span className={`status-${billingInfo?.subscriptionStatus?.toLowerCase()}`}>
                                {billingInfo?.subscriptionStatus || 'Active'}
                            </span>
                        </div>
                        <div className="plan-expiry">
                            Expires on: {billingInfo?.expiryDate ? new Date(billingInfo.expiryDate).toLocaleDateString() : 'Never'}
                        </div>
                        <button className="btn-primary" style={{ marginTop: '20px' }}>Upgrade Plan</button>
                    </div>

                    {/* Payment Method Placeholder */}
                    <div className="billing-card payment-method">
                        <h3>Payment Method</h3>
                        <p>No payment method saved.</p>
                        <button className="btn-secondary">Add Payment Method</button>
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
                                {billingInfo?.paymentHistory && billingInfo.paymentHistory.length > 0 ? (
                                    billingInfo.paymentHistory.map((payment, index) => (
                                        <tr key={index}>
                                            <td>{new Date(payment.date).toLocaleDateString()}</td>
                                            <td>{payment.description}</td>
                                            <td>Rs. {payment.amount}</td>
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

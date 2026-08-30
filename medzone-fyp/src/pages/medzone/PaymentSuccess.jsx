import { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import './payment.css';

const PaymentSuccess = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const sessionId = searchParams.get('session_id');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');

  const isPharmacist = user?.role === 'pharmacist';
  const isAdmin = user?.role === 'admin';
  const isCeo = user?.role === 'ceo';

  const getHomePath = () => {
    if (isPharmacist) return '/pharmacist/dashboard';
    if (isCeo) return '/ceo/dashboard';
    if (isAdmin) return '/admin/dashboard';
    // The customer home is registered at '/medzone' in App.jsx — there is no
    // '/medzone/home' route, so that path falls through to the '*' NotFound.
    return '/medzone';
  };

  const getPrimaryLabel = () => {
    if (isPharmacist || isCeo || isAdmin) return 'Go to Dashboard';
    return 'Go to Home';
  };

  useEffect(() => {
    const checkStatus = async () => {
      if (!sessionId) {
        setError('Missing session ID.');
        setLoading(false);
        return;
      }

      try {
        const res = await api.get('/payments/session-status', {
          params: { session_id: sessionId },
        });
        setStatus(res.data);
        // Refresh the in-memory user so subscription fields (isSubscribed,
        // subscriptionExpiry) reflect what the webhook just wrote to the DB.
        await refreshUser();
      } catch (err) {
        console.error(err);
        setError(err.response?.data?.message || 'Could not verify payment status.');
      } finally {
        setLoading(false);
      }
    };

    checkStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  if (loading) {
    return (
      <div className="billing-page">
        <div style={{ textAlign: 'center' }}>
          <div style={{ marginBottom: '16px' }}>
            <div style={{ width: '48px', height: '48px', border: '4px solid #e5e7eb', borderTopColor: '#10b981', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto' }} />
          </div>
          <p style={{ color: '#6b7280' }}>Verifying payment…</p>
        </div>
      </div>
    );
  }

  const isPaid = status?.status === 'paid' || status?.status === 'complete' || status?.status === 'no_payment_required';

  // Show Track Order button ONLY for customer medicine orders (not pharmacist)
  const showTrackOrder = status?.mode === 'payment' && !isPharmacist;

  // Format expiry date for pharmacist subscription summary
  const formatExpiry = (dateStr) => {
    if (!dateStr) return '—';
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('en-PK', { year: 'numeric', month: 'long', day: 'numeric' });
  };

  // Format plan name for display
  const formatPlanName = (plan) => {
    if (!plan) return '—';
    if (plan === 'premium') return 'Annual';
    if (plan === 'basic') return 'Basic Monthly';
    return plan.charAt(0).toUpperCase() + plan.slice(1);
  };

  return (
    <div className="billing-page">
      <div className="success-card">
        {error ? (
          <>
            <div style={{ fontSize: '56px', marginBottom: '16px' }}>❌</div>
            <h2 style={{ margin: '0 0 8px', color: '#991b1b' }}>Payment Verification Failed</h2>
            <p style={{ color: '#6b7280', marginBottom: '24px' }}>{error}</p>
            <button className="payment-btn-primary" onClick={() => navigate(getHomePath())}>
              {getPrimaryLabel()}
            </button>
          </>
        ) : isPaid ? (
          <>
            <div style={{ fontSize: '56px', marginBottom: '16px' }}>✅</div>
            <h2 style={{ margin: '0 0 8px', color: '#059669' }}>
              {isPharmacist ? 'Subscription Activated!' : 'Payment Successful!'}
            </h2>
            <p style={{ color: '#6b7280', marginBottom: '24px' }}>
              {isPharmacist
                ? 'Your pharmacy subscription is now active.'
                : status?.mode === 'subscription'
                  ? 'Your subscription has been activated.'
                  : 'Thank you for your purchase! Your order is being processed.'}
            </p>
            <div style={{ background: '#f3f4f6', borderRadius: '8px', padding: '16px', marginBottom: '24px', textAlign: 'left' }}>
              {isPharmacist ? (
                <>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Subscription Summary</strong>
                  </p>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Plan:</strong> {formatPlanName(user?.subscriptionPlan)}
                  </p>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Amount:</strong> Rs {(status?.amount_total / 100).toLocaleString('en-PK')}
                  </p>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Status:</strong> <span style={{ color: '#059669' }}>Active</span>
                  </p>
                  <p style={{ margin: '0', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Expires:</strong> {formatExpiry(user?.subscriptionExpiry)}
                  </p>
                </>
              ) : (
                <>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Order Summary</strong>
                  </p>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Amount:</strong> Rs {(status?.amount_total / 100).toLocaleString('en-PK')}
                  </p>
                  <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                    <strong>Email:</strong> {status?.customer_email || '—'}
                  </p>
                  {showTrackOrder && (
                    <p style={{ margin: '0', fontSize: '0.9rem', color: '#374151' }}>
                      <strong>Order:</strong> Your medicine order has been paid and is being processed by the pharmacy.
                    </p>
                  )}
                </>
              )}
            </div>
            <button className="payment-btn-primary" onClick={() => navigate(getHomePath())}>
              {getPrimaryLabel()}
            </button>
            {showTrackOrder && (
              <button className="payment-btn-secondary" onClick={() => navigate('/medzone/track-order')}>
                Track Order
              </button>
            )}
          </>
        ) : (
          <>
            <div style={{ fontSize: '56px', marginBottom: '16px' }}>⏳</div>
            <h2 style={{ margin: '0 0 8px', color: '#92400e' }}>Payment Pending or Failed</h2>
            <p style={{ color: '#6b7280', marginBottom: '24px' }}>Your payment was not completed. You can try again or go back to browsing.</p>
            <button
              className="payment-btn-primary"
              onClick={() => navigate(getHomePath())}
              style={{ marginBottom: '10px' }}
            >
              {getPrimaryLabel()}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default PaymentSuccess;
import { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import api from '../../services/api';

const PaymentSuccess = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const sessionId = searchParams.get('session_id');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');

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
      } catch (err) {
        console.error(err);
        setError(err.response?.data?.message || 'Could not verify payment status.');
      } finally {
        setLoading(false);
      }
    };

    checkStatus();
  }, [sessionId]);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', backgroundColor: '#f9fafb' }}>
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

  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', backgroundColor: '#f9fafb', padding: '20px' }}>
      <div style={{ maxWidth: '480px', width: '100%', background: '#fff', borderRadius: '16px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)', padding: '40px', textAlign: 'center' }}>
        {error ? (
          <>
            <div style={{ fontSize: '56px', marginBottom: '16px' }}>❌</div>
            <h2 style={{ margin: '0 0 8px', color: '#991b1b' }}>Payment Verification Failed</h2>
            <p style={{ color: '#6b7280', marginBottom: '24px' }}>{error}</p>
            <button
              onClick={() => navigate('/medzone')}
              style={{ background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', marginRight: '8px' }}
            >
              Go Home
            </button>
          </>
        ) : isPaid ? (
          <>
            <div style={{ fontSize: '56px', marginBottom: '16px' }}>✅</div>
            <h2 style={{ margin: '0 0 8px', color: '#059669' }}>Payment Successful!</h2>
            <p style={{ color: '#6b7280', marginBottom: '24px' }}>
              {status?.mode === 'subscription'
                ? 'Your subscription has been activated.'
                : 'Thank you for your purchase! Your order is being processed.'}
            </p>
            <div style={{ background: '#f3f4f6', borderRadius: '8px', padding: '16px', marginBottom: '24px', textAlign: 'left' }}>
              <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                <strong>Order Summary</strong>
              </p>
              <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                <strong>Amount:</strong> Rs {(status?.amount_total / 100).toLocaleString('en-PK')}
              </p>
              <p style={{ margin: '0 0 8px', fontSize: '0.9rem', color: '#374151' }}>
                <strong>Email:</strong> {status?.customer_email || '—'}
              </p>
              {status?.mode === 'payment' && (
                <p style={{ margin: '0', fontSize: '0.9rem', color: '#374151' }}>
                  <strong>Order:</strong> Your medicine order has been paid and is being processed by the pharmacy.
                </p>
              )}
            </div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                onClick={() => navigate('/medzone')}
                style={{ background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
              >
                Go Home
              </button>
              {status?.mode === 'subscription' && (
                <button
                  onClick={() => navigate('/pharmacist/dashboard')}
                  style={{ background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
                >
                  Back to Dashboard
                </button>
              )}
              {status?.mode === 'payment' && (
                <button
                  onClick={() => navigate('/medzone/track-order')}
                  style={{ background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
                >
                  Track Order
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div style={{ fontSize: '56px', marginBottom: '16px' }}>⏳</div>
            <h2 style={{ margin: '0 0 8px', color: '#92400e' }}>Payment Pending or Failed</h2>
            <p style={{ color: '#6b7280', marginBottom: '24px' }}>Your payment was not completed. You can try again or go back to browsing.</p>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                onClick={() => navigate('/medzone/medicines')}
                style={{ background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
              >
                Retry
              </button>
              <button
                onClick={() => navigate('/medzone')}
                style={{ background: '#6b7280', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
              >
                Back to Home
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default PaymentSuccess;
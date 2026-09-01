import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import './payment.css';

const ROLE_HOME = {
  user: '/medzone',
  pharmacist: '/pharmacist/dashboard',
  ceo: '/ceo/dashboard',
  cashier: '/cashier',
  admin: '/admin/dashboard',
};

const ROLE_SUBSCRIPTION = {
  pharmacist: '/pharmacist/subscription',
  ceo: '/ceo/subscription',
};

const PaymentCancelled = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  // The backend stamps ?role= onto cancel_url, so the role is known even
  // before AuthContext's /auth/me round-trip resolves on a fresh page load.
  // Auth context wins once it's loaded — the query param only covers that gap.
  const role = user?.role || searchParams.get('role') || 'user';
  const isCustomer = role === 'user';
  const homePath = ROLE_HOME[role] || '/medzone';

  const handleTryAgain = () => {
    const subscriptionPath = ROLE_SUBSCRIPTION[role];
    if (subscriptionPath) {
      navigate(subscriptionPath);
      return;
    }
    // Customers were mid-checkout, not mid-subscription — send them back to
    // wherever that was rather than a fixed page.
    navigate(-1);
  };

  return (
    <div className="billing-page">
      <div className="success-card">
        <div style={{ fontSize: '56px', marginBottom: '16px' }}>❌</div>
        <h2 style={{ margin: '0 0 8px', color: '#92400e' }}>Payment Cancelled</h2>
        <p style={{ color: '#6b7280', marginBottom: '24px' }}>
          Your payment was not completed. No charges were made. You can try again whenever you're ready.
        </p>
        <button className="payment-btn-primary" onClick={handleTryAgain}>
          Try Again
        </button>
        <button
          className="payment-btn-secondary"
          style={{ background: '#e5e7eb', color: '#374151' }}
          onClick={() => navigate(homePath)}
        >
          {isCustomer ? 'Go to Home' : 'Go to Dashboard'}
        </button>
      </div>
    </div>
  );
};

export default PaymentCancelled;

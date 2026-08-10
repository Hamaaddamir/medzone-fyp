import { useNavigate } from 'react-router-dom';
import './payment.css';

const PaymentCancelled = () => {
  const navigate = useNavigate();

  return (
    <div className="billing-page">
      <div className="success-card">
        <div style={{ fontSize: '56px', marginBottom: '16px' }}>❌</div>
        <h2 style={{ margin: '0 0 8px', color: '#92400e' }}>Payment Cancelled</h2>
        <p style={{ color: '#6b7280', marginBottom: '24px' }}>
          Your payment was not completed. No charges were made. You can try again whenever you're ready.
        </p>
        <button className="payment-btn-primary" onClick={() => navigate(-1)}>
          Try Again
        </button>
        <button
          className="payment-btn-secondary"
          style={{ background: '#e5e7eb', color: '#374151' }}
          onClick={() => navigate('/medzone')}
        >
          Go Home
        </button>
      </div>
    </div>
  );
};

export default PaymentCancelled;
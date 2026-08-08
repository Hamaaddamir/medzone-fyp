import { useNavigate } from 'react-router-dom';

const PaymentCancelled = () => {
  const navigate = useNavigate();

  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', backgroundColor: '#f9fafb', padding: '20px' }}>
      <div style={{ maxWidth: '480px', width: '100%', background: '#fff', borderRadius: '16px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)', padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '56px', marginBottom: '16px' }}>❌</div>
        <h2 style={{ margin: '0 0 8px', color: '#92400e' }}>Payment Cancelled</h2>
        <p style={{ color: '#6b7280', marginBottom: '24px' }}>
          Your payment was not completed. No charges were made. You can try again whenever you're ready.
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={() => navigate(-1)}
            style={{ background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
          >
            Try Again
          </button>
          <button
            onClick={() => navigate('/medzone')}
            style={{ background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '1rem', cursor: 'pointer', flex: '1', minWidth: '140px' }}
          >
            Go Home
          </button>
        </div>
      </div>
    </div>
  );
};

export default PaymentCancelled;
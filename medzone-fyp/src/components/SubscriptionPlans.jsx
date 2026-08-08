import { useState, useEffect } from 'react';
import api from '../services/api';
import PaymentButton from './PaymentButton';

const SubscriptionPlans = () => {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const fetchPlans = async () => {
      try {
        const res = await api.get('/payments/plans');
        setPlans(res.data.data || []);
      } catch (err) {
        console.error(err);
        setError('Failed to load plans. Please try again.');
      } finally {
        setLoading(false);
      }
    };
    fetchPlans();
  }, []);

  return (
    <div style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', padding: '24px', minHeight: '100vh', backgroundColor: '#f9fafb' }}>
      <div style={{ maxWidth: '900px', margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '32px' }}>
          <h1 style={{ fontSize: '1.8rem', fontWeight: 700, color: '#111827', margin: '0 0 8px' }}>
            💊 Subscription Plans
          </h1>
          <p style={{ color: '#6b7280', fontSize: '1rem', margin: 0 }}>
            Choose a plan that fits your pharmacy's needs. Cancel anytime.
          </p>
        </div>

        {loading && (
          <div style={{ textAlign: 'center', color: '#6b7280', padding: '40px' }}>Loading plans…</div>
        )}

        {!loading && error && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '16px', textAlign: 'center' }}>
            {error}
          </div>
        )}

        {!loading && !error && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '24px' }}>
            {plans.map((plan) => {
              const isAnnual = plan.id === 'annual';
              return (
                <div
                  key={plan.id}
                  style={{
                    background: '#fff',
                    borderRadius: '16px',
                    boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
                    padding: '24px',
                    position: 'relative',
                    border: isAnnual ? '2px solid #10b981' : '1px solid #e5e7eb',
                  }}
                >
                  {isAnnual && (
                    <div style={{
                      position: 'absolute',
                      top: '-12px',
                      right: '16px',
                      background: '#10b981',
                      color: '#fff',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      padding: '4px 12px',
                      borderRadius: '999px',
                    }}>
                      ⭐ BEST VALUE
                    </div>
                  )}

                  <h2 style={{ fontSize: '1.3rem', fontWeight: 700, color: '#111827', margin: '0 0 4px' }}>
                    {plan.name}
                  </h2>
                  <p style={{ color: '#6b7280', fontSize: '0.9rem', margin: '0 0 16px' }}>
                    {plan.description}
                  </p>

                  <div style={{ fontSize: '2rem', fontWeight: 700, color: '#059669', marginBottom: '16px' }}>
                    Rs {plan.price.toLocaleString()}
                    <span style={{ fontSize: '0.9rem', fontWeight: 400, color: '#6b7280' }}>
                      {plan.id === 'annual' ? ' / year' : ' / month'}
                    </span>
                  </div>

                  <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 24px' }}>
                    {plan.features.map((feature, i) => (
                      <li key={i} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0', color: '#374151', fontSize: '0.9rem' }}>
                        <span style={{ color: '#10b981' }}>✓</span>
                        {feature}
                      </li>
                    ))}
                  </ul>

                  <PaymentButton
                    mode="subscription"
                    priceId={plan.priceId}
                    label={`Subscribe to ${plan.name}`}
                    style={{
                      width: '100%',
                      background: isAnnual ? '#10b981' : '#059669',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '8px',
                      padding: '12px 16px',
                      fontSize: '1rem',
                      fontWeight: 600,
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}

        <div style={{ textAlign: 'center', marginTop: '32px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '16px' }}>
          <p style={{ margin: '0 0 8px', color: '#1e40af', fontSize: '0.9rem', fontWeight: 600 }}>
            💳 Test Payment — Use this card:
          </p>
          <p style={{ margin: 0, color: '#374151', fontSize: '0.85rem' }}>
            Card: <strong>4242 4242 4242 4242</strong> · Expiry: <strong>12/30</strong> · CVC: <strong>123</strong>
          </p>
        </div>
      </div>
    </div>
  );
};

export default SubscriptionPlans;
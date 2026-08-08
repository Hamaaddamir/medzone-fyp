import { useState } from 'react';
import api from '../services/api';

const PaymentButton = ({ mode = 'order', items, priceId, label, style }) => {
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    if (loading) return;
    setLoading(true);

    try {
      let response;

      if (mode === 'subscription') {
        response = await api.post('/payments/create-subscription', { priceId });
      } else {
        // Default: order checkout session
        response = await api.post('/payments/create-checkout-session', { items });
      }

      const data = response.data;

      if (data.success && data.url) {
        // Redirect to Stripe Checkout
        window.location.href = data.url;
      } else {
        alert('Failed to start payment. Please try again.');
      }
    } catch (error) {
      console.error('Payment error:', error);
      alert(error.response?.data?.message || 'Payment failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={loading}
      style={{
        ...style,
        opacity: loading ? 0.7 : 1,
        cursor: loading ? 'not-allowed' : 'pointer',
      }}
    >
      {loading ? 'Processing…' : label || 'Pay Now'}
    </button>
  );
};

export default PaymentButton;
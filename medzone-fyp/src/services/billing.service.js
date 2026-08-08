import api from './api';

const billingService = {
    // Get billing/subscription info
    getBillingInfo: async () => {
        try {
            // In a real app, this might come from a dedicated billing endpoint
            // For now, we can get it from the user profile or a specific billing route
            // We'll use the profile endpoint for now as it contains subscription info
            const response = await api.get('/auth/me');
            return {
                subscriptionPlan: response.data.user.subscriptionPlan || 'free',
                subscriptionStatus: response.data.user.subscriptionStatus || 'none',
                subscriptionId: response.data.user.subscriptionId || '',
                subscriptionExpiry: response.data.user.subscriptionExpiry,
                expiryDate: response.data.user.subscriptionEndDate,
                isSubscribed: response.data.user.isSubscribed || false,
                paymentHistory: response.data.user.paymentHistory || []
            };
        } catch (error) {
            throw error.response?.data || error.message;
        }
    },

    // Upgrade plan
    upgradePlan: async (planData) => {
        try {
            // detailed implementation would integrate with a payment gateway
            const response = await api.post('/payments/create-subscription', planData);
            return response.data;
        } catch (error) {
            throw error.response?.data || error.message;
        }
    },

    // Get payment history (if separate endpoint exists)
    getPaymentHistory: async () => {
        try {
            // Placeholder for future dedicated endpoint
            const response = await api.get('/payments/history');
            return response.data;
        } catch (error) {
            throw error.response?.data || error.message;
        }
    }
};

export default billingService;

import api from './api';

/**
 * Live-tracking reads: the customer's own delivery and the admin fleet-wide
 * view. The rider's own route call lives in rider.service.js instead, alongside
 * every other rider action — kept here would split one concern across two files
 * for no benefit, since only the rider app ever calls it.
 */
const trackingService = {
    // The customer's own delivery: resolved endpoints, cached route, rider
    // position, progress and ETA. See GET /orders/:id/tracking.
    getTracking: async (orderId) => {
        try {
            const res = await api.get(`/orders/${orderId}/tracking`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load tracking data' };
        }
    },

    // Every active delivery, for the admin fleet map.
    getFleet: async () => {
        try {
            const res = await api.get('/admin/fleet');
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load fleet data' };
        }
    },
};

export default trackingService;

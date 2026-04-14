import api from './api';

const orderService = {
    // ── USER METHODS ─────────────────────────────────────────────────────────

    // Place a new order (user)
    placeOrder: async (orderData) => {
        try {
            const response = await api.post('/orders/user', orderData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to place order' };
        }
    },

    // Get current user's orders
    getMyOrders: async () => {
        try {
            const response = await api.get('/orders/user/my');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch your orders' };
        }
    },

    // ── PHARMACIST METHODS ───────────────────────────────────────────────────

    // Get all orders for pharmacist
    getOrders: async (filters = {}) => {
        try {
            const params = new URLSearchParams();
            if (filters.status) params.append('status', filters.status);
            if (filters.paymentStatus) params.append('paymentStatus', filters.paymentStatus);

            const response = await api.get(`/orders?${params.toString()}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch orders' };
        }
    },

    // Accept order
    acceptOrder: async (id) => {
        try {
            const response = await api.put(`/orders/${id}/accept`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to accept order' };
        }
    },

    // Reject order
    rejectOrder: async (id) => {
        try {
            const response = await api.put(`/orders/${id}/reject`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to reject order' };
        }
    },

    // Update order status
    updateOrderStatus: async (id, status) => {
        try {
            const response = await api.put(`/orders/${id}/status`, { status });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update order status' };
        }
    },
};

export default orderService;

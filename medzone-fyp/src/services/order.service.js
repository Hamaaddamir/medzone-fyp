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

    // Upload a prescription file, returns { prescriptionUrl }
    uploadPrescription: async (file) => {
        try {
            const formData = new FormData();
            formData.append('prescription', file);
            const response = await api.post('/orders/upload-prescription', formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to upload prescription' };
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

    // Mark a pickup order as collected (pharmacist or cashier). Kept separate
    // from updateOrderStatus because PUT /orders/:id/status rejects 'picked_up'
    // for pickup orders by design.
    completePickup: async (id) => {
        try {
            const response = await api.put(`/orders/${id}/pickup-complete`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to mark order as picked up' };
        }
    },

    // Offer a ready delivery to a rider. Opens a 30-second acceptance window
    // server-side; the response carries the deadline the UI counts down to.
    assignRider: async (id, riderId) => {
        try {
            const response = await api.put('/orders/' + id + '/assign-rider', { riderId });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to assign rider' };
        }
    },

    // Riders eligible to take a delivery from this pharmacy.
    getAvailableRiders: async () => {
        try {
            const response = await api.get('/orders/riders/available');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load riders' };
        }
    },

    // Ask the backend to re-issue the delivery code (customer side).
    resendDeliveryOtp: async (id) => {
        try {
            const response = await api.post('/orders/' + id + '/resend-otp');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to resend the code' };
        }
    },

    // Answer the rider's request for your phone number on this delivery.
    shareContact: async (id, grant) => {
        try {
            const response = await api.post(`/orders/${id}/contact-share`, { grant });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to record your choice' };
        }
    },

    // Rate the rider who delivered this order. One review per order.
    submitRiderReview: async (orderId, { rating, comment }) => {
        try {
            const response = await api.post('/reviews/rider', { orderId, rating, comment });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to submit your review' };
        }
    },

    // Save the customer's own device position as the delivery point — the best
    // point Live Tracking can get, since they are standing at the address.
    saveDeliveryCoords: async (id, lat, lng) => {
        try {
            const response = await api.post(`/orders/${id}/delivery-coords`, { lat, lng });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to save your location' };
        }
    },

    // Assign a confirmed order to a cashier
    assignOrder: async (id, cashierId) => {
        try {
            const response = await api.put(`/orders/${id}/assign`, { cashierId });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to assign order' };
        }
    },

    // The handover code the manager reads out when a returning rider arrives.
    // Fetched on demand rather than pushed into a notification, so the code is
    // never stored in cleartext where the whole branch can read it later.
    getReturnCode: async (id) => {
        try {
            const response = await api.get(`/orders/${id}/return-code`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch the return code' };
        }
    },
};

export default orderService;

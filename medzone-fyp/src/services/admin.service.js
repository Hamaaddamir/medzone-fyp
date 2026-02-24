import api from './api';

const adminService = {
    // Get pending pharmacists
    getPendingPharmacists: async () => {
        try {
            const response = await api.get('/admin/pharmacists/pending');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch pending pharmacists' };
        }
    },

    // Get all pharmacists
    getAllPharmacists: async () => {
        try {
            const response = await api.get('/admin/pharmacists');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch pharmacists' };
        }
    },

    // Approve pharmacist
    approvePharmacist: async (id) => {
        try {
            const response = await api.put(`/admin/pharmacists/${id}/approve`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to approve pharmacist' };
        }
    },

    // Reject pharmacist
    rejectPharmacist: async (id) => {
        try {
            const response = await api.delete(`/admin/pharmacists/${id}/reject`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to reject pharmacist' };
        }
    },

    // Get all users
    getAllUsers: async () => {
        try {
            const response = await api.get('/admin/users');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch users' };
        }
    },

    // Get dashboard statistics
    getStatistics: async () => {
        try {
            const response = await api.get('/admin/stats');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch statistics' };
        }
    },

    // Get all payments
    getPayments: async () => {
        try {
            const response = await api.get('/admin/payments');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch payments' };
        }
    },

    // Update pharmacist subscription
    updateSubscription: async (id, subscriptionData) => {
        try {
            const response = await api.put(`/admin/pharmacists/${id}/subscription`, subscriptionData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update subscription' };
        }
    },
};

export default adminService;

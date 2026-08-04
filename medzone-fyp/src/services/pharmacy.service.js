import api from './api';

const pharmacyService = {
    // Get all approved pharmacies (public)
    getPharmacies: async () => {
        try {
            const response = await api.get('/pharmacies'); // ✅ /api already in baseURL
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch pharmacies' };
        }
    },

    // Get medicines for a specific pharmacy (public)
    getPharmacyMedicines: async (pharmacyId) => {
        try {
            const response = await api.get(`/pharmacies/${pharmacyId}/medicines`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch pharmacy medicines' };
        }
    },

    // Get pharmacy by ID
    getPharmacyById: async (id) => {
        try {
            const response = await api.get(`/pharmacies/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch pharmacy details' };
        }
    },

    // Register new pharmacy (Admin only)
    createPharmacy: async (pharmacyData) => {
        try {
            const response = await api.post('/pharmacies', pharmacyData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to create pharmacy' };
        }
    },

    // Update pharmacy
    updatePharmacy: async (id, pharmacyData) => {
        try {
            const response = await api.put(`/pharmacies/${id}`, pharmacyData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update pharmacy' };
        }
    },

    // Delete pharmacy (Admin only)
    deletePharmacy: async (id) => {
        try {
            const response = await api.delete(`/pharmacies/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete pharmacy' };
        }
    },

    // Approve pharmacy (Admin only)
    approvePharmacy: async (id) => {
        try {
            const response = await api.patch(`/pharmacies/${id}/approve`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to approve pharmacy' };
        }
    },
};

export default pharmacyService;
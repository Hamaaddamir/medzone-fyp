import api from './api';

const pharmacyService = {
    // Get all approved pharmacies (public)
    getPharmacies: async () => {
        try {
            const response = await api.get('/pharmacies');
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
};

export default pharmacyService;

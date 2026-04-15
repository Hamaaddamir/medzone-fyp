import api from './api';

const medicineService = {
    // Get all medicines for pharmacist
    getMedicines: async () => {
        try {
            const response = await api.get('/medicines');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch medicines' };
        }
    },

    // Search medicines (Public)
    searchMedicines: async (query = '') => {
        try {
            const response = await api.get(`/medicines/search?q=${query}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to search medicines' };
        }
    },

    // Get emergency medicines (Public)
    getEmergencyMedicines: async () => {
        try {
            const response = await api.get('/medicines/emergency');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch emergency medicines' };
        }
    },


    // Add new medicine
    addMedicine: async (medicineData) => {
        try {
            const isFormData = medicineData instanceof FormData;
            const response = await api.post('/medicines', medicineData, {
                headers: isFormData
                    ? {
                          'Content-Type': 'multipart/form-data',
                      }
                    : undefined,
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to add medicine' };
        }
    },

    // Update medicine
    updateMedicine: async (id, medicineData) => {
        try {
            const isFormData = medicineData instanceof FormData;
            const response = await api.put(`/medicines/${id}`, medicineData, {
                headers: isFormData
                    ? {
                          'Content-Type': 'multipart/form-data',
                      }
                    : undefined,
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update medicine' };
        }
    },

    // Delete medicine
    deleteMedicine: async (id) => {
        try {
            const response = await api.delete(`/medicines/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete medicine' };
        }
    },
};

export default medicineService;

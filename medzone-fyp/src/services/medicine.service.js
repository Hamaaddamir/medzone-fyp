import api from './api';

const medicineService = {
    // Get all medicines for pharmacist (protected)
    getMedicines: async () => {
        try {
            const response = await api.get('/medicines'); // ✅ /api is already in baseURL
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch medicines' };
        }
    },

    // Search medicines (Public)
    searchMedicines: async (query = '') => {
        try {
            const response = await api.get(`/medicines/search?q=${query}`); // ✅ /api already set
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to search medicines' };
        }
    },

    // Get medicine by ID (Public)
    getMedicineById: async (id) => {
        try {
            const response = await api.get(`/medicines/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch medicine details' };
        }
    },

    // Compare medicine prices across pharmacies (Public)
    compareMedicines: async (name) => {
        try {
            const response = await api.get(`/medicines/compare/${name}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to compare medicines' };
        }
    },

    // Create medicine (Pharmacist only)
    createMedicine: async (medicineData) => {
        try {
            const response = await api.post('/medicines', medicineData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to create medicine' };
        }
    },

    // Update medicine (Pharmacist only)
    updateMedicine: async (id, medicineData) => {
        try {
            const response = await api.put(`/medicines/${id}`, medicineData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update medicine' };
        }
    },

    // Delete medicine (Pharmacist only)
    deleteMedicine: async (id) => {
        try {
            const response = await api.delete(`/medicines/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete medicine' };
        }
    },

    // Upload medicine image
    uploadMedicineImage: async (id, imageFile) => {
        try {
            const formData = new FormData();
            formData.append('image', imageFile);
            const response = await api.post(`/medicines/${id}/image`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to upload image' };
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

    // Copy a MasterMedicine catalogue record into the pharmacist's own
    // inventory (Pharmacist only). Throws the backend's error payload as-is —
    // callers read `.code` to tell REVIEW_REQUIRED / ALREADY_IN_INVENTORY apart
    // from a plain validation failure.
    addFromMaster: async (payload) => {
        try {
            const response = await api.post('/medicines/from-master', payload);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to add medicine from catalogue' };
        }
    },
};

export default medicineService;
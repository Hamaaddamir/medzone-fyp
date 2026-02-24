import api from './api';

const profileService = {
    // Get profile
    getProfile: async () => {
        try {
            const response = await api.get('/auth/me');
            return response.data;
        } catch (error) {
            throw error.response?.data || error.message;
        }
    },

    // Update profile
    updateProfile: async (userData) => {
        try {
            const response = await api.put('/auth/updatedetails', userData);
            return response.data;
        } catch (error) {
            throw error.response?.data || error.message;
        }
    },

    // Change password
    changePassword: async (passwordData) => {
        try {
            const response = await api.put('/auth/updatepassword', passwordData);
            return response.data;
        } catch (error) {
            throw error.response?.data || error.message;
        }
    },

    // Upload pharmacy logo
    uploadLogo: async (formData) => {
        try {
            const response = await api.post('/auth/upload-logo', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data'
                }
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || error.message;
        }
    }
};

export default profileService;

import api from './api';

const authService = {
    // Sign up new user
    signup: async (userData) => {
        try {
            const response = await api.post('/auth/signup', userData);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Signup failed' };
        }
    },

    // Login user (user / pharmacist only)
    login: async (credentials) => {
        try {
            const response = await api.post('/auth/login', credentials);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Login failed' };
        }
    },

    // Admin-only login — uses separate backend endpoint
    adminLogin: async (credentials) => {
        try {
            const response = await api.post('/auth/admin-login', credentials);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Admin login failed' };
        }
    },

    // Logout user
    logout: async () => {
        try {
            const response = await api.post('/auth/logout');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Logout failed' };
        }
    },

    // Get current user
    getCurrentUser: async () => {
        try {
            const response = await api.get('/auth/me');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to get user' };
        }
    },
};

export default authService;

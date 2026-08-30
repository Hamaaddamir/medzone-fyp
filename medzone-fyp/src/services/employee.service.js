import api from './api';

const employeeService = {
    // List cashiers under the logged-in pharmacist's branch
    getEmployees: async () => {
        try {
            const response = await api.get('/employees');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch cashiers' };
        }
    },

    // Add a new cashier under this manager
    addEmployee: async (data) => {
        try {
            const response = await api.post('/employees', data);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to add cashier' };
        }
    },

    // Activate or deactivate a cashier
    toggleEmployee: async (id) => {
        try {
            const response = await api.patch(`/employees/${id}/toggle`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update cashier' };
        }
    },

    // Reset a cashier's password
    resetPassword: async (id, newPassword) => {
        try {
            const response = await api.put(`/employees/${id}/reset-password`, { newPassword });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to reset password' };
        }
    },

    // Remove a cashier
    deleteEmployee: async (id) => {
        try {
            const response = await api.delete(`/employees/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to remove cashier' };
        }
    },
};

export default employeeService;
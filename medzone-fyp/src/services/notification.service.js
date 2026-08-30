import api from './api';

const notificationService = {
    // Get all notifications
    getNotifications: async () => {
        try {
            const response = await api.get('/notifications');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch notifications' };
        }
    },

    // Get unread count
    getUnreadCount: async () => {
        try {
            const response = await api.get('/notifications/unread-count');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch unread count' };
        }
    },

    // Mark single notification as read
    markAsRead: async (id) => {
        try {
            const response = await api.put(`/notifications/${id}/read`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to mark notification as read' };
        }
    },

    // Delete one of my own notifications
    deleteNotification: async (id) => {
        try {
            const response = await api.delete(`/notifications/${id}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete notification' };
        }
    },

    // Mark all as read
    markAllAsRead: async () => {
        try {
            const response = await api.put('/notifications/read-all');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to mark all notifications as read' };
        }
    },

    // ─── Expiry alerts (pharmacist only) ────────────────────────────────────

    // Get unread expiry notifications, soonest expiry first
    getExpiryNotifications: async () => {
        try {
            const response = await api.get('/notifications/expiry');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch expiry notifications' };
        }
    },

    // Get unread expiry count (drives the nav badge)
    getExpiryUnreadCount: async () => {
        try {
            const response = await api.get('/notifications/expiry/unread-count');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch expiry unread count' };
        }
    },

    // Mark a single expiry notification as read
    markExpiryAsRead: async (id) => {
        try {
            const response = await api.put(`/notifications/expiry/${id}/read`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to mark expiry notification as read' };
        }
    },

    // Mark all expiry notifications as read
    markAllExpiryAsRead: async () => {
        try {
            const response = await api.put('/notifications/expiry/read-all');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to mark all expiry notifications as read' };
        }
    },
};

export default notificationService;

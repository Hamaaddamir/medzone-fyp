import api from './api';

const chatService = {
    // Get all conversations for the logged-in user
    getConversations: async () => {
        try {
            const response = await api.get('/chat/conversations');
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch conversations' };
        }
    },

    // Create or get existing conversation with a participant
    createConversation: async (participantId) => {
        try {
            const response = await api.post('/chat/conversations', { participantId });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to create conversation' };
        }
    },

    // Get messages for a conversation
    getMessages: async (conversationId) => {
        try {
            const response = await api.get(`/chat/messages/${conversationId}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to fetch messages' };
        }
    },

    // Mark all messages in a conversation as read
    markAsRead: async (conversationId) => {
        try {
            const response = await api.put(`/chat/messages/read/${conversationId}`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to mark messages as read' };
        }
    },

    // Send image message
    sendImageMessage: async ({ conversationId, receiverId, imageFile }) => {
        try {
            const formData = new FormData();
            formData.append('conversationId', conversationId);
            formData.append('receiverId', receiverId);
            formData.append('image', imageFile);

            const response = await api.post('/chat/messages/image', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                },
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to send image' };
        }
    },

    // Hide a message from my own view; the other participant still sees it.
    deleteMessageForMe: async (messageId) => {
        try {
            const response = await api.put(`/chat/messages/${messageId}/delete-for-me`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete message' };
        }
    },

    // Retract a message for both sides. Sender only, within one hour.
    deleteMessageForEveryone: async (messageId) => {
        try {
            const response = await api.put(`/chat/messages/${messageId}/delete-for-everyone`);
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete message' };
        }
    },
};

export default chatService;

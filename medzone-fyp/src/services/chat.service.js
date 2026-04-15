import api from './api';

const chatService = {
    // Get all conversations for the logged-in user
    getConversations: async () => {
        const response = await api.get('/chat/conversations');
        return response.data;
    },

    // Create or get existing conversation with a participant
    createConversation: async (participantId) => {
        const response = await api.post('/chat/conversations', { participantId });
        return response.data;
    },

    // Get messages for a conversation
    getMessages: async (conversationId) => {
        const response = await api.get(`/chat/messages/${conversationId}`);
        return response.data;
    },

    // Mark all messages in a conversation as read
    markAsRead: async (conversationId) => {
        const response = await api.put(`/chat/messages/read/${conversationId}`);
        return response.data;
    },

    // Send image message
    sendImageMessage: async ({ conversationId, receiverId, imageFile }) => {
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
    },
};

export default chatService;

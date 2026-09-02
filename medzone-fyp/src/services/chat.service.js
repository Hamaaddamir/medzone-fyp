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

    // Create or get a conversation with a participant.
    //
    // With `orderId` the thread is scoped to that delivery instead of to the pair,
    // so the same rider and customer get a separate thread per order and each one
    // closes with its own delivery. Optional second argument, so every existing
    // caller is unaffected.
    createConversation: async (participantId, orderId) => {
        try {
            const response = await api.post('/chat/conversations', {
                participantId,
                ...(orderId ? { orderId } : {}),
            });
            return response.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to create conversation' };
        }
    },

    // Get one page of a conversation's messages, newest page first.
    //
    // The server returns at most `limit` rows (oldest-first within the page)
    // plus `hasMore` and `nextBefore`. Pass `nextBefore` back as `before` to walk
    // further into the past. Unpaginated, a long-running thread shipped its
    // entire transcript with two populate lookups per row.
    getMessages: async (conversationId, { before, limit } = {}) => {
        try {
            const response = await api.get(`/chat/messages/${conversationId}`, {
                params: { before, limit },
            });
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

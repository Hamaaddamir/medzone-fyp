import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
    {
        conversationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Conversation',
            required: true,
            index: true,
        },
        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        receiver: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        content: {
            type: String,
            default: '',
            trim: true,
        },
        messageType: {
            type: String,
            enum: ['text', 'image'],
            default: 'text',
        },
        imageUrl: {
            type: String,
            default: '',
        },
        read: {
            type: Boolean,
            default: false,
        },
        // "Delete for me" is per-recipient: the row survives so the other party
        // still sees the message, and the fetch filters it out for these users.
        deletedForMe: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
        }],
        // "Delete for everyone" keeps the row so the conversation can render a
        // "This message was deleted" placeholder in both clients rather than
        // silently reflowing history.
        deletedForEveryone: {
            type: Boolean,
            default: false,
        },
        deletedAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

// Index for fetching messages in a conversation
messageSchema.index({ conversationId: 1, createdAt: 1 });

// server.js resolves a chat image to its conversation before checking that the
// requester is a participant — one lookup per image render.
messageSchema.index({ imageUrl: 1 });

const Message = mongoose.model('Message', messageSchema);

export default Message;

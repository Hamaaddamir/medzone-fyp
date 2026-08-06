import express from 'express';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';
import { uploadChatImage } from '../middleware/upload.js';
import { getIO, getOnlineUsers } from '../socket.js';

const router = express.Router();

// All routes require authentication
router.use(protect);

// @route   GET /api/chat/conversations
// @desc    Get all conversations for logged-in user
// @access  Private
router.get('/conversations', async (req, res) => {
    try {
        const conversations = await Conversation.find({
            participants: req.user.id,
        })
            .populate('participants', 'name role pharmacyName email')
            .sort({ lastMessageAt: -1 });

        // Add unread count for each conversation
        const conversationsWithUnread = await Promise.all(
            conversations.map(async (conv) => {
                const unreadCount = await Message.countDocuments({
                    conversationId: conv._id,
                    receiver: req.user.id,
                    read: false,
                });
                return {
                    ...conv.toObject(),
                    unreadCount,
                };
            })
        );

        res.json({ success: true, data: conversationsWithUnread });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch conversations',
            error: error.message,
        });
    }
});

// @route   POST /api/chat/conversations
// @desc    Create or get existing conversation
// @access  Private
router.post('/conversations', async (req, res) => {
    try {
        const { participantId } = req.body;

        if (!participantId) {
            return res.status(400).json({
                success: false,
                message: 'participantId is required',
            });
        }

        if (participantId === req.user.id) {
            return res.status(400).json({ success: false, message: 'You cannot start a conversation with yourself' });
        }

        const participant = await User.findById(participantId).select('_id role isApproved');
        if (!participant || (participant.role === 'pharmacist' && !participant.isApproved)) {
            return res.status(404).json({ success: false, message: 'Conversation participant not found' });
        }

        // Check if conversation already exists
        let conversation = await Conversation.findOne({
            participants: { $all: [req.user.id, participantId] },
        }).populate('participants', 'name role pharmacyName email');

        if (conversation) {
            return res.json({ success: true, data: conversation });
        }

        // Create new conversation
        conversation = await Conversation.create({
            participants: [req.user.id, participantId],
        });

        conversation = await Conversation.findById(conversation._id).populate(
            'participants',
            'name role pharmacyName email'
        );

        res.status(201).json({ success: true, data: conversation });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to create conversation',
            error: error.message,
        });
    }
});

// @route   GET /api/chat/messages/:conversationId
// @desc    Get messages for a conversation
// @access  Private
router.get('/messages/:conversationId', async (req, res) => {
    try {
        const { conversationId } = req.params;

        // Verify user is part of the conversation
        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: 'Conversation not found',
            });
        }

        const isParticipant = conversation.participants.some(
            (p) => p.toString() === req.user.id
        );

        if (!isParticipant) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to view this conversation',
            });
        }

        const messages = await Message.find({ conversationId })
            .populate('sender', 'name role pharmacyName')
            .populate('receiver', 'name role pharmacyName')
            .sort({ createdAt: 1 });

        res.json({ success: true, data: messages });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch messages',
            error: error.message,
        });
    }
});

// @route   PUT /api/chat/messages/read/:conversationId
// @desc    Mark all messages in conversation as read
// @access  Private
router.put('/messages/read/:conversationId', async (req, res) => {
    try {
        const { conversationId } = req.params;

        await Message.updateMany(
            { conversationId, receiver: req.user.id, read: false },
            { $set: { read: true } }
        );

        res.json({ success: true, message: 'Messages marked as read' });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to mark messages as read',
            error: error.message,
        });
    }
});

// @route   POST /api/chat/messages/image
// @desc    Upload and send image message
// @access  Private
router.post('/messages/image', uploadChatImage.single('image'), async (req, res) => {
    try {
        const { conversationId, receiverId } = req.body;

        if (!conversationId || !receiverId) {
            return res.status(400).json({
                success: false,
                message: 'conversationId and receiverId are required',
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: 'Image file is required',
            });
        }

        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: 'Conversation not found',
            });
        }

        const requesterIsParticipant = conversation.participants.some(
            (p) => p.toString() === req.user.id
        );
        const receiverIsParticipant = conversation.participants.some(
            (p) => p.toString() === receiverId
        );

        if (!requesterIsParticipant || !receiverIsParticipant) {
            return res.status(403).json({
                success: false,
                message: 'Not authorized to send image in this conversation',
            });
        }

        const imageUrl = `/uploads/chat/${req.file.filename}`;

        const message = await Message.create({
            conversationId,
            sender: req.user.id,
            receiver: receiverId,
            content: '',
            messageType: 'image',
            imageUrl,
        });

        await Conversation.findByIdAndUpdate(conversationId, {
            lastMessage: 'Image',
            lastMessageAt: new Date(),
        });

        const populatedMsg = await Message.findById(message._id)
            .populate('sender', 'name role pharmacyName')
            .populate('receiver', 'name role pharmacyName');

        const io = getIO();
        const onlineUsers = getOnlineUsers();
        const receiverSocketId = onlineUsers.get(receiverId);

        if (receiverSocketId) {
            io.to(receiverSocketId).emit('newMessage', populatedMsg);
        }

        res.status(201).json({
            success: true,
            data: populatedMsg,
            message: 'Image sent successfully',
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to send image',
            error: error.message,
        });
    }
});

export default router;

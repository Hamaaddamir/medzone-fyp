import express from 'express';
import fs from 'fs/promises';
import path from 'path';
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

// ─── Directory endpoints ────────────────────────────────────────────────────
// Both org-chart threads (CEO ↔ manager, manager ↔ cashier) are ordinary
// two-person conversations. Nothing about messaging needed changing — only a
// way to discover WHO you are allowed to talk to. This helper turns a list of
// people into that directory, attaching each one's existing conversation,
// unread count and last message.
const buildDirectory = async (userId, people) => {
    const conversations = await Conversation.find({ participants: userId });

    const data = await Promise.all(
        people.map(async (person) => {
            const conversation = conversations.find((c) =>
                c.participants.some((p) => p.toString() === person._id.toString())
            );

            const unreadCount = conversation
                ? await Message.countDocuments({
                    conversationId: conversation._id,
                    receiver: userId,
                    read: false,
                    deletedForMe: { $ne: userId },
                })
                : 0;

            return {
                _id: person._id,
                name: person.name,
                email: person.email,
                role: person.role,
                branchName: person.branchName || person.pharmacyName || '',
                conversationId: conversation?._id || null,
                lastMessage: conversation?.lastMessage || '',
                lastMessageAt: conversation?.lastMessageAt || null,
                unreadCount,
            };
        })
    );

    // Newest conversation first, then everyone not yet messaged.
    data.sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));

    return {
        count: data.length,
        totalUnread: data.reduce((sum, p) => sum + p.unreadCount, 0),
        data,
    };
};

const DIRECTORY_FIELDS = 'name email pharmacyName branchName role';

// @route   GET /api/chat/ceo-managers
// @desc    CEO ↔ branch-manager directory: a CEO gets their managers, a branch
//          manager gets their CEO. An independent pharmacy has no CEO, so it
//          gets a 403 and the client hides the tab entirely.
// @access  Private (ceo | pharmacist with a parent CEO)
router.get('/ceo-managers', async (req, res) => {
    try {
        let people = [];

        if (req.user.role === 'ceo') {
            people = await User.find({ parentId: req.user.id, role: 'pharmacist' })
                .select(DIRECTORY_FIELDS);
        } else if (req.user.role === 'pharmacist' && req.user.parentId) {
            const ceo = await User.findOne({ _id: req.user.parentId, role: 'ceo' })
                .select(DIRECTORY_FIELDS);
            people = ceo ? [ceo] : [];
        } else {
            return res.status(403).json({
                success: false,
                message: 'Only a CEO or one of their branch managers can use this thread',
            });
        }

        res.json({ success: true, ...(await buildDirectory(req.user.id, people)) });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch chat directory',
            error: error.message,
        });
    }
});

// @route   GET /api/chat/team
// @desc    Manager ↔ cashier directory: a pharmacist gets the cashiers of their
//          branch, a cashier gets their own manager. Works for independent
//          pharmacies and chain branches alike — a cashier's manager is their
//          parentId regardless of business scale.
// @access  Private (pharmacist | cashier)
router.get('/team', async (req, res) => {
    try {
        let people = [];

        if (req.user.role === 'pharmacist') {
            people = await User.find({ parentId: req.user.id, role: 'cashier' })
                .select(DIRECTORY_FIELDS);
        } else if (req.user.role === 'cashier' && req.user.parentId) {
            const manager = await User.findOne({ _id: req.user.parentId, role: 'pharmacist' })
                .select(DIRECTORY_FIELDS);
            people = manager ? [manager] : [];
        } else {
            return res.status(403).json({
                success: false,
                message: 'Only a pharmacy manager or one of their cashiers can use this thread',
            });
        }

        res.json({ success: true, ...(await buildDirectory(req.user.id, people)) });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch team directory',
            error: error.message,
        });
    }
});

/**
 * Whether two accounts are allowed to hold a conversation at all.
 *
 * Membership of an existing thread was always checked, but thread CREATION was
 * not: any authenticated account could open one with any other user id, which let
 * a customer start (and then spam) a thread with another customer, with a cashier
 * at an unrelated pharmacy, or with an admin. These are the only pairs the product
 * actually has, mirroring the directories in GET /chat/team and /chat/ceo-managers.
 */
const canConverse = (a, b) => {
    const pair = (roleA, roleB) =>
        (a.role === roleA && b.role === roleB) || (a.role === roleB && b.role === roleA);

    // A customer may message any approved pharmacy, and vice versa.
    if (pair('user', 'pharmacist')) return true;

    // A branch manager and one of their own cashiers.
    if (pair('pharmacist', 'cashier')) {
        const cashier = a.role === 'cashier' ? a : b;
        const manager = a.role === 'cashier' ? b : a;
        return String(cashier.parentId || '') === String(manager._id);
    }

    // A CEO and one of their own branch managers.
    if (pair('ceo', 'pharmacist')) {
        const manager = a.role === 'pharmacist' ? a : b;
        const ceo = a.role === 'pharmacist' ? b : a;
        return String(manager.parentId || '') === String(ceo._id);
    }

    return false;
};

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

        const participant = await User.findById(participantId).select('_id role isApproved parentId');
        if (!participant || (participant.role === 'pharmacist' && !participant.isApproved)) {
            return res.status(404).json({ success: false, message: 'Conversation participant not found' });
        }

        if (!canConverse(req.user, participant)) {
            return res.status(403).json({
                success: false,
                message: 'You are not allowed to start a conversation with this user',
            });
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

        // "Delete for me" hides the row from this requester only. Messages
        // deleted for everyone are deliberately NOT excluded here: the clients
        // render a "This message was deleted" placeholder in their place, so the
        // row must survive with its content stripped rather than vanish.
        const messages = await Message.find({
            conversationId,
            deletedForMe: { $ne: req.user.id },
        })
            .populate('sender', 'name role pharmacyName')
            .populate('receiver', 'name role pharmacyName')
            .sort({ createdAt: 1 });

        const sanitized = messages.map((message) => {
            if (!message.deletedForEveryone) return message;
            const plain = message.toObject();
            plain.content = '';
            plain.imageUrl = '';
            return plain;
        });

        res.json({ success: true, data: sanitized });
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

// How long a sender may still retract a message for everyone.
const DELETE_FOR_EVERYONE_WINDOW_MS = 60 * 60 * 1000;

const CHAT_UPLOAD_DIR = path.resolve('uploads', 'chat');

// Removes the backing file for an image message. Resolves the stored URL against
// the chat upload directory and refuses anything that escapes it, so a crafted
// imageUrl (e.g. "../../.env") can never delete a file outside that folder.
const deleteChatImage = async (imageUrl) => {
    if (!imageUrl) return;
    const filename = path.basename(imageUrl);
    const target = path.resolve(CHAT_UPLOAD_DIR, filename);
    if (path.dirname(target) !== CHAT_UPLOAD_DIR) return;
    try {
        await fs.unlink(target);
    } catch {
        // Already gone, or never written — nothing to clean up.
    }
};

// Loads a message and confirms the requester is part of its conversation.
const loadParticipantMessage = async (messageId, userId) => {
    const message = await Message.findById(messageId);
    if (!message) return { error: { status: 404, message: 'Message not found' } };

    const isParticipant =
        message.sender.toString() === userId || message.receiver.toString() === userId;
    if (!isParticipant) {
        return { error: { status: 403, message: 'Not authorized to modify this message' } };
    }
    return { message };
};

// @route   PUT /api/chat/messages/:id/delete-for-me
// @desc    Hide a message from the requester's own view only
// @access  Private
router.put('/messages/:id/delete-for-me', async (req, res) => {
    try {
        const { message, error } = await loadParticipantMessage(req.params.id, req.user.id);
        if (error) return res.status(error.status).json({ success: false, message: error.message });

        // $addToSet keeps this idempotent if the client retries.
        await Message.updateOne(
            { _id: message._id },
            { $addToSet: { deletedForMe: req.user.id } }
        );

        res.json({ success: true, message: 'Message deleted for you' });
    } catch (error) {
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Message not found' });
        }
        res.status(500).json({
            success: false,
            message: 'Failed to delete message',
            error: error.message,
        });
    }
});

// @route   PUT /api/chat/messages/:id/delete-for-everyone
// @desc    Retract a message for both participants (sender only, within 1 hour)
// @access  Private
router.put('/messages/:id/delete-for-everyone', async (req, res) => {
    try {
        const { message, error } = await loadParticipantMessage(req.params.id, req.user.id);
        if (error) return res.status(error.status).json({ success: false, message: error.message });

        if (message.sender.toString() !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'Only the sender can delete a message for everyone',
            });
        }

        if (Date.now() - new Date(message.createdAt).getTime() > DELETE_FOR_EVERYONE_WINDOW_MS) {
            return res.status(403).json({ success: false, message: 'Delete time expired' });
        }

        // Drop the file before clearing the URL, otherwise the path is lost and
        // the upload is orphaned on disk forever.
        if (message.imageUrl) await deleteChatImage(message.imageUrl);

        message.deletedForEveryone = true;
        message.deletedAt = new Date();
        message.content = '';
        message.imageUrl = '';
        await message.save();

        // Tell the other participant so their open thread swaps in the
        // placeholder without waiting for a refetch.
        const otherParty =
            message.sender.toString() === req.user.id
                ? message.receiver.toString()
                : message.sender.toString();
        const otherSocketId = getOnlineUsers().get(otherParty);
        if (otherSocketId) {
            getIO().to(otherSocketId).emit('messageDeleted', {
                messageId: message._id,
                conversationId: message.conversationId,
            });
        }

        res.json({ success: true, message: 'Message deleted for everyone' });
    } catch (error) {
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Message not found' });
        }
        res.status(500).json({
            success: false,
            message: 'Failed to delete message',
            error: error.message,
        });
    }
});

export default router;

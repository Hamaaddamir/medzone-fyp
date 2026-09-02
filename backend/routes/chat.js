import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { protect } from '../middleware/auth.js';
import { authRateLimit } from '../middleware/rateLimit.js';
import { uploadChatImage } from '../middleware/upload.js';
import { emitTo } from '../socket.js';
import { canConverse, assertSendable } from '../utils/chatGuard.js';
import { asString } from '../utils/sanitize.js';
import { previewFor, previewUpdate, PREVIEW_FIELDS, DELETED_PREVIEW } from '../utils/chatPreview.js';

const router = express.Router();

// Ordinary person-to-person threads only.
//
// Order-scoped threads live in the same collection but belong to one delivery, and
// they are reached from the order UI rather than from a chat list. Every generic
// lookup therefore has to exclude them — without this, a *closed* delivery thread
// could be handed back as the general thread for that pair.
//
// `$exists` rather than `scope: 'direct'` on purpose: `scope` has a schema default,
// which Mongoose applies on write, so every conversation written before this batch
// has no `scope` field at all and would fail an equality match.
const DIRECT_ONLY = { orderId: { $exists: false } };

// All routes require authentication
router.use(protect);

// Every chat write is unauthenticated-by-volume without this: a single send
// costs seven database operations (conversation read, participant read, message
// insert, conversation update, populate, notification insert, emit) and nothing
// throttled it, so one authenticated client in a loop was both a trivial DoS and
// an unbounded way to grow the notifications collection.
//
// Keyed on the user rather than the IP — these are authenticated routes, and an
// IP key behind a proxy would let one account throttle everybody.
const chatWriteRateLimit = authRateLimit({
    windowMs: 60 * 1000,
    max: 60,
    keyBy: (req) => `chat:${req.user?.id}`,
});

// @route   GET /api/chat/conversations
// @desc    Get all conversations for logged-in user
// @access  Private
router.get('/conversations', async (req, res) => {
    try {
        const conversations = await Conversation.find({
            participants: req.user.id,
            ...DIRECT_ONLY,
        })
            .populate('participants', 'name role pharmacyName email')
            // The preview is resolved from the message itself so a retraction is
            // reflected here, not just inside the thread.
            .populate('lastMessageId', PREVIEW_FIELDS)
            .sort({ lastMessageAt: -1 });

        // Add unread count for each conversation
        const conversationsWithUnread = await Promise.all(
            conversations.map(async (conv) => {
                const unreadCount = await Message.countDocuments({
                    conversationId: conv._id,
                    receiver: req.user.id,
                    read: false,
                    // Was missing here while both directory endpoints had it, so
                    // the same thread showed a different badge depending on which
                    // screen you looked at — and a message hidden for this reader
                    // was counted forever, because they can never open it to
                    // trigger the read flip.
                    deletedForMe: { $ne: req.user.id },
                });
                const plain = conv.toObject();
                plain.lastMessage = previewFor(conv, conv.lastMessageId, req.user.id);
                delete plain.lastMessageId;
                return { ...plain, unreadCount };
            })
        );

        res.json({ success: true, data: conversationsWithUnread });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch conversations'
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
    // DIRECT_ONLY matters here: this resolves a person to "the first conversation
    // of mine containing them", which would happily return an order thread — and
    // then show its preview and unread count against a directory row whose
    // conversation the client cannot post to.
    const conversations = await Conversation.find({ participants: userId, ...DIRECT_ONLY })
        .populate('lastMessageId', PREVIEW_FIELDS);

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
                lastMessage: conversation
                    ? previewFor(conversation, conversation.lastMessageId, userId)
                    : '',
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
            message: 'Failed to fetch chat directory'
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
            message: 'Failed to fetch team directory'
        });
    }
});

// `canConverse` now lives in utils/chatGuard.js. It had to move: it was defined
// here, which meant socket.js could not import it, which is precisely why the rule
// was only ever enforced when a thread was created and never when a message was
// sent. See the note on assertSendable there.


// @route   GET /api/chat/rider-contacts
// @desc    Who a rider may message outside of an active delivery: the admin
//          team. (The manager and customer of a live delivery are reached
//          through that delivery's own order-scoped thread instead — see
//          the Chat page's Manager/Customer cards — not through this
//          directory. This used to also list them here as a plain DIRECT
//          conversation, which created a second, parallel thread that never
//          surfaced anywhere a pharmacist or customer would think to look;
//          that was the actual cause of "the rider's message never arrived.")
// @access  Private/Rider
router.get('/rider-contacts', async (req, res) => {
    try {
        if (req.user.role !== 'rider') {
            return res.status(403).json({ success: false, message: 'Riders only' });
        }

        const admins = await User.find({ role: 'admin' }).select(DIRECTORY_FIELDS);

        res.json({
            success: true,
            ...(await buildDirectory(req.user.id, admins)),
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch rider contacts'
        });
    }
});

// @route   GET /api/chat/rider-threads
// @desc    A pharmacist's "Rider" inbox: every order-scoped thread with a
//          rider, past or present. One row per delivery (not per rider) —
//          the same rider gets a separate row for each order, since each is
//          a separately-scoped, separately-closable Conversation.
// @access  Private/Pharmacist
router.get('/rider-threads', async (req, res) => {
    try {
        if (req.user.role !== 'pharmacist') {
            return res.status(403).json({ success: false, message: 'Pharmacists only' });
        }

        const conversations = await Conversation.find({
            participants: req.user.id,
            scope: 'order_manager',
        })
            .populate('participants', DIRECTORY_FIELDS)
            .populate('orderId', 'orderId')
            .populate('lastMessageId', PREVIEW_FIELDS)
            .sort({ lastMessageAt: -1 })
            .limit(50);

        const data = await Promise.all(
            conversations.map(async (conv) => {
                const rider = conv.participants.find((p) => p.role === 'rider');
                if (!rider) return null;

                const unreadCount = await Message.countDocuments({
                    conversationId: conv._id,
                    receiver: req.user.id,
                    read: false,
                    deletedForMe: { $ne: req.user.id },
                });

                return {
                    _id: rider._id,
                    name: rider.name,
                    email: rider.email,
                    role: rider.role,
                    branchName: conv.orderId?.orderId ? `Order #${conv.orderId.orderId}` : '',
                    conversationId: conv._id,
                    orderId: conv.orderId?._id || null,
                    closed: !!conv.closedAt,
                    lastMessage: previewFor(conv, conv.lastMessageId, req.user.id),
                    lastMessageAt: conv.lastMessageAt || null,
                    unreadCount,
                };
            })
        );

        const rows = data.filter(Boolean);
        res.json({
            success: true,
            count: rows.length,
            totalUnread: rows.reduce((sum, r) => sum + r.unreadCount, 0),
            data: rows,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch rider threads'
        });
    }
});

const POPULATED_PARTICIPANTS = 'name role pharmacyName email';

// @route   POST /api/chat/conversations
// @desc    Create or get a conversation — person-scoped, or scoped to one delivery
// @access  Private
//
// With an `orderId` the thread belongs to that delivery: it is found by
// (orderId, scope) rather than by participant pair, so the same rider and customer
// can have a separate thread per order and each one closes with its own delivery.
router.post('/conversations', chatWriteRateLimit, async (req, res) => {
    try {
        const { participantId, orderId } = req.body;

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

        if (!(await canConverse(req.user, participant, orderId))) {
            return res.status(403).json({
                success: false,
                message: orderId
                    ? 'This delivery is not active, so its chat is not available.'
                    : 'You are not allowed to start a conversation with this user',
            });
        }

        if (orderId) {
            // canConverse has already confirmed the order links these two and is
            // live, so the only thing left to decide is which of the order's two
            // threads this is.
            const riderIsMe = req.user.role === 'rider';
            const otherRole = riderIsMe ? participant.role : req.user.role;
            const scope = otherRole === 'pharmacist' ? 'order_manager' : 'order_customer';

            let thread = await Conversation.findOne({ orderId, scope })
                .populate('participants', POPULATED_PARTICIPANTS);

            if (!thread) {
                try {
                    const created = await Conversation.create({
                        participants: [req.user.id, participantId],
                        orderId,
                        scope,
                    });
                    thread = await Conversation.findById(created._id)
                        .populate('participants', POPULATED_PARTICIPANTS);
                } catch (error) {
                    // The unique (orderId, scope) index refused a concurrent
                    // create — read back the winner rather than failing.
                    if (error?.code !== 11000) throw error;
                    thread = await Conversation.findOne({ orderId, scope })
                        .populate('participants', POPULATED_PARTICIPANTS);
                }
            }

            if (!thread) {
                return res.status(500).json({ success: false, message: 'Failed to open the delivery chat' });
            }
            return res.json({ success: true, data: thread });
        }

        // Check if conversation already exists
        let conversation = await Conversation.findOne({
            participants: { $all: [req.user.id, participantId] },
            ...DIRECT_ONLY,
        }).populate('participants', POPULATED_PARTICIPANTS);

        if (conversation) {
            return res.json({ success: true, data: conversation });
        }

        // Create new conversation
        conversation = await Conversation.create({
            participants: [req.user.id, participantId],
        });

        conversation = await Conversation.findById(conversation._id).populate(
            'participants',
            POPULATED_PARTICIPANTS
        );

        res.status(201).json({ success: true, data: conversation });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to create conversation'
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
        // Newest-first window, reversed before returning so the client still
        // receives oldest-first and needs no change to render it. Previously this
        // had no limit at all and populated sender AND receiver on every row, so
        // opening a long-running pharmacy thread shipped the entire transcript
        // and ran two lookups per message. `before` walks backwards from the
        // oldest row the client already holds.
        const limit = Math.min(Number(req.query.limit) || 50, 100);
        const before = asString(req.query.before);

        const window = { conversationId, deletedForMe: { $ne: req.user.id } };
        if (before) window._id = { $lt: before };

        const page = await Message.find(window)
            .populate('sender', 'name role pharmacyName')
            .populate('receiver', 'name role pharmacyName')
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit + 1);

        const hasMore = page.length > limit;
        const messages = (hasMore ? page.slice(0, limit) : page).reverse();

        const sanitized = messages.map((message) => {
            if (!message.deletedForEveryone) return message;
            const plain = message.toObject();
            plain.content = '';
            plain.imageUrl = '';
            return plain;
        });

        res.json({
            success: true,
            data: sanitized,
            hasMore,
            // The cursor to pass back as `before` for the next older page.
            nextBefore: sanitized.length ? String(sanitized[0]._id) : null,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch messages'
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
            message: 'Failed to mark messages as read'
        });
    }
});

const CHAT_UPLOAD_DIR = path.resolve('uploads', 'chat');

// Removes the backing file for an image message. Resolves the stored URL against
// the chat upload directory and refuses anything that escapes it, so a crafted
// imageUrl (e.g. "../../.env") can never delete a file outside that folder.
//
// Declared above the image route rather than beside the delete routes because
// multer writes the file before any handler runs, so a rejected send has an upload
// to clean up too. A `const` arrow is not hoisted.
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

// @route   POST /api/chat/messages/image
// @desc    Upload and send image message
// @access  Private
router.post('/messages/image', chatWriteRateLimit, uploadChatImage.single('image'), async (req, res) => {
    try {
        const { conversationId, receiverId } = req.body;

        if (!conversationId || !receiverId) {
            // multer has already written the file by the time this runs, so this
            // branch has to clean up exactly as the 403 below does. Without it,
            // posting the image part alone left a 5 MB file on disk referenced by
            // no Message — unreachable, and never garbage collected.
            if (req.file) await deleteChatImage(`/uploads/chat/${req.file.filename}`);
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

        // Same guard the socket send uses, so an image cannot be posted into a
        // thread a text message would be refused from — a closed delivery chat
        // included.
        const gate = await assertSendable(conversationId, req.user.id, receiverId);
        if (!gate.ok) {
            // multer already wrote the upload, so a refusal has to take the file
            // with it or every blocked attempt leaves a stray image on disk.
            await deleteChatImage(`/uploads/chat/${req.file.filename}`);
            return res.status(403).json({ success: false, message: gate.message });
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

        await Conversation.findByIdAndUpdate(conversationId, previewUpdate(message));

        const populatedMsg = await Message.findById(message._id)
            .populate('sender', 'name role pharmacyName')
            .populate('receiver', 'name role pharmacyName');

        // Room, not socket id — `onlineUsers` only ever holds the receiver's most
        // recent socket, so a second open tab never saw the image arrive.
        emitTo(`user_${receiverId}`, 'newMessage', populatedMsg);

        res.status(201).json({
            success: true,
            data: populatedMsg,
            message: 'Image sent successfully',
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to send image'
        });
    }
});

// How long a sender may still retract a message for everyone.
const DELETE_FOR_EVERYONE_WINDOW_MS = 60 * 60 * 1000;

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
router.put('/messages/:id/delete-for-me', chatWriteRateLimit, async (req, res) => {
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
            message: 'Failed to delete message'
        });
    }
});

// @route   PUT /api/chat/messages/:id/delete-for-everyone
// @desc    Retract a message for both participants (sender only, within 1 hour)
// @access  Private
router.put('/messages/:id/delete-for-everyone', chatWriteRateLimit, async (req, res) => {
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

        // Already retracted: answer the same way without rewriting deletedAt.
        // A replayed request used to overwrite the original retraction time,
        // destroying the only audit timestamp this action leaves behind.
        if (message.deletedForEveryone) {
            return res.json({ success: true, message: 'Message deleted for everyone' });
        }

        // Drop the file before clearing the URL, otherwise the path is lost and
        // the upload is orphaned on disk forever.
        if (message.imageUrl) await deleteChatImage(message.imageUrl);

        message.deletedForEveryone = true;
        message.deletedAt = new Date();
        message.content = '';
        message.imageUrl = '';
        await message.save();

        // The push notification carried the first 80 characters of the message
        // body and was never touched by this handler, so a retracted message
        // stayed readable in the recipient's notification bell indefinitely —
        // the retraction only ever covered the thread itself.
        await Notification.updateMany(
            { type: 'message', relatedId: String(message.conversationId), body: { $ne: DELETED_PREVIEW } },
            { $set: { body: DELETED_PREVIEW } }
        );

        // If this was the conversation's latest message, the stored preview
        // string still holds the retracted text. Nothing reads it while
        // lastMessageId resolves, but leaving the plaintext on the row would
        // keep it recoverable from the database.
        await Conversation.updateOne(
            { _id: message.conversationId, lastMessageId: message._id },
            { $set: { lastMessage: DELETED_PREVIEW } }
        );

        // Both sides, by room rather than by socket id. `onlineUsers` holds one
        // socket per user, so a recipient with two tabs open saw the retraction
        // in only one of them and the other kept rendering the original text.
        // The sender's own other tabs were never told at all.
        const otherParty =
            message.sender.toString() === req.user.id
                ? message.receiver.toString()
                : message.sender.toString();
        const payload = {
            messageId: message._id,
            conversationId: message.conversationId,
        };
        emitTo(`user_${otherParty}`, 'messageDeleted', payload);
        emitTo(`user_${req.user.id}`, 'messageDeleted', payload);

        res.json({ success: true, message: 'Message deleted for everyone' });
    } catch (error) {
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Message not found' });
        }
        res.status(500).json({
            success: false,
            message: 'Failed to delete message'
        });
    }
});

export default router;

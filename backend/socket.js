import { Server } from 'socket.io';
import cookieParser from 'cookie-parser';
import { verifyToken } from './utils/jwt.js';
import User from './models/User.js';
import Message from './models/Message.js';
import Conversation from './models/Conversation.js';
import Notification from './models/Notification.js';

// In-memory map: userId → socketId
const onlineUsers = new Map();

let io;

export const getIO = () => io;
export const getOnlineUsers = () => onlineUsers;

export const initSocket = (server) => {
    io = new Server(server, {
        cors: {
            origin: [
                'http://localhost:5173',
                'http://localhost:5174',
                process.env.FRONTEND_URL,
            ].filter(Boolean),
            credentials: true,
        },
    });

    // Auth middleware – parse JWT from cookie
    io.use(async (socket, next) => {
        try {
            const cookieHeader = socket.handshake.headers.cookie;
            if (!cookieHeader) return next(new Error('Authentication error'));

            // Parse cookies manually
            const cookies = {};
            cookieHeader.split(';').forEach((c) => {
                const [key, val] = c.trim().split('=');
                cookies[key] = val;
            });

            const token = cookies.token;
            if (!token) return next(new Error('Authentication error'));

            const decoded = verifyToken(token);
            if (!decoded) return next(new Error('Authentication error'));

            const user = await User.findById(decoded.id).select('-password');
            if (!user) return next(new Error('Authentication error'));

            socket.user = user;
            next();
        } catch (err) {
            next(new Error('Authentication error'));
        }
    });

    io.on('connection', (socket) => {
        const userId = socket.user._id.toString();
        onlineUsers.set(userId, socket.id);
        console.log(`🟢 User connected: ${socket.user.name} (${userId})`);

        // Join user to their personal room for targeted emits
        socket.join(`user_${userId}`);

        // Pharmacists also join a pharmacy room for real-time order updates
        if (socket.user.role === 'pharmacist') {
            socket.join(`pharmacy_${userId}`);
        }

        // Cashiers also join their manager's pharmacy room for real-time updates
        if (socket.user.role === 'cashier' && socket.user.parentId) {
            socket.join(`pharmacy_${socket.user.parentId}`);
        }

        // Explicitly join a pharmacy inventory room — only the pharmacy's own
        // pharmacist or one of its cashiers may join (prevents any authenticated
        // socket from snooping on another pharmacy's real-time inventory/orders
        // by supplying an arbitrary managerId, since pharmacy IDs are public).
        socket.on('join_pharmacy_inventory', (managerId) => {
            if (!managerId) return;
            const isOwnPharmacy = socket.user.role === 'pharmacist' && String(managerId) === userId;
            const isOwnCashier = socket.user.role === 'cashier' && String(socket.user.parentId) === String(managerId);
            if (isOwnPharmacy || isOwnCashier) {
                socket.join(`pharmacy_${managerId}`);
            }
        });

        // Broadcast online status
        io.emit('onlineUsers', Array.from(onlineUsers.keys()));

        // ── Send Message ──────────────────────────────────────────
        socket.on('sendMessage', async (data) => {
            try {
                const { conversationId, receiverId, content } = data;
                if (!conversationId || !receiverId || typeof content !== 'string' || !content.trim()) return;
                const messageText = content.trim().slice(0, 2000);
                const conversation = await Conversation.findById(conversationId);
                const participantIds = conversation?.participants.map((participant) => participant.toString()) || [];
                if (!participantIds.includes(userId) || !participantIds.includes(receiverId) || receiverId === userId) {
                    return socket.emit('messageError', { message: 'Not authorized to send to this conversation' });
                }

                // Save message
                const message = await Message.create({
                    conversationId,
                    sender: userId,
                    receiver: receiverId,
                    content: messageText,
                });

                // Update conversation
                await Conversation.findByIdAndUpdate(conversationId, {
                    lastMessage: messageText.substring(0, 100),
                    lastMessageAt: new Date(),
                });

                // Populate sender info
                const populatedMsg = await Message.findById(message._id)
                    .populate('sender', 'name role pharmacyName')
                    .populate('receiver', 'name role pharmacyName');

                // Emit to receiver if online
                const receiverSocketId = onlineUsers.get(receiverId);
                if (receiverSocketId) {
                    io.to(receiverSocketId).emit('newMessage', populatedMsg);
                }

                // Emit back to sender (confirmation)
                socket.emit('messageSent', populatedMsg);

                // Create notification for receiver
                const senderName =
                    socket.user.role === 'pharmacist'
                        ? socket.user.pharmacyName
                        : socket.user.name;

                const notification = await Notification.create({
                    userId: receiverId,
                    type: 'message',
                    title: `New message from ${senderName}`,
                    body: messageText.substring(0, 80),
                    relatedId: conversationId,
                });

                // Room, not socket id: the receiver may have several tabs open,
                // and onlineUsers only ever holds their most recent socket.
                io.to(`user_${receiverId}`).emit('newNotification', notification);
            } catch (err) {
                console.error('sendMessage error:', err.message);
            }
        });

        // ── Mark Messages Read ────────────────────────────────────
        socket.on('markRead', async ({ conversationId }) => {
            try {
                const conversation = await Conversation.findById(conversationId);
                if (!conversation?.participants.some((participant) => participant.toString() === userId)) return;
                await Message.updateMany(
                    { conversationId, receiver: userId, read: false },
                    { $set: { read: true } }
                );
            } catch (err) {
                console.error('markRead error:', err.message);
            }
        });

        // ── Typing indicators ─────────────────────────────────────
        socket.on('typing', ({ conversationId, receiverId }) => {
            Conversation.findById(conversationId).then((conversation) => {
                const participantIds = conversation?.participants.map((participant) => participant.toString()) || [];
                const receiverSocketId = onlineUsers.get(receiverId);
                if (participantIds.includes(userId) && participantIds.includes(receiverId) && receiverSocketId) {
                    io.to(receiverSocketId).emit('userTyping', { conversationId, userId });
                }
            }).catch(() => {});
        });

        socket.on('stopTyping', ({ conversationId, receiverId }) => {
            Conversation.findById(conversationId).then((conversation) => {
                const participantIds = conversation?.participants.map((participant) => participant.toString()) || [];
                const receiverSocketId = onlineUsers.get(receiverId);
                if (participantIds.includes(userId) && participantIds.includes(receiverId) && receiverSocketId) {
                    io.to(receiverSocketId).emit('userStopTyping', { conversationId, userId });
                }
            }).catch(() => {});
        });

        // ── Disconnect ───────────────────────────────────────────
        socket.on('disconnect', () => {
            onlineUsers.delete(userId);
            io.emit('onlineUsers', Array.from(onlineUsers.keys()));
            console.log(`🔴 User disconnected: ${socket.user.name}`);
        });
    });

    return io;
};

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

        // Broadcast online status
        io.emit('onlineUsers', Array.from(onlineUsers.keys()));

        // ── Send Message ──────────────────────────────────────────
        socket.on('sendMessage', async (data) => {
            try {
                const { conversationId, receiverId, content } = data;
                if (!conversationId || !receiverId || !content) return;

                // Save message
                const message = await Message.create({
                    conversationId,
                    sender: userId,
                    receiver: receiverId,
                    content: content.trim(),
                });

                // Update conversation
                await Conversation.findByIdAndUpdate(conversationId, {
                    lastMessage: content.trim().substring(0, 100),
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
                    body: content.trim().substring(0, 80),
                    relatedId: conversationId,
                });

                if (receiverSocketId) {
                    io.to(receiverSocketId).emit('newNotification', notification);
                }
            } catch (err) {
                console.error('sendMessage error:', err.message);
            }
        });

        // ── Mark Messages Read ────────────────────────────────────
        socket.on('markRead', async ({ conversationId }) => {
            try {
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
            const receiverSocketId = onlineUsers.get(receiverId);
            if (receiverSocketId) {
                io.to(receiverSocketId).emit('userTyping', {
                    conversationId,
                    userId,
                });
            }
        });

        socket.on('stopTyping', ({ conversationId, receiverId }) => {
            const receiverSocketId = onlineUsers.get(receiverId);
            if (receiverSocketId) {
                io.to(receiverSocketId).emit('userStopTyping', {
                    conversationId,
                    userId,
                });
            }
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

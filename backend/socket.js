import { Server } from 'socket.io';
import cookieParser from 'cookie-parser';
import { verifyToken } from './utils/jwt.js';
import User from './models/User.js';
import Message from './models/Message.js';
import Conversation from './models/Conversation.js';
import Notification from './models/Notification.js';
import { assertSendable, LIVE_ORDER_STATUSES } from './utils/chatGuard.js';
import Order from './models/Order.js';
import { updatePosition, getRoute, progressFor } from './utils/routeStore.js';

// In-memory map: userId → socketId
const onlineUsers = new Map();

let io;

export const getIO = () => io;
export const getOnlineUsers = () => onlineUsers;

/**
 * Emit to a room without letting a dead socket layer break the caller.
 *
 * `getIO()` returns the raw `io` with no null guard, so a direct
 * `getIO().to(...).emit(...)` throws whenever the socket server is not up — in
 * tests, or before initSocket() runs. Every emit is decoration on an action that
 * has already succeeded, so a failure here must never turn a completed delivery
 * into a 500. Same reasoning as the guarded emit in utils/notify.js.
 */
export const emitTo = (room, event, payload) => {
    try {
        io.to(room).emit(event, payload);
        return true;
    } catch {
        return false;
    }
};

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

            // middleware/auth.js `protect` evicts a banned or suspended account
            // from every HTTP route, but this handshake did not — so an admin
            // could suspend a rider mid-shift and their socket would keep
            // receiving order offers until they happened to reload.
            if (user.role !== 'admin' && (user.isBanned || user.isSuspended)) {
                return next(new Error('Account is not active'));
            }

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

        // Riders join a room for their delivery zone. Targeted offers go to
        // `user_<riderId>` directly; this room is for anything addressed to a
        // whole zone's riders at once.
        if (socket.user.role === 'rider' && socket.user.zone) {
            socket.join(`rider_zone_${socket.user.zone}`);
        }

        // Admins watch every active delivery on the fleet map. There was no admin
        // room before this — every existing room is scoped to one pharmacy, one
        // zone or one person, none of which fits "everything, for an admin".
        if (socket.user.role === 'admin') {
            socket.join('admin_fleet');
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

                // Membership alone is not enough. This used to check only that both
                // parties belonged to the thread, which meant a rider who had
                // finished a delivery could keep messaging that customer forever —
                // dropping them from the contacts directory changed nothing, because
                // this emit only needs a conversationId the client already holds.
                const gate = await assertSendable(conversationId, userId, receiverId);
                if (!gate.ok) {
                    return socket.emit('messageError', { message: gate.message });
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

                // Room, not socket id. `onlineUsers` holds one socket per user, so
                // a recipient with two tabs open received the message in only one of
                // them — while the notification below, which already uses the room,
                // arrived in both.
                io.to(`user_${receiverId}`).emit('newMessage', populatedMsg);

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

        // ── Rider location ────────────────────────────────────────
        // The rider app advances an index into its cached route every 5 seconds
        // (position is simulated, same posture as everywhere else rider location
        // is used — see rider/RiderHome.jsx) and reports it here.
        //
        // Deliberately NOT broadcast to `rider_zone_<zone>` — that room holds
        // every rider in the area, and would leak one customer's rider's position
        // to riders who have nothing to do with that delivery. The three parties
        // who legitimately care are the customer, the pharmacy, and the fleet-wide
        // admin view.
        socket.on('rider_location', async ({ orderId, index }) => {
            try {
                if (socket.user.role !== 'rider') return;
                if (!orderId || !Number.isInteger(index)) return;

                const order = await Order.findById(orderId).select('riderId customerId pharmacistId orderStatus orderId');
                if (!order) return;
                if (String(order.riderId) !== userId) return;
                if (!LIVE_ORDER_STATUSES.includes(order.orderStatus)) return;
                if (!getRoute(orderId)) return;

                updatePosition(orderId, index);
                const progress = progressFor(orderId);
                if (!progress) return;

                const payload = {
                    orderId: String(order._id),
                    orderIdDisplay: order.orderId,
                    position: progress.position,
                    progress: progress.progress,
                    metresRemaining: progress.metresRemaining,
                    etaSeconds: progress.etaSeconds,
                };

                io.to(`user_${order.customerId}`).emit('rider_moved', payload);
                io.to(`pharmacy_${order.pharmacistId}`).emit('rider_moved', payload);
                io.to('admin_fleet').emit('rider_moved', payload);
            } catch (err) {
                console.error('rider_location error:', err.message);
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

import { Server } from 'socket.io';
import { verifyToken } from './utils/jwt.js';
import User from './models/User.js';
import { setRiderPosition, clearRiderPosition } from './utils/riderPositions.js';
import Message from './models/Message.js';
import Conversation from './models/Conversation.js';
import { previewUpdate } from './utils/chatPreview.js';
import Notification from './models/Notification.js';
import { assertSendable, LIVE_ORDER_STATUSES } from './utils/chatGuard.js';
import Order from './models/Order.js';
import CreditOverrideLog from './models/CreditOverrideLog.js';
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

/**
 * How many live sockets a room currently holds.
 *
 * Batch E2 asks one question the rest of the app never needed: "is the manager
 * reachable right now?" — because a credit override request that nobody can see
 * must fail instantly and tell the cashier to walk over, rather than leave them
 * watching a spinner for 60 seconds.
 *
 * Guarded like emitTo(): with the socket layer down the honest answer is zero
 * reachable devices, which routes the cashier to the in-person fallback. That
 * is the correct failure direction — the sale can still happen.
 */
export const socketsInRoom = async (room) => {
    try {
        const sockets = await io.in(room).fetchSockets();
        return sockets.map((s) => s.id);
    } catch {
        return [];
    }
};

/**
 * Drop every live socket belonging to a user, telling them why first.
 *
 * The handshake checks `isBanned`/`isSuspended` (see below), but only once, at
 * connect. Nothing in routes/admin.js emitted anything at all, so suspending a
 * rider mid-shift left their socket connected and still receiving delivery
 * offers, and the account state only bit on their next HTTP request — which for
 * an idle tab could be a minute away, or never. There is no token revocation
 * either, so this is what makes the eviction immediate.
 *
 * The disconnect is deferred a tick so the client renders the reason before its
 * transport goes away.
 */
export const revokeSession = (userId, { reason = '', code = 'SESSION_REVOKED' } = {}) => {
    const room = `user_${userId}`;
    emitTo(room, 'session_revoked', { reason, code });
    setTimeout(() => {
        try {
            io?.in(room).disconnectSockets(true);
        } catch {
            // Socket layer down; the HTTP guards still refuse the account.
        }
    }, 500);
};

/**
 * Tell a user their account state changed without ending their session.
 *
 * Approval, un-suspension and un-banning all previously left the user staring at
 * a "pending approval" screen until they reloaded, because nothing told the
 * client to re-read its own account.
 */
export const notifyAccountChanged = (userId, payload = {}) => {
    emitTo(`user_${userId}`, 'account_updated', payload);
};

export const initSocket = (server) => {
    const devOrigins = process.env.NODE_ENV === 'production'
        ? []
        : ['http://localhost:5173', 'http://localhost:5174'];

    const isAllowedOrigin = (origin) => {
        if (!origin) return true;
        const cleanOrigin = origin.replace(/\/$/, '');
        const cleanFrontendUrl = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
        if (devOrigins.includes(cleanOrigin)) return true;
        if (cleanFrontendUrl && cleanOrigin === cleanFrontendUrl) return true;
        if (cleanOrigin.endsWith('.vercel.app')) return true;
        return false;
    };

    io = new Server(server, {
        cors: {
            origin: (origin, callback) => {
                if (isAllowedOrigin(origin)) {
                    callback(null, true);
                } else {
                    callback(new Error(`CORS blocked for socket origin: ${origin}`));
                }
            },
            credentials: true,
        },
    });

    // Auth middleware – parse JWT from auth object, query, or cookie
    io.use(async (socket, next) => {
        try {
            let token = socket.handshake.auth?.token || socket.handshake.query?.token;

            if (!token && socket.handshake.headers.cookie) {
                const cookieHeader = socket.handshake.headers.cookie;
                const cookies = {};
                cookieHeader.split(';').forEach((c) => {
                    const [key, val] = c.trim().split('=');
                    cookies[key] = val;
                });
                token = cookies.token;
            }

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

    /**
     * The set of users this user actually shares a conversation with.
     *
     * Presence used to be `io.emit`, which handed every connected socket the
     * complete list of every online user's id — an enumerable directory of the
     * entire live user base, delivered to customers and riders alike. Those ids
     * are the input to POST /api/chat/conversations and GET /api/pharmacies/:id,
     * so it was a real reconnaissance primitive rather than an untidy broadcast.
     *
     * Every consumer only ever asks "is THIS counterparty online?", so scoping
     * the list to counterparties loses nothing.
     */
    const counterpartiesOf = async (userId) => {
        const convos = await Conversation.find({ participants: userId })
            .select('participants')
            .lean();
        const peers = new Set();
        for (const convo of convos) {
            for (const participant of convo.participants) {
                const id = participant.toString();
                if (id !== userId) peers.add(id);
            }
        }
        return peers;
    };

    /**
     * Tell this user who of theirs is online, and tell those people about them.
     *
     * Peers get a delta rather than a recomputed list so this stays one query per
     * connect/disconnect instead of one per peer.
     */
    const announcePresence = async (userId, online) => {
        try {
            const peers = await counterpartiesOf(userId);
            if (online) {
                io.to(`user_${userId}`).emit(
                    'onlineUsers',
                    [...peers].filter((id) => onlineUsers.has(id))
                );
            }
            for (const peerId of peers) {
                if (onlineUsers.has(peerId)) {
                    io.to(`user_${peerId}`).emit('presence', { userId, online });
                }
            }
        } catch (err) {
            console.error('presence error:', err.message);
        }
    };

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
            // Batch E2: a room of exactly this cashier's devices. `user_<id>`
            // would have worked for the emit, but the credit override flow also
            // needs to ask "is this till still connected?" on disconnect, and
            // that question has to be answerable for one cashier alone.
            socket.join(`cashier_${userId}`);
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

        // NOTE: there is deliberately no client-driven room join. Every room this
        // socket belongs to is derived from `socket.user` above, so a client
        // cannot ask to join someone else's. A `join_pharmacy_inventory` handler
        // used to exist for this, correctly gated but emitted by nobody — the
        // auto-joins already cover both the pharmacist and their cashiers.

        // Scoped to this user's own conversation counterparties — never io.emit.
        announcePresence(userId, true);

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

                // Update conversation. The reference is what the list preview
                // actually resolves from, so a later delete can reach it; the
                // string stays as the fallback for pre-existing rows.
                await Conversation.findByIdAndUpdate(conversationId, previewUpdate(message));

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

        // ── Rider position (Batches H1/H2) ────────────────────────
        // The rider app reports where it is — the browser's real GPS fix, or the
        // centre of the zone they picked after denying location — every 5s on a
        // delivery and every 30s when idle. Held in memory (utils/riderPositions.js)
        // so the dispatch broadcast can find riders within a radius of the
        // pharmacy; nothing here touches the database. This is NOT the
        // `rider_location` event below, which advances a simulated route index for
        // the customer's tracking map and is unrelated.
        let lastPositionAt = 0;
        socket.on('rider_location_update', ({ lat, lng, source } = {}) => {
            if (socket.user.role !== 'rider') return;
            if (typeof lat !== 'number' || typeof lng !== 'number') return;
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
            // The client's own timestamp is ignored: freshness is judged on the
            // server's clock, which a rider cannot set.
            const now = Date.now();
            if (now - lastPositionAt < 2000) return;
            lastPositionAt = now;

            setRiderPosition(userId, {
                lat, lng, socketId: socket.id,
                source: source === 'zone' ? 'zone' : 'gps',
            });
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

        // ── Typing indicators ─────────────────────────────────────
        //
        // Both events used to run a Conversation.findById per emit, and the
        // client emits `typing` on every keystroke — so a 200-character message
        // was 200 socket frames and 200 database reads, on an endpoint with no
        // rate limit of any kind. The membership answer cannot change mid-thread,
        // so it is cached per socket for the life of the connection.
        const participantCache = new Map();

        const participantsOf = async (conversationId) => {
            const key = String(conversationId);
            if (participantCache.has(key)) return participantCache.get(key);

            const conversation = await Conversation.findById(conversationId)
                .select('participants')
                .lean();
            const ids = (conversation?.participants || []).map((p) => p.toString());
            // Bounded so a socket cycling through conversation ids cannot grow
            // this without limit.
            if (participantCache.size > 200) participantCache.clear();
            participantCache.set(key, ids);
            return ids;
        };

        const relayTyping = async (event, { conversationId, receiverId }) => {
            if (!conversationId || !receiverId) return;
            try {
                const ids = await participantsOf(conversationId);
                if (!ids.includes(userId) || !ids.includes(String(receiverId))) return;
                // Room, not socket id: a recipient with two tabs open otherwise
                // saw the indicator in only one of them.
                io.to(`user_${receiverId}`).emit(event, { conversationId, userId });
            } catch {
                // A typing indicator is decoration; never surface a failure.
            }
        };

        socket.on('typing', (data) => relayTyping('userTyping', data || {}));
        socket.on('stopTyping', (data) => relayTyping('userStopTyping', data || {}));

        // ── Disconnect ───────────────────────────────────────────
        socket.on('disconnect', async () => {
            onlineUsers.delete(userId);
            clearRiderPosition(userId, socket.id);
            announcePresence(userId, false);
            console.log(`🔴 User disconnected: ${socket.user.name}`);

            // ── Batch E2: don't leave a credit override waiting on a till that
            // is gone ──
            //
            // The cashier's browser crashed, the tab closed, or the shop's
            // connection dropped. Nobody is going to act on an approval now, and
            // a manager approving into the void would mint a valid authorisation
            // to create debt that no one is watching. The background sweep would
            // catch it within five minutes; this closes it in seconds.
            //
            // Only when the LAST device goes: a cashier with the POS open in two
            // tabs closing one must not cancel the sale they are mid-way through
            // in the other. By the time 'disconnect' fires this socket has
            // already left its rooms, so an empty room means genuinely nobody.
            if (socket.user.role === 'cashier') {
                try {
                    const stillConnected = await socketsInRoom(`cashier_${userId}`);
                    if (stillConnected.length === 0) {
                        await CreditOverrideLog.updateMany(
                            { cashierId: socket.user._id, status: 'pending' },
                            { $set: { status: 'expired', resolvedAt: new Date(), denialReason: 'Cashier disconnected' } }
                        );
                    }
                } catch (err) {
                    // The sweep in utils/creditOverrideExpiry.js is the backstop.
                    console.error('override disconnect cleanup error:', err.message);
                }
            }
        });
    });

    return io;
};

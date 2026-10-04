import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { connectSocket, disconnectSocket } from '../services/socket';
import notificationService from '../services/notification.service';
import { showToast } from '../utils/toastStore';

const SocketContext = createContext(null);

// Maps a notification's type onto the toast's left-border colour.
const TOAST_VARIANT = {
    order_assigned: 'info',
    order_placed: 'info',
    order_confirmed: 'success',
    order_ready: 'warning',
    order_ready_for_pickup: 'warning',
    order_dispatched: 'info',
    order_delivered: 'success',
    order_picked_up: 'success',
    order_rejected: 'warning',
    shift_ended: 'info',
    account_warning: 'warning',
    message: 'info',
    // Rider delivery workflow.
    rider_order_offer: 'info',
    rider_offer_expired: 'warning',
    delivery_otp: 'success',
    return_otp: 'warning',
    order_returned: 'warning',
    rider_deposit_due: 'warning',
    rider_deposit_overdue: 'warning',
    rider_issue_reported: 'info',
    rider_approved: 'success',
    rider_rejected: 'warning',
    rider_resubmit_required: 'warning',
    rider_status_change: 'warning',
    // Reviews and the phone-sharing consent prompt.
    rider_review_received: 'success',
    rider_contact_request: 'info',
};

// Raw order statuses are snake_case for the pickup flow — never show them to a
// customer verbatim. 'Dispatched' is relabelled rather than replaced: the stored
// value is unchanged everywhere (transitions, guards, filters), only what a
// customer reads differs — see the Batch 4 plan for why introducing a second
// status for the same state would have frozen orders in it.
const STATUS_LABEL = {
    ready_for_pickup: 'Ready for Pickup',
    picked_up: 'Picked Up',
    Dispatched: 'Out for Delivery',
    available_for_pickup: 'Finding a rider',
};
const labelOf = (status) => STATUS_LABEL[status] || status;

export const useSocket = () => {
    const context = useContext(SocketContext);
    // Return safe defaults if used outside SocketProvider
    return context || {
        socket: null,
        onlineUsers: [],
        unreadNotifCount: 0,
        setUnreadNotifCount: () => {},
        refreshUnreadCount: () => {},
        newMessageFlag: null,
        orderUpdateFlag: null,
        inventoryUpdates: [],
        assignedOrders: [],
        pickupReady: null,
        riderOffers: [],
        broadcastOrders: [],
        dismissBroadcastOrder: () => {},
        bumpOrderUpdate: () => {},
        otpGenerated: null,
        otpReveal: null,
        returnOtp: null,
        contactShare: null,
        riderPosition: null,
        clearInventoryUpdate: () => {},
        clearAssignedOrder: () => {},
        clearPickupReady: () => {},
        clearRiderOffer: () => {},
        clearContactShare: () => {},
        clearRiderPosition: () => {},
    };
};

export const SocketProvider = ({ children }) => {
    const { user, isAuthenticated, logout, refreshUser } = useAuth();
    // The connect effect keys off this rather than the whole `user` object: every
    // refreshUser() produces a fresh object reference, which was tearing down and
    // reconnecting the socket — dropping every listener and re-running the initial
    // notification poll — on each focus event.
    const userId = user?._id ? String(user._id) : null;
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [unreadNotifCount, setUnreadNotifCount] = useState(0);
    const [newMessageFlag, setNewMessageFlag] = useState(null);
    const [orderUpdateFlag, setOrderUpdateFlag] = useState(null);
    const [socket, setSocket] = useState(null);
    const [inventoryUpdates, setInventoryUpdates] = useState([]);
    const [assignedOrders, setAssignedOrders] = useState([]);
    const [pickupReady, setPickupReady] = useState(null);
    // Rider delivery offers, queued the same way assignedOrders is. RiderHome is
    // the single draining consumer — two clearers would race, as the
    // clearAssignedOrder comment below explains.
    const [riderOffers, setRiderOffers] = useState([]);
    // Batch H1: the broadcast pool. Orders pushed to every nearby rider at once —
    // unlike riderOffers (one rider, one order) several can be live together, and
    // each is claimable by whichever rider taps Accept first. A card flagged
    // `taken` stays briefly so the loser sees "Already taken" rather than a
    // silent disappearance.
    const [broadcastOrders, setBroadcastOrders] = useState([]);
    // The customer's handover code, and the rider's prompt to ask for it. Only
    // ever one of each in flight, so these are single slots rather than queues.
    const [otpGenerated, setOtpGenerated] = useState(null);
    const [otpReveal, setOtpReveal] = useState(null);
    const [returnOtp, setReturnOtp] = useState(null);
    // The phone-sharing handshake, in both directions: the customer's prompt to
    // answer, and the rider's answer when it arrives. One slot, because a rider
    // holds one delivery at a time and the payload names its order either way.
    const [contactShare, setContactShare] = useState(null);
    // The rider's last reported point along their route, for Live Tracking and
    // the admin fleet map. One slot keyed by orderId inside the payload — the
    // consumer filters for the order it cares about, the same idiom otpGenerated
    // already uses.
    const [riderPosition, setRiderPosition] = useState(null);
    // Notification ids already surfaced as a toast, so the socket push and the
    // 30s poll never announce the same thing twice.
    const seenNotificationIds = useRef(new Set());

    // The account handlers below need the CURRENT logout/refreshUser, but neither
    // can be a dependency of the connect effect: `logout` is a fresh arrow on
    // every AuthContext render, so listing it would tear down and rebuild the
    // socket constantly — the reconnect storm the `userId` comment above exists
    // to avoid. Refs keep the handlers current without touching the deps.
    const authActions = useRef({ logout, refreshUser });
    useEffect(() => {
        authActions.current = { logout, refreshUser };
    }, [logout, refreshUser]);

    // Connect socket when authenticated
    useEffect(() => {
        if (isAuthenticated && userId) {
            const socket = connectSocket();
            setSocket(socket);

            // Scoped snapshot: only the people this user shares a conversation
            // with, sent once on connect. The server no longer broadcasts the
            // whole platform's online list to every socket.
            socket.on('onlineUsers', (users) => {
                setOnlineUsers(users);
            });

            // Deltas for that same set, so a counterparty going on or offline
            // does not cost a recomputed list per peer on the server.
            socket.on('presence', ({ userId: peerId, online }) => {
                if (!peerId) return;
                const id = String(peerId);
                setOnlineUsers((prev) => {
                    const has = prev.includes(id);
                    if (online) return has ? prev : [...prev, id];
                    return has ? prev.filter((existing) => existing !== id) : prev;
                });
            });

            socket.on('newNotification', (notification) => {
                setUnreadNotifCount((prev) => prev + 1);
                if (notification?._id) seenNotificationIds.current.add(String(notification._id));
                if (notification?.title) {
                    showToast({
                        title: notification.title,
                        message: notification.body || notification.message || '',
                        variant: TOAST_VARIANT[notification.type] || 'info',
                        // Keyed by id so the 30s poll below cannot raise a second
                        // toast for a notification the socket already announced.
                        key: notification._id ? String(notification._id) : undefined,
                    });
                }
            });

            socket.on('newMessage', (message) => {
                setNewMessageFlag(message);
            });

            // An admin banned, suspended or rejected this account. Nothing in
            // routes/admin.js used to emit at all, and there is no token
            // revocation, so the account stayed usable until its next HTTP
            // request happened to fire — for an idle tab, potentially never.
            socket.on('session_revoked', ({ reason, code }) => {
                showToast({
                    title:
                        code === 'ACCOUNT_BANNED'
                            ? 'Your account has been banned'
                            : code === 'ACCOUNT_REJECTED'
                                ? 'Your account was rejected'
                                : 'Your account has been suspended',
                    message: reason || 'Contact support for details.',
                    variant: 'warning',
                });
                authActions.current.logout();
            });

            // Approved, un-suspended or un-banned: the session stays, but the
            // client has to re-read its own account or it keeps rendering the
            // pending-approval screen.
            socket.on('account_updated', () => {
                authActions.current.refreshUser();
            });

            socket.on('order_update', (data) => {
                setOrderUpdateFlag(Date.now());
                // A toast rather than a blocking alert(): Live Tracking exists
                // precisely to be watched while a delivery progresses, and this
                // event fires three or four times per order — a modal dialog on
                // each one would interrupt the map every time.
                if (data?.status) {
                    showToast({
                        title: 'Order status updated',
                        message: labelOf(data.status),
                        variant: TOAST_VARIANT[`order_${data.status.toLowerCase()}`] || 'info',
                    });
                }
            });

            socket.on('pickup_ready', (data) => {
                // data: { orderId, orderIdDisplay, pickupAddress }
                setPickupReady(data);
                // Reuse the existing flag so trackorder.jsx refetches as it already
                // does for any other order update.
                setOrderUpdateFlag(Date.now());
            });

            socket.on('inventory_update', (data) => {
                // data: { medicineId, newStock, updatedBy, type: 'sale' }
                setInventoryUpdates(prev => [data, ...prev].slice(0, 50)); // keep last 50
            });

            socket.on('order_assigned', (data) => {
                // data: { orderId, orderIdDisplay, customerName, items, totalAmount, assignedAt }
                // Alerting is left to the consumer (cashier/MyOrders.jsx), which already
                // alerts once per item as it drains this queue — alerting here too would
                // show the same "New order assigned" popup twice for one real event.
                setAssignedOrders(prev => [data, ...prev]);
            });

            // ── Rider delivery ──
            socket.on('new_order_assigned', (data) => {
                // Queued, not alerted: RiderHome renders the offer as a modal with
                // its own countdown, and an alert() would block that from showing.
                setRiderOffers((prev) => [data, ...prev.filter((o) => o.orderId !== data.orderId)]);
            });

            socket.on('rider_offer_expired', (data) => {
                setRiderOffers((prev) => prev.filter((o) => o.orderId !== data.orderId));
            });

            // ── Rider-picks dispatch (Batch H1) ──
            socket.on('new_order_available', (data) => {
                // data: { orderId, orderIdDisplay, pharmacyName, customerArea,
                //         deliveryFee, riderEarnings, distanceKm, expiresAt }
                setBroadcastOrders((prev) => [data, ...prev.filter((o) => o.orderId !== data.orderId)]);
            });

            socket.on('order_taken', (data) => {
                setBroadcastOrders((prev) =>
                    prev.map((o) => (o.orderId === data.orderId ? { ...o, taken: true } : o))
                );
                setTimeout(() => {
                    setBroadcastOrders((prev) => prev.filter((o) => o.orderId !== data.orderId));
                }, 3000);
            });

            // Manager side: refetch is what changes the dashboard.
            socket.on('order_stuck', (data) => {
                setOrderUpdateFlag(Date.now());
                showToast({
                    title: 'Needs manual assignment',
                    message: `No rider accepted order ${data.orderIdDisplay || ''}`.trim(),
                    variant: 'warning',
                    key: `stuck-${data.orderId}`,
                    duration: 6000,
                });
            });

            socket.on('order_accepted', (data) => {
                setOrderUpdateFlag(Date.now());
                showToast({
                    title: 'Rider accepted',
                    message: `${data.riderName || 'A rider'} took the order`,
                    variant: 'success',
                    key: `accepted-${data.orderId}`,
                });
            });

            // Customer side: the existing order_update already refetches tracking.
            socket.on('rider_on_the_way', (data) => {
                setOrderUpdateFlag(Date.now());
                showToast({
                    title: 'Rider on the way',
                    message: `${data.riderName || 'Your rider'} is heading to the pharmacy`,
                    variant: 'success',
                    key: `rider-way-${data.orderId}`,
                });
            });

            socket.on('delivery_otp_generated', (data) => {
                setOtpGenerated(data);
                // The card lives inside the order list, so it has to refetch to
                // pick up the order's new otpActive flag.
                setOrderUpdateFlag(Date.now());
            });

            socket.on('delivery_otp_reveal', (data) => {
                // Only the prompt to ask — never the code itself. The backend does
                // not send the digits to the rider by design.
                setOtpReveal(data);
            });

            socket.on('return_otp_generated', (data) => {
                setReturnOtp(data);
                showToast({
                    title: 'Return incoming',
                    message: `${data.riderName || 'A rider'} is returning order ${data.orderIdDisplay} — code ${data.otp}`,
                    variant: 'warning',
                    key: `return-${data.orderId}`,
                    duration: 15000,
                });
            });

            // ── Phone-sharing consent ──
            socket.on('contact_share_request', (data) => {
                setContactShare({ ...data, kind: 'request' });
            });

            socket.on('contact_share_result', (data) => {
                setContactShare({ ...data, kind: 'result' });
                // The rider's order payload carries contactShareStatus and the
                // unmasked number, so the active-delivery panel has to refetch to
                // pick either of them up.
                setOrderUpdateFlag(Date.now());
            });

            // ── Live tracking ──
            socket.on('rider_moved', (data) => {
                // data: { orderId, orderIdDisplay, position: [lat,lng], progress,
                //         metresRemaining, etaSeconds }
                setRiderPosition(data);
            });

            socket.on('order_ready', (data) => {
                // data: { orderId, cashierName, status: 'Ready' }
                // The refetch is the point of this handler. Without it the event
                // raised a toast and nothing else, so the manager's Orders board
                // kept rendering the order as still being prepared — the Ready
                // badge, the rider dropdown and the Dispatch button all stayed in
                // their pre-Ready state until a manual page refresh.
                setOrderUpdateFlag(Date.now());
                // A toast rather than the old alert() — this fires while the
                // manager is mid-task and a modal dialog interrupted them.
                showToast({
                    title: 'Order Ready',
                    message: `Order #${data.orderId} is ready by ${data.cashierName}`,
                    variant: 'warning',
                });
            });

            // Poll as a fallback for a dropped socket. The first pass only seeds
            // `seen` — without that, every unread notification already waiting on
            // the account would toast at once on login.
            let seededSeen = false;
            const pollNotifications = async () => {
                try {
                    const res = await notificationService.getNotifications();
                    const list = res?.data || [];
                    setUnreadNotifCount(res?.unreadCount ?? list.filter((n) => !n.read).length);

                    list.forEach((n) => {
                        const id = String(n._id);
                        if (seenNotificationIds.current.has(id)) return;
                        seenNotificationIds.current.add(id);
                        if (seededSeen && !n.read) {
                            showToast({
                                title: n.title,
                                message: n.body || n.message || '',
                                variant: TOAST_VARIANT[n.type] || 'info',
                                key: id,
                            });
                        }
                    });
                    seededSeen = true;
                } catch {
                    // Offline or unauthenticated — the next tick retries.
                }
            };

            pollNotifications();
            const pollTimer = setInterval(pollNotifications, 30000);

            return () => {
                clearInterval(pollTimer);
                socket.off('onlineUsers');
                socket.off('presence');
                socket.off('session_revoked');
                socket.off('account_updated');
                socket.off('newNotification');
                socket.off('newMessage');
                socket.off('order_update');
                socket.off('inventory_update');
                socket.off('order_assigned');
                socket.off('order_ready');
                socket.off('pickup_ready');
                socket.off('new_order_assigned');
                socket.off('rider_offer_expired');
                socket.off('new_order_available');
                socket.off('order_taken');
                socket.off('order_stuck');
                socket.off('order_accepted');
                socket.off('rider_on_the_way');
                socket.off('delivery_otp_generated');
                socket.off('delivery_otp_reveal');
                socket.off('return_otp_generated');
                socket.off('contact_share_request');
                socket.off('contact_share_result');
                socket.off('rider_moved');
                disconnectSocket();
                setSocket(null);
            };
        }
        // A signed-out render still has to reset the socket handle.
        setSocket(null);
        return undefined;
    }, [isAuthenticated, userId]);

    const refreshUnreadCount = async () => {
        try {
            const res = await notificationService.getUnreadCount();
            setUnreadNotifCount(res.count || 0);
        } catch {
            // ignore
        }
    };

    const clearInventoryUpdate = (medicineId) => {
        setInventoryUpdates(prev => prev.filter(u => u.medicineId !== medicineId));
    };

    const clearAssignedOrder = (orderId) => {
        setAssignedOrders(prev => prev.filter(o => o.orderId !== orderId));
    };

    const clearPickupReady = () => setPickupReady(null);

    const clearRiderOffer = (orderId) => {
        setRiderOffers((prev) => prev.filter((o) => o.orderId !== orderId));
    };

    const dismissBroadcastOrder = (orderId) => {
        setBroadcastOrders((prev) => prev.filter((o) => o.orderId !== orderId));
    };

    // Lets a component outside this provider's own handlers (the rider's accept
    // button) trigger the same refetch an order_update event would.
    const bumpOrderUpdate = () => setOrderUpdateFlag(Date.now());

    const clearContactShare = () => setContactShare(null);
    const clearRiderPosition = () => setRiderPosition(null);

    const value = {
        socket,
        onlineUsers,
        unreadNotifCount,
        setUnreadNotifCount,
        refreshUnreadCount,
        newMessageFlag,
        orderUpdateFlag,
        inventoryUpdates,
        assignedOrders,
        pickupReady,
        riderOffers,
        broadcastOrders,
        otpGenerated,
        otpReveal,
        returnOtp,
        contactShare,
        riderPosition,
        clearInventoryUpdate,
        clearAssignedOrder,
        clearPickupReady,
        clearRiderOffer,
        dismissBroadcastOrder,
        bumpOrderUpdate,
        clearContactShare,
        clearRiderPosition,
    };

    return (
        <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
    );
};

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
};

// Raw order statuses are snake_case for the pickup flow — never show them to a
// customer verbatim.
const STATUS_LABEL = {
    ready_for_pickup: 'Ready for Pickup',
    picked_up: 'Picked Up',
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
        clearInventoryUpdate: () => {},
        clearAssignedOrder: () => {},
        clearPickupReady: () => {},
    };
};

export const SocketProvider = ({ children }) => {
    const { user, isAuthenticated } = useAuth();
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
    // Notification ids already surfaced as a toast, so the socket push and the
    // 30s poll never announce the same thing twice.
    const seenNotificationIds = useRef(new Set());

    // Connect socket when authenticated
    useEffect(() => {
        if (isAuthenticated && userId) {
            const socket = connectSocket();
            setSocket(socket);

            socket.on('onlineUsers', (users) => {
                setOnlineUsers(users);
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

            socket.on('order_update', (data) => {
                setOrderUpdateFlag(Date.now());
                if (data?.status) {
                    alert(`Order status updated to ${labelOf(data.status)}`);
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

            socket.on('order_ready', (data) => {
                // data: { orderId, cashierName, status: 'Ready' }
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
                socket.off('newNotification');
                socket.off('newMessage');
                socket.off('order_update');
                socket.off('inventory_update');
                socket.off('order_assigned');
                socket.off('order_ready');
                socket.off('pickup_ready');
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
        clearInventoryUpdate,
        clearAssignedOrder,
        clearPickupReady,
    };

    return (
        <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
    );
};

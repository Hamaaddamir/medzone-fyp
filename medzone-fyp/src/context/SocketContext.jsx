import { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { connectSocket, disconnectSocket } from '../services/socket';
import notificationService from '../services/notification.service';

const SocketContext = createContext(null);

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
        clearInventoryUpdate: () => {},
        clearAssignedOrder: () => {},
    };
};

export const SocketProvider = ({ children }) => {
    const { user, isAuthenticated } = useAuth();
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [unreadNotifCount, setUnreadNotifCount] = useState(0);
    const [newMessageFlag, setNewMessageFlag] = useState(null);
    const [orderUpdateFlag, setOrderUpdateFlag] = useState(null);
    const [socket, setSocket] = useState(null);
    const [inventoryUpdates, setInventoryUpdates] = useState([]);
    const [assignedOrders, setAssignedOrders] = useState([]);

    // Connect socket when authenticated
    useEffect(() => {
        if (isAuthenticated && user) {
            const socket = connectSocket();
            setSocket(socket);

            socket.on('onlineUsers', (users) => {
                setOnlineUsers(users);
            });

            socket.on('newNotification', () => {
                setUnreadNotifCount((prev) => prev + 1);
            });

            socket.on('newMessage', (message) => {
                setNewMessageFlag(message);
            });

            socket.on('order_update', (data) => {
                setOrderUpdateFlag(Date.now());
                if (data?.status) {
                    alert(`Order status updated to ${data.status}`);
                }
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
                alert(`Order #${data.orderId} is ready by ${data.cashierName}`);
            });

            // Fetch initial unread count
            notificationService.getUnreadCount()
                .then((res) => setUnreadNotifCount(res.count || 0))
                .catch(() => {});

            return () => {
                socket.off('onlineUsers');
                socket.off('newNotification');
                socket.off('newMessage');
                socket.off('order_update');
                socket.off('inventory_update');
                socket.off('order_assigned');
                socket.off('order_ready');
                disconnectSocket();
                setSocket(null);
            };
        }
    }, [isAuthenticated, user]);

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
        clearInventoryUpdate,
        clearAssignedOrder,
    };

    return (
        <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
    );
};

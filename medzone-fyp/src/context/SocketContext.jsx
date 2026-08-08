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
    };
};

export const SocketProvider = ({ children }) => {
    const { user, isAuthenticated } = useAuth();
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [unreadNotifCount, setUnreadNotifCount] = useState(0);
    const [newMessageFlag, setNewMessageFlag] = useState(null);
    const [orderUpdateFlag, setOrderUpdateFlag] = useState(null);
    const [socket, setSocket] = useState(null);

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

            // Fetch initial unread count
            notificationService.getUnreadCount()
                .then((res) => setUnreadNotifCount(res.count || 0))
                .catch(() => {});

            return () => {
                socket.off('onlineUsers');
                socket.off('newNotification');
                socket.off('newMessage');
                socket.off('order_update');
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

    const value = {
        socket,
        onlineUsers,
        unreadNotifCount,
        setUnreadNotifCount,
        refreshUnreadCount,
        newMessageFlag,
        orderUpdateFlag,
    };

    return (
        <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
    );
};

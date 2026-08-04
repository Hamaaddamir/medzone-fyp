import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { connectSocket, disconnectSocket, getSocket } from '../services/socket';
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
    };
};

export const SocketProvider = ({ children }) => {
    const { user, isAuthenticated } = useAuth();
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [unreadNotifCount, setUnreadNotifCount] = useState(0);
    const [newMessageFlag, setNewMessageFlag] = useState(null);
    const socketRef = useRef(null);

    // Connect socket when authenticated
    useEffect(() => {
        if (isAuthenticated && user) {
            const socket = connectSocket();
            socketRef.current = socket;

            socket.on('onlineUsers', (users) => {
                setOnlineUsers(users);
            });

            socket.on('newNotification', (notification) => {
                setUnreadNotifCount((prev) => prev + 1);
            });

            socket.on('newMessage', (message) => {
                setNewMessageFlag(message);
            });

            // Fetch initial unread count
            notificationService.getUnreadCount()
                .then((res) => setUnreadNotifCount(res.count || 0))
                .catch(() => {});

            return () => {
                socket.off('onlineUsers');
                socket.off('newNotification');
                socket.off('newMessage');
                disconnectSocket();
            };
        }
    }, [isAuthenticated, user]);

    const refreshUnreadCount = async () => {
        try {
            const res = await notificationService.getUnreadCount();
            setUnreadNotifCount(res.count || 0);
        } catch (e) {
            // ignore
        }
    };

    const value = {
        socket: socketRef.current || getSocket(),
        onlineUsers,
        unreadNotifCount,
        setUnreadNotifCount,
        refreshUnreadCount,
        newMessageFlag,
    };

    return (
        <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
    );
};

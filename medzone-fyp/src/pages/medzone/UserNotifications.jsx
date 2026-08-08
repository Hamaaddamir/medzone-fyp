import { useState, useEffect } from "react";
import { useSocket } from "../../context/SocketContext";
import notificationService from "../../services/notification.service";
import "../../styles/notifications.css";

function UserNotifications() {
    const { refreshUnreadCount, orderUpdateFlag } = useSocket();
    const [notifications, setNotifications] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        loadNotifications();
    }, []);

    // Reload notifications when a real-time order update arrives
    useEffect(() => {
        if (orderUpdateFlag) {
            loadNotifications();
        }
    }, [orderUpdateFlag]);

    const loadNotifications = async () => {
        try {
            const res = await notificationService.getNotifications();
            setNotifications(res.data || []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    const markAsRead = async (id) => {
        try {
            await notificationService.markAsRead(id);
            setNotifications((prev) =>
                prev.map((n) => (n._id === id ? { ...n, read: true } : n))
            );
            refreshUnreadCount();
        } catch (err) {
            console.error(err);
        }
    };

    const markAllAsRead = async () => {
        try {
            await notificationService.markAllAsRead();
            setNotifications((prev) =>
                prev.map((n) => ({ ...n, read: true }))
            );
            refreshUnreadCount();
        } catch (err) {
            console.error(err);
        }
    };

    const getIcon = (type) => {
        switch (type) {
            case "message":
                return "bi-chat-dots-fill";
            case "order_placed":
                return "bi-bag-plus-fill";
            case "order_confirmed":
                return "bi-check-circle-fill";
            case "order_dispatched":
                return "bi-truck";
            case "order_delivered":
                return "bi-box-seam-fill";
            case "order_rejected":
                return "bi-x-circle-fill";
            default:
                return "bi-bell-fill";
        }
    };

    const formatTime = (date) => {
        const d = new Date(date);
        const now = new Date();
        const diff = (now - d) / 1000;

        if (diff < 60) return "Just now";
        if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
        if (diff < 172800) return "Yesterday";
        return d.toLocaleDateString();
    };

    const hasUnread = notifications.some((n) => !n.read);

    return (
        <div className="notifications-page">
            <div className="notifications-header">
                <h2>
                    <i className="bi bi-bell-fill"></i>
                    Notifications
                </h2>
                {hasUnread && (
                    <button className="btn-mark-all" onClick={markAllAsRead}>
                        <i className="bi bi-check-all me-1"></i>
                        Mark all as read
                    </button>
                )}
            </div>

            {loading && (
                <div className="skeleton-list">
                    {[1, 2, 3].map((i) => (
                        <div className="skeleton-list-item" key={i}>
                            <div className="skeleton-avatar"></div>
                            <div className="skeleton-text">
                                <div className="skeleton-line medium"></div>
                                <div className="skeleton-line short"></div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {!loading && notifications.length === 0 && (
                <div className="notification-empty">
                    <i className="bi bi-bell-slash"></i>
                    <h3>No notifications yet</h3>
                    <p>
                        You'll receive notifications for messages and order
                        updates here.
                    </p>
                </div>
            )}

            {!loading && notifications.length > 0 && (
                <div className="notification-list">
                    {notifications.map((notif) => (
                        <div
                            key={notif._id}
                            className={`notification-card ${
                                !notif.read ? "unread" : ""
                            }`}
                            onClick={() => !notif.read && markAsRead(notif._id)}
                        >
                            <div
                                className={`notification-icon type-${notif.type}`}
                            >
                                <i className={`bi ${getIcon(notif.type)}`}></i>
                            </div>
                            <div className="notification-body">
                                <div className="notification-title">
                                    {notif.title}
                                </div>
                                <div className="notification-text">
                                    {notif.body}
                                </div>
                                <div className="notification-time">
                                    {formatTime(notif.createdAt)}
                                </div>
                            </div>
                            {!notif.read && (
                                <div className="notification-dot"></div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

export default UserNotifications;

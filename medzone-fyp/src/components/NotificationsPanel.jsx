import { useState, useEffect, useCallback } from 'react';
import notificationService from '../services/notification.service';
import { useSocket } from '../context/SocketContext';
import './NotificationsPanel.css';

// One list, reused by every role's notifications page. The roles differ only in
// their surrounding layout, so forking this five times would mean fixing every
// future bug five times.

const TYPE_META = {
  order_assigned: { icon: '📥', tone: 'info' },
  order_placed: { icon: '🛍️', tone: 'info' },
  order_confirmed: { icon: '✅', tone: 'success' },
  order_ready: { icon: '📦', tone: 'warning' },
  order_ready_for_pickup: { icon: '🏪', tone: 'warning' },
  order_dispatched: { icon: '🚚', tone: 'info' },
  order_delivered: { icon: '📬', tone: 'success' },
  order_picked_up: { icon: '🎉', tone: 'success' },
  order_rejected: { icon: '❌', tone: 'danger' },
  shift_ended: { icon: '🕐', tone: 'info' },
  account_warning: { icon: '⚠️', tone: 'warning' },
  message: { icon: '💬', tone: 'info' },
  general: { icon: '🔔', tone: 'info' },
};

const formatWhen = (value) => {
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

export default function NotificationsPanel({ title = '🔔 Notifications' }) {
  const { refreshUnreadCount, setUnreadNotifCount } = useSocket();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await notificationService.getNotifications();
      setItems(res?.data || []);
      setError('');
    } catch (err) {
      setError(err?.message || 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const unreadCount = items.filter((n) => !n.read).length;

  const markRead = async (notification) => {
    if (notification.read) return;
    setBusyId(notification._id);
    try {
      await notificationService.markAsRead(notification._id);
      setItems((prev) => prev.map((n) => (n._id === notification._id ? { ...n, read: true } : n)));
      // Drop the badge straight away, then reconcile with the server. Waiting
      // only on the round-trip left the dot visibly stuck after the row had
      // already flipped to read.
      setUnreadNotifCount((prev) => Math.max(0, prev - 1));
      refreshUnreadCount();
    } catch {
      // Leave the row unread — the next load reconciles it.
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    if (unreadCount === 0) return;
    try {
      await notificationService.markAllAsRead();
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadNotifCount(0);
      refreshUnreadCount();
    } catch {
      // Non-fatal.
    }
  };

  const remove = async (notification) => {
    setBusyId(notification._id);
    try {
      await notificationService.deleteNotification(notification._id);
      setItems((prev) => prev.filter((n) => n._id !== notification._id));
      if (!notification.read) {
        setUnreadNotifCount((prev) => Math.max(0, prev - 1));
        refreshUnreadCount();
      }
    } catch {
      // Non-fatal.
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="np-page">
        <h2 className="np-title">{title}</h2>
        <div className="np-list">
          {[1, 2, 3, 4].map((i) => (
            <div className="np-item" key={i}>
              <div className="np-skel np-skel-dot" />
              <div style={{ flex: 1 }}>
                <div className="np-skel" style={{ width: '55%', height: '15px', marginBottom: '8px' }} />
                <div className="np-skel" style={{ width: '35%', height: '12px' }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="np-page">
      <div className="np-head">
        <h2 className="np-title">
          {title}
          {unreadCount > 0 && <span className="np-unread-chip">{unreadCount} unread</span>}
        </h2>
        <button className="np-mark-all" onClick={markAllRead} disabled={unreadCount === 0}>
          Mark All Read
        </button>
      </div>

      {error && (
        <div className="np-empty">
          <div className="np-empty-icon">⚠️</div>
          <div className="np-empty-title">Couldn&apos;t load notifications</div>
          <div className="np-empty-text">{error}</div>
        </div>
      )}

      {!error && items.length === 0 && (
        <div className="np-empty">
          <div className="np-empty-icon">🔔</div>
          <div className="np-empty-title">No notifications yet</div>
          <div className="np-empty-text">Updates about your orders and shifts will appear here.</div>
        </div>
      )}

      {!error && items.length > 0 && (
        <div className="np-list">
          {items.map((n) => {
            const meta = TYPE_META[n.type] || TYPE_META.general;
            return (
              <div
                key={n._id}
                className={`np-item np-${meta.tone} ${n.read ? 'is-read' : 'is-unread'}`}
                onClick={() => markRead(n)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    markRead(n);
                  }
                }}
              >
                <span className="np-icon">{meta.icon}</span>
                <div className="np-body">
                  <div className="np-item-title">
                    {!n.read && <span className="np-dot" aria-label="Unread" />}
                    {n.title}
                  </div>
                  <div className="np-message">{n.body || n.message}</div>
                  <div className="np-when">{formatWhen(n.createdAt)}</div>
                </div>
                <div className="np-actions">
                  {!n.read && (
                    <button
                      className="np-act"
                      disabled={busyId === n._id}
                      onClick={(e) => {
                        e.stopPropagation();
                        markRead(n);
                      }}
                    >
                      Mark Read
                    </button>
                  )}
                  <button
                    className="np-act np-act-danger"
                    disabled={busyId === n._id}
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(n);
                    }}
                    aria-label="Delete notification"
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

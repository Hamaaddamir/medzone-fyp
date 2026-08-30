import { useState, useEffect } from 'react';
import api from '../services/api';
import { useSocket } from '../context/SocketContext';
import notificationService from '../services/notification.service';
import './cashier.css';

// Wording + icon per event type, so the feed reads as activity rather than
// raw status strings.
const EVENT_COPY = {
  assigned: { icon: '📥', verb: 'assigned to you' },
  preparing: { icon: '📦', verb: 'is being prepared' },
  ready: { icon: '🏪', verb: 'marked Ready for Pickup' },
  completed: { icon: '✅', verb: 'completed' },
  sale: { icon: '🏬', verb: 'walk-in sale completed' },
  rejected: { icon: '❌', verb: 'was rejected' },
};

const TYPE_PILL = {
  online: { cls: 'csh-pill-delivery', label: '🚚 Delivery' },
  pickup: { cls: 'csh-pill-pickup', label: '🏪 Pickup' },
  walkin: { cls: 'csh-pill-walkin', label: '🏬 Walk-in' },
};

// A completed order reads differently depending on how it was fulfilled.
const messageFor = (entry) => {
  const id = `Order #${entry.orderId || entry._id}`;
  if (entry.eventType === 'sale') return `${id} — walk-in sale completed`;
  if (entry.eventType === 'completed') {
    return entry.orderType === 'pickup'
      ? `${id} picked up by customer`
      : `${id} delivered`;
  }
  return `${id} ${EVENT_COPY[entry.eventType]?.verb || 'updated'}`;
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

export default function CashierNotifications() {
  const { assignedOrders, refreshUnreadCount, setUnreadNotifCount } = useSocket();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Per-row read state is local: this feed is derived from orders, not from the
  // Notification collection, so individual rows have no server-side read flag.
  // "Mark All Read" below additionally clears the real notifications that drive
  // the nav dot.
  const [readIds, setReadIds] = useState(() => new Set());

  const markRead = (id) => setReadIds((prev) => new Set(prev).add(id));
  const unreadCount = entries.filter((e) => !readIds.has(e._id)).length;

  // This feed is derived from orders, but the nav dot is driven by the real
  // Notification collection. Marking the feed read without clearing those left
  // the dot permanently lit, so the two are cleared together here.
  const markAllRead = async () => {
    setReadIds(new Set(entries.map((e) => e._id)));
    setUnreadNotifCount(0);
    try {
      await notificationService.markAllAsRead();
    } catch {
      // Non-fatal — the feed is still marked read locally.
    }
    refreshUnreadCount();
  };

  useEffect(() => {
    let ignore = false;
    const fetchFeed = async () => {
      try {
        const res = await api.get('/cashier/my-notifications');
        if (!ignore) {
          setEntries(res.data?.data || []);
          setError('');
        }
      } catch (err) {
        if (!ignore) setError(err.response?.data?.message || 'Failed to load notifications.');
      } finally {
        if (!ignore) setLoading(false);
      }
    };
    fetchFeed();
    return () => {
      ignore = true;
    };
    // Refetch when a new assignment arrives so the feed reflects it without a
    // manual reload. The socket queue is drained by MyOrders, not here.
  }, [assignedOrders.length]);

  if (loading) {
    return (
      <div className="csh-page">
        <h2 className="csh-page-title">🔔 Notifications</h2>
        <div className="csh-feed">
          {[1, 2, 3, 4].map((i) => (
            <div className="csh-feed-item" key={i}>
              <div className="csh-skeleton" style={{ width: '28px', height: '28px', borderRadius: '50%' }} />
              <div style={{ flex: 1 }}>
                <div className="csh-skeleton" style={{ width: '60%', height: '15px', marginBottom: '8px' }} />
                <div className="csh-skeleton" style={{ width: '38%', height: '12px' }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="csh-page">
      <div className="csh-stats-head">
        <h2 className="csh-page-title" style={{ margin: 0 }}>
          🔔 Activity
          {unreadCount > 0 && <span className="csh-unread-chip">{unreadCount} new</span>}
        </h2>
        <button className="csh-btn csh-btn-outline" onClick={markAllRead} disabled={unreadCount === 0}>
          Mark All Read
        </button>
      </div>

      {error && (
        <div className="csh-empty">
          <div className="csh-empty-icon">⚠️</div>
          <div className="csh-empty-title">Couldn&apos;t load notifications</div>
          <div className="csh-empty-text">{error}</div>
        </div>
      )}

      {!error && entries.length === 0 && (
        <div className="csh-empty">
          <div className="csh-empty-icon">🔔</div>
          <div className="csh-empty-title">No notifications yet</div>
          <div className="csh-empty-text">
            Orders assigned to you and sales you complete will show up here.
          </div>
        </div>
      )}

      {!error && entries.length > 0 && (
        <div className="csh-feed">
          {entries.map((entry) => {
            const pill = TYPE_PILL[entry.orderType] || TYPE_PILL.online;
            return (
              <div
                className={`csh-feed-item ${entry.eventType}${readIds.has(entry._id) ? ' is-read' : ''}`}
                key={entry._id}
              >
                <span className="csh-feed-icon">{EVENT_COPY[entry.eventType]?.icon || '🔔'}</span>
                <div className="csh-feed-body">
                  <div className="csh-feed-msg">{messageFor(entry)}</div>
                  <div className="csh-feed-meta">
                    <span className={`csh-pill ${pill.cls}`}>{pill.label}</span>
                    <span>{entry.customerName || 'Walk-in Customer'}</span>
                    <span>{formatWhen(entry.updatedAt)}</span>
                  </div>
                </div>
                <div className="csh-feed-right">
                  <span className="csh-feed-amount">Rs {entry.amount ?? 0}</span>
                  {!readIds.has(entry._id) && (
                    <button className="csh-feed-mark" onClick={() => markRead(entry._id)}>
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import notificationService from '../services/notification.service';
import { useSocket } from '../context/SocketContext';
import './rider.css';

// Which bootstrap icon and tint each notification type gets. Anything unlisted
// falls back to a neutral bell rather than rendering blank.
const ICONS = {
    rider_order_offer: { icon: 'bi-bell-fill', tint: '#3b82f6' },
    rider_offer_expired: { icon: 'bi-clock-history', tint: '#9ca3af' },
    order_dispatched: { icon: 'bi-truck', tint: '#3b82f6' },
    order_delivered: { icon: 'bi-check2-circle', tint: '#10b981' },
    order_returned: { icon: 'bi-arrow-return-left', tint: '#ef4444' },
    order_assigned: { icon: 'bi-person-check', tint: '#3b82f6' },
    rider_deposit_due: { icon: 'bi-cash-stack', tint: '#f59e0b' },
    rider_deposit_overdue: { icon: 'bi-exclamation-octagon', tint: '#ef4444' },
    account_warning: { icon: 'bi-exclamation-triangle', tint: '#f59e0b' },
    rider_status_change: { icon: 'bi-shield-exclamation', tint: '#f59e0b' },
    rider_approved: { icon: 'bi-patch-check', tint: '#10b981' },
    shift_ended: { icon: 'bi-power', tint: '#6b7280' },
};

export default function RiderNotifications() {
    const { setUnreadNotifCount } = useSocket();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await notificationService.getNotifications();
            setItems(res?.data || []);
            setError('');
        } catch {
            setError('Could not load your notifications');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const markAll = async () => {
        try {
            await notificationService.markAllAsRead();
            setItems((prev) => prev.map((n) => ({ ...n, read: true })));
            setUnreadNotifCount(0);
        } catch {
            setError('Could not mark them read');
        }
    };

    const unread = items.filter((n) => !n.read).length;

    return (
        <>
            <div className="rdr-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <p className="rdr-card-title" style={{ margin: 0 }}>
                        <i className="bi bi-bell"></i> Notifications
                    </p>
                    {unread > 0 && (
                        <button className="rdr-btn rdr-btn-outline" style={{ minHeight: 36, fontSize: 12.5 }} onClick={markAll}>
                            Mark all read
                        </button>
                    )}
                </div>
            </div>

            {error && <div className="rdr-card"><span className="rdr-error">{error}</span></div>}
            {loading && <div className="rdr-card"><span className="rdr-muted">Loading...</span></div>}

            {!loading && items.length === 0 && (
                <div className="rdr-card">
                    <div className="rdr-empty">
                        <span className="rdr-empty-icon">🔔</span>
                        <div className="rdr-empty-title">Nothing yet</div>
                        <div className="rdr-muted">Delivery offers and deposit reminders show up here.</div>
                    </div>
                </div>
            )}

            {items.map((n) => {
                const meta = ICONS[n.type] || { icon: 'bi-bell', tint: '#6b7280' };
                return (
                    <div className="rdr-card" key={n._id}
                        style={{ opacity: n.read ? 0.72 : 1, borderLeft: n.read ? undefined : '4px solid ' + meta.tint }}>
                        <div style={{ display: 'flex', gap: 11 }}>
                            <i className={'bi ' + meta.icon} style={{ color: meta.tint, fontSize: 19 }}></i>
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 800, fontSize: 13.5, color: '#111827' }}>{n.title}</div>
                                <div style={{ fontSize: 13, color: '#4b5563', marginTop: 3 }}>{n.body || n.message}</div>
                                <div className="rdr-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                                    {new Date(n.createdAt).toLocaleString()}
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })}
        </>
    );
}

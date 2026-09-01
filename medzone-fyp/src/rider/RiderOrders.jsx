import { useCallback, useEffect, useState } from 'react';
import riderService from '../services/rider.service';
import { useSocket } from '../context/SocketContext';
import { getOrderItems } from '../utils/orderItems';
import './rider.css';

const money = (v) => `Rs ${(Number(v) || 0).toLocaleString()}`;

export default function RiderOrders() {
    const { orderUpdateFlag } = useSocket();
    const [scope, setScope] = useState('today');
    const [week, setWeek] = useState('');
    const [weeks, setWeeks] = useState([]);
    const [orders, setOrders] = useState([]);
    const [summary, setSummary] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [openId, setOpenId] = useState(null);

    // The week dropdown is populated from the payments endpoint, which already
    // groups the ledger by settlement week — no second aggregation needed.
    useEffect(() => {
        let active = true;
        riderService.getPayments()
            .then((res) => {
                if (!active) return;
                const current = res.data?.currentWeek?.settlementWeekId;
                const past = (res.data?.pastSettlements || []).map((w) => w.settlementWeekId);
                setWeeks([current, ...past].filter(Boolean));
            })
            .catch(() => { /* the dropdown just stays limited to today */ });
        return () => { active = false; };
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const params = scope === 'week' && week ? { scope: 'week', week } : { scope: 'today' };
            const res = await riderService.getDeliveries(params);
            setOrders(res.data || []);
            setSummary(res.summary || null);
        } catch (err) {
            setError(err.message || 'Could not load your orders');
        } finally {
            setLoading(false);
        }
    }, [scope, week]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => { if (orderUpdateFlag) load(); }, [orderUpdateFlag, load]);

    const statusBadge = (o) => {
        if (o.orderStatus === 'Delivered') return { cls: 'rdr-badge-delivered', label: 'Delivered' };
        if (o.orderStatus === 'Returned') return { cls: 'rdr-badge-returned', label: 'Returned' };
        return { cls: 'rdr-badge-live', label: o.orderStatus };
    };

    return (
        <>
            <div className="rdr-filters">
                <button className={`rdr-filter${scope === 'today' ? ' active' : ''}`}
                    onClick={() => { setScope('today'); setWeek(''); }}>
                    Today
                </button>
                <button className={`rdr-filter${scope === 'week' ? ' active' : ''}`}
                    onClick={() => { setScope('week'); setWeek(weeks[0] || ''); }}>
                    By week
                </button>
            </div>

            {scope === 'week' && (
                <div className="rdr-field">
                    <label>Settlement week</label>
                    <select value={week} onChange={(e) => setWeek(e.target.value)}>
                        {weeks.length === 0 && <option value="">No weeks yet</option>}
                        {weeks.map((w) => <option key={w} value={w}>{w}</option>)}
                    </select>
                </div>
            )}

            {summary && (
                <div className="rdr-card">
                    <p className="rdr-card-title">
                        <i className="bi bi-graph-up"></i>
                        {scope === 'week' ? `Week ${summary.settlementWeekId}` : "Today's summary"}
                    </p>
                    <div className="rdr-row"><span>Deliveries completed</span><span>{summary.deliveries}</span></div>
                    {summary.returned > 0 && (
                        <div className="rdr-row"><span>Returned</span><span>{summary.returned}</span></div>
                    )}
                    <div className="rdr-row"><span>COD collected</span><span>{money(summary.codCollected)}</span></div>
                    <div className="rdr-row"><span>Delivery fees (gross)</span><span>{money(summary.grossFees)}</span></div>
                    <div className="rdr-row"><span>MedZone commission (10%)</span><span>−{money(summary.medzoneCommission)}</span></div>
                    <div className="rdr-row total"><span>Your earnings (90%)</span><span>{money(summary.riderEarnings)}</span></div>
                </div>
            )}

            {error && <div className="rdr-card"><span className="rdr-error">{error}</span></div>}
            {loading && <div className="rdr-card"><span className="rdr-muted">Loading…</span></div>}

            {!loading && orders.length === 0 && (
                <div className="rdr-card">
                    <div className="rdr-empty">
                        <span className="rdr-empty-icon">📦</span>
                        <div className="rdr-empty-title">No deliveries yet</div>
                        <div className="rdr-muted">
                            {scope === 'today' ? 'Completed deliveries will show up here.' : 'Nothing in this week.'}
                        </div>
                    </div>
                </div>
            )}

            {orders.map((o) => {
                const badge = statusBadge(o);
                const open = openId === o._id;
                return (
                    <div className="rdr-card" key={o._id}
                        onClick={() => setOpenId(open ? null : o._id)}
                        style={{ cursor: 'pointer' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <strong style={{ fontSize: 14 }}>{o.orderId}</strong>
                            <span className={`rdr-badge ${badge.cls}`}>{badge.label}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginTop: 7, flexWrap: 'wrap' }}>
                            <span className={`rdr-badge ${o.isCod ? 'rdr-badge-cod' : 'rdr-badge-paid'}`}>
                                {o.isCod ? 'COD' : 'Prepaid'}
                            </span>
                            <span className="rdr-badge rdr-badge-zone">{money(o.totalAmount)}</span>
                        </div>

                        <div className="rdr-row" style={{ marginTop: 8 }}>
                            <span>Delivery fee</span><span>{money(o.deliveryFee)}</span>
                        </div>
                        <div className="rdr-row">
                            <span>Your 90% cut</span><span>{money(o.riderEarning)}</span>
                        </div>

                        {open && (
                            <>
                                <div className="rdr-row"><span>Customer</span><span>{o.customerName}</span></div>
                                <div className="rdr-row">
                                    <span>Delivered</span>
                                    <span>{o.riderDeliveredAt ? new Date(o.riderDeliveredAt).toLocaleString() : '—'}</span>
                                </div>
                                <div className="rdr-row">
                                    <span>Deposit</span><span>{o.depositStatus}</span>
                                </div>
                                <div className="rdr-row">
                                    <span>Settlement week</span><span>{o.settlement_week_id || '—'}</span>
                                </div>
                                <p className="rdr-card-title" style={{ marginTop: 12 }}>
                                    <i className="bi bi-capsule"></i> Items
                                </p>
                                {getOrderItems(o).map((item, i) => (
                                    <div className="rdr-item" key={item.medicineId || i}>
                                        <span>{item.name}</span>
                                        <span className="rdr-item-qty">×{item.quantity}</span>
                                    </div>
                                ))}
                            </>
                        )}

                        <div className="rdr-muted" style={{ marginTop: 8, textAlign: 'center', fontSize: 11.5 }}>
                            {open ? 'Tap to collapse' : 'Tap for details'}
                        </div>
                    </div>
                );
            })}
        </>
    );
}

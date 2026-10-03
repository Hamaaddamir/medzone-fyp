import { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import './AdminPages.css';

const money = (value) => `Rs ${(Number(value) || 0).toLocaleString()}`;
const MAX_SCREENSHOT_SIZE = 5 * 1024 * 1024; // 5MB, matching the backend's uploadSettlementProof limit

function WeeklySettlement() {
    const [week, setWeek] = useState('');
    const [availableWeeks, setAvailableWeeks] = useState([]);
    const [weekInfo, setWeekInfo] = useState(null);
    const [riders, setRiders] = useState([]);
    const [pharmacies, setPharmacies] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // { type: 'rider'|'pharmacy', id, name, amount, force } — drives the proof modal
    const [pendingSettle, setPendingSettle] = useState(null);
    const [transactionRef, setTransactionRef] = useState('');
    const [screenshot, setScreenshot] = useState(null);
    const [screenshotError, setScreenshotError] = useState('');
    const [notes, setNotes] = useState('');
    const [modalError, setModalError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    // { pharmacyId, name } of the pharmacy whose orders modal is open, plus a
    // cache of what was fetched for it — reopening the same pharmacy is instant.
    const [viewOrdersFor, setViewOrdersFor] = useState(null);
    const [pharmacyOrders, setPharmacyOrders] = useState({});
    const [ordersLoading, setOrdersLoading] = useState(false);

    const [showHistory, setShowHistory] = useState(false);
    const [history, setHistory] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);

    const fetchWeek = useCallback(async (weekParam) => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/admin/settlements', { params: weekParam ? { week: weekParam } : undefined });
            const data = res.data;
            setWeek(data.week || '');
            setAvailableWeeks(data.availableWeeks || []);
            setWeekInfo(data.weekInfo || null);
            setRiders(data.riders || []);
            setPharmacies(data.pharmacies || []);
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load settlement data');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchWeek(); }, [fetchWeek]);

    // A week that hasn't ended yet can still be settled, but only with an
    // explicit override — matching the 400 the server itself returns without
    // ?force=true. Surfaced as a warning inside the modal itself (see below)
    // rather than a blocking window.confirm(), which some embedded browsers
    // silently auto-dismiss — that made the modal appear to never open.
    const weekIsOver = weekInfo ? new Date() >= new Date(`${weekInfo.weekEnd}T23:59:59+05:00`) : true;

    const openSettleModal = (type, id, name, amount) => {
        setTransactionRef('');
        setScreenshot(null);
        setScreenshotError('');
        setNotes('');
        setModalError('');
        setPendingSettle({ type, id, name, amount, force: !weekIsOver });
    };

    const handleScreenshotChange = (file) => {
        if (!file) {
            setScreenshot(null);
            setScreenshotError('');
            return;
        }
        if (!file.type.startsWith('image/')) {
            setScreenshotError('Only image files are allowed');
            return;
        }
        if (file.size > MAX_SCREENSHOT_SIZE) {
            setScreenshotError('File must be 5MB or smaller');
            return;
        }
        setScreenshot(file);
        setScreenshotError('');
    };

    const canSubmitSettlement = transactionRef.trim() && screenshot && !screenshotError;

    const submitSettlement = async () => {
        if (!pendingSettle || !canSubmitSettlement) return;
        setModalError('');
        setSubmitting(true);
        try {
            const payload = new FormData();
            payload.append('transactionRef', transactionRef.trim());
            payload.append('notes', notes.trim());
            payload.append('screenshot', screenshot);

            const path = pendingSettle.type === 'rider'
                ? `/admin/settlements/settle-rider/${pendingSettle.id}`
                : `/admin/settlements/settle-pharmacy/${pendingSettle.id}`;

            await api.put(path, payload, {
                params: { week, force: pendingSettle.force ? 'true' : undefined },
                headers: { 'Content-Type': 'multipart/form-data' },
            });

            setPendingSettle(null);
            await fetchWeek(week);
        } catch (err) {
            setModalError(err.response?.data?.message || 'Failed to settle');
        } finally {
            setSubmitting(false);
        }
    };

    const openOrdersModal = async (pharmacyId, name) => {
        setViewOrdersFor({ pharmacyId, name });
        if (pharmacyOrders[pharmacyId]) return; // already cached
        setOrdersLoading(true);
        try {
            const res = await api.get(`/admin/settlements/pharmacy/${pharmacyId}/orders`, { params: { week } });
            setPharmacyOrders((prev) => ({ ...prev, [pharmacyId]: res.data?.data || [] }));
        } catch {
            setPharmacyOrders((prev) => ({ ...prev, [pharmacyId]: [] }));
        } finally {
            setOrdersLoading(false);
        }
    };

    const openHistory = async () => {
        setShowHistory(true);
        setHistoryLoading(true);
        try {
            const res = await api.get('/admin/settlements/history', { params: { week } });
            setHistory(res.data?.data || []);
        } catch {
            setHistory([]);
        } finally {
            setHistoryLoading(false);
        }
    };

    const riderTotals = riders.reduce(
        (acc, r) => ({ earnings: acc.earnings + r.earnings, netPayout: acc.netPayout + r.netPayout }),
        { earnings: 0, netPayout: 0 }
    );
    const pharmacyTotals = pharmacies.reduce(
        (acc, p) => ({ totalSales: acc.totalSales + p.totalSales }),
        { totalSales: 0 }
    );

    const allSettled = (riders.length > 0 || pharmacies.length > 0)
        && riders.every((r) => r.settled) && pharmacies.every((p) => p.settled);
    const weekStatus = allSettled
        ? { text: '(settled)', color: '#059669' }
        : weekIsOver
            ? { text: '(ready to settle)', color: '#059669' }
            : { text: '(opens Friday)', color: '#6b7280' };

    const statusCell = (entry) => (
        <>
            <span className={`badge ${entry.settled ? 'approved' : 'pending'}`}>
                {entry.settled ? '✅ Settled' : '⏳ Pending'}
            </span>
            {entry.settled && entry.proof && (
                <div style={{ fontSize: '0.72rem', color: '#6b7280', marginTop: 3 }}>
                    Locked — settled on {new Date(entry.proof.settledAt).toLocaleDateString()} by {entry.proof.settledByName}
                </div>
            )}
            {entry.driftAmount > 0 && (
                <div style={{ fontSize: '0.72rem', color: '#92400e', marginTop: 3 }}>
                    ⚠ Rs {entry.driftAmount} in new activity since settlement
                </div>
            )}
        </>
    );

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Weekly Settlement</h1>
                <p>Batch payout for riders and pharmacies, one settlement cycle at a time</p>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="filter-bar">
                <div className="filter-group">
                    <label>Settlement week:</label>
                    <select value={week} onChange={(e) => fetchWeek(e.target.value)}>
                        {availableWeeks.length === 0 && <option value="">No weeks yet</option>}
                        {availableWeeks.map((w) => (
                            <option key={w} value={w}>{w}</option>
                        ))}
                    </select>
                </div>
                {weekInfo && (
                    <div className="filter-group">
                        <label>Range:</label>
                        <span>
                            {weekInfo.weekStart} – {weekInfo.weekEnd} · Settlement Day: {weekInfo.settlementDay}{' '}
                            <span style={{ color: weekStatus.color, fontWeight: 700, marginLeft: 4 }}>{weekStatus.text}</span>
                        </span>
                    </div>
                )}
                <button type="button" className="btn-approve" style={{ marginLeft: 'auto' }} onClick={openHistory}>
                    🕘 History
                </button>
            </div>

            {loading ? (
                <div className="admin-loading">Loading…</div>
            ) : !week ? (
                <div className="empty-state">
                    <div className="empty-icon">🧾</div>
                    <p>No settlement weeks have any activity yet.</p>
                </div>
            ) : (
                <>
                    <div className="page-header" style={{ marginTop: 24 }}>
                        <h1 style={{ fontSize: '1.1rem' }}>Riders</h1>
                    </div>

                    {/* Rider Earnings Summary Cards */}
                    <div className="stats-row" style={{ marginBottom: 14 }}>
                        <div className="stat-card primary with-icon">
                            <div className="stat-icon-circle icon-blue"><i className="bi bi-scooter"></i></div>
                            <div className="stat-info">
                                <h3>Total Riders</h3>
                                <p className="stat-number">{riders.length}</p>
                                <span className="stat-label">Active this week</span>
                            </div>
                        </div>
                        <div className="stat-card warning with-icon">
                            <div className="stat-icon-circle icon-amber"><i className="bi bi-cash"></i></div>
                            <div className="stat-info">
                                <h3>Rider Earnings</h3>
                                <p className="stat-number">{money(riderTotals.earnings)}</p>
                                <span className="stat-label">Gross earnings</span>
                            </div>
                        </div>
                        <div className="stat-card success with-icon">
                            <div className="stat-icon-circle icon-green"><i className="bi bi-wallet2"></i></div>
                            <div className="stat-info">
                                <h3>Net Payout</h3>
                                <p className="stat-number">{money(riderTotals.netPayout)}</p>
                                <span className="stat-label">After 10% commission</span>
                            </div>
                        </div>
                    </div>

                    {riders.length === 0 ? (
                        <p className="no-data">No rider earnings for this week</p>
                    ) : (
                        <>
                            {/* Desktop table */}
                            <div className="table-container desktop-only">
                                <table className="user-table">
                                    <thead>
                                        <tr>
                                            <th><i className="bi bi-person" /> Rider</th>
                                            <th><i className="bi bi-box-seam" /> Deliveries</th>
                                            <th><i className="bi bi-cash" /> Earnings</th>
                                            <th><i className="bi bi-percent" /> Commission (10%)</th>
                                            <th><i className="bi bi-wallet2" /> Net Payout</th>
                                            <th><i className="bi bi-flag" /> Status</th>
                                            <th><i className="bi bi-sliders" /> Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {riders.map((r) => (
                                            <tr key={r.riderId} className={r.settled ? 'row-settled' : ''}>
                                                <td><strong>{r.name}</strong></td>
                                                <td>{r.deliveries}</td>
                                                <td>{money(r.earnings)}</td>
                                                <td>{money(r.commission)}</td>
                                                <td>{money(r.netPayout)}</td>
                                                <td>{statusCell(r)}</td>
                                                <td>
                                                    {r.settled ? (
                                                        <button type="button" className="btn-approve" disabled style={{ opacity: 0.6, cursor: 'not-allowed' }}>
                                                            Settled ✅
                                                        </button>
                                                    ) : (
                                                        <button
                                                            className="btn-approve"
                                                            onClick={() => openSettleModal('rider', r.riderId, r.name, r.netPayout)}
                                                        >
                                                            💰 Settle
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr>
                                            <td>Totals</td>
                                            <td></td>
                                            <td>{money(riderTotals.earnings)}</td>
                                            <td></td>
                                            <td>{money(riderTotals.netPayout)}</td>
                                            <td colSpan={2}></td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>

                            {/* Mobile stacked cards */}
                            <div className="mobile-records admin-card-body" style={{ padding: 0, marginBottom: 20 }}>
                                {riders.map((r) => (
                                    <div className={`mobile-record ${r.settled ? 'row-settled' : ''}`} key={r.riderId}>
                                        <div className="mobile-record-head">
                                            <div>
                                                <div className="mobile-record-title">{r.name}</div>
                                            </div>
                                            {statusCell(r)}
                                        </div>
                                        <div className="mobile-record-rows">
                                            <div className="mobile-record-row">
                                                <span className="label">Deliveries</span>
                                                <span className="value">{r.deliveries}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Gross Earnings</span>
                                                <span className="value">{money(r.earnings)}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Commission (10%)</span>
                                                <span className="value">{money(r.commission)}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Net Payout</span>
                                                <span className="value cell-amount">{money(r.netPayout)}</span>
                                            </div>
                                        </div>
                                        <div style={{ marginTop: 12 }}>
                                            {r.settled ? (
                                                <button type="button" className="btn-approve" disabled style={{ width: '100%', opacity: 0.6, cursor: 'not-allowed' }}>
                                                    Settled ✅
                                                </button>
                                            ) : (
                                                <button
                                                    className="btn-approve"
                                                    style={{ width: '100%', padding: '10px' }}
                                                    onClick={() => openSettleModal('rider', r.riderId, r.name, r.netPayout)}
                                                >
                                                    💰 Settle Payout
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}

                    <div className="page-header" style={{ marginTop: 32 }}>
                        <h1 style={{ fontSize: '1.1rem' }}>Pharmacies</h1>
                    </div>

                    {/* Pharmacy Earnings Summary Cards */}
                    <div className="stats-row" style={{ marginBottom: 14 }}>
                        <div className="stat-card primary with-icon">
                            <div className="stat-icon-circle icon-blue"><i className="bi bi-hospital"></i></div>
                            <div className="stat-info">
                                <h3>Total Pharmacies</h3>
                                <p className="stat-number">{pharmacies.length}</p>
                                <span className="stat-label">Settling this week</span>
                            </div>
                        </div>
                        <div className="stat-card success with-icon">
                            <div className="stat-icon-circle icon-green"><i className="bi bi-cash-stack"></i></div>
                            <div className="stat-info">
                                <h3>Total Sales</h3>
                                <p className="stat-number">{money(pharmacyTotals.totalSales)}</p>
                                <span className="stat-label">Pharmacy medicines</span>
                            </div>
                        </div>
                    </div>

                    {pharmacies.length === 0 ? (
                        <p className="no-data">No pharmacy sales for this week</p>
                    ) : (
                        <>
                            {/* Desktop table */}
                            <div className="table-container desktop-only">
                                <table className="user-table">
                                    <thead>
                                        <tr>
                                            <th><i className="bi bi-shop" /> Pharmacy</th>
                                            <th><i className="bi bi-box-seam" /> Delivery Orders</th>
                                            <th><i className="bi bi-cash-stack" /> Medicine Total</th>
                                            <th><i className="bi bi-flag" /> Status</th>
                                            <th><i className="bi bi-sliders" /> Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {pharmacies.map((p) => (
                                            <tr key={p.pharmacyId} className={p.settled ? 'row-settled' : ''}>
                                                <td>
                                                    <strong>{p.name}</strong>
                                                    <button
                                                        type="button"
                                                        className="settled-note"
                                                        style={{ marginLeft: 8, background: 'none', border: 'none', cursor: 'pointer', color: '#059669' }}
                                                        onClick={() => openOrdersModal(p.pharmacyId, p.name)}
                                                    >
                                                        ▸ View orders
                                                    </button>
                                                </td>
                                                <td>{p.orders}</td>
                                                <td>{money(p.totalSales)}</td>
                                                <td>{statusCell(p)}</td>
                                                <td>
                                                    {p.settled ? (
                                                        <button type="button" className="btn-approve" disabled style={{ opacity: 0.6, cursor: 'not-allowed' }}>
                                                            Settled ✅
                                                        </button>
                                                    ) : (
                                                        <button
                                                            className="btn-approve"
                                                            onClick={() => openSettleModal('pharmacy', p.pharmacyId, p.name, p.totalSales)}
                                                        >
                                                            💰 Settle
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr>
                                            <td>Totals</td>
                                            <td></td>
                                            <td>{money(pharmacyTotals.totalSales)}</td>
                                            <td colSpan={2}></td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>

                            {/* Mobile stacked cards */}
                            <div className="mobile-records admin-card-body" style={{ padding: 0 }}>
                                {pharmacies.map((p) => (
                                    <div className={`mobile-record ${p.settled ? 'row-settled' : ''}`} key={p.pharmacyId}>
                                        <div className="mobile-record-head">
                                            <div>
                                                <div className="mobile-record-title">{p.name}</div>
                                                <button
                                                    type="button"
                                                    className="settled-note"
                                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#059669', padding: 0, marginTop: 4, display: 'inline-block' }}
                                                    onClick={() => openOrdersModal(p.pharmacyId, p.name)}
                                                >
                                                    ▸ View orders
                                                </button>
                                            </div>
                                            {statusCell(p)}
                                        </div>
                                        <div className="mobile-record-rows">
                                            <div className="mobile-record-row">
                                                <span className="label">Delivery Orders</span>
                                                <span className="value">{p.orders}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Medicine Total</span>
                                                <span className="value cell-amount">{money(p.totalSales)}</span>
                                            </div>
                                        </div>
                                        <div style={{ marginTop: 12 }}>
                                            {p.settled ? (
                                                <button type="button" className="btn-approve" disabled style={{ width: '100%', opacity: 0.6, cursor: 'not-allowed' }}>
                                                    Settled ✅
                                                </button>
                                            ) : (
                                                <button
                                                    className="btn-approve"
                                                    style={{ width: '100%', padding: '10px' }}
                                                    onClick={() => openSettleModal('pharmacy', p.pharmacyId, p.name, p.totalSales)}
                                                >
                                                    💰 Settle Sales
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </>
            )}

            {/* ── Settlement proof modal ── */}
            {pendingSettle && (
                <div
                    onClick={() => !submitting && setPendingSettle(null)}
                    style={{
                        position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 20,
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 420, padding: '22px 24px' }}
                    >
                        <h3 style={{ margin: '0 0 4px' }}>Settle Payment — {pendingSettle.name}</h3>
                        <p style={{ color: '#374151', fontSize: '0.95rem', fontWeight: 700, margin: '0 0 8px' }}>
                            Amount: {money(pendingSettle.amount)}
                        </p>

                        {pendingSettle.force && (
                            <div style={{ background: '#fef3c7', color: '#92400e', borderRadius: 8, padding: '8px 10px', fontSize: '0.78rem', marginBottom: 14 }}>
                                ⚠ This settlement week hasn't ended yet (ends {weekInfo?.weekEnd}). Confirming will settle it early.
                            </div>
                        )}

                        <div className="modal-form-group">
                            <label>Transaction Reference *</label>
                            <input
                                value={transactionRef}
                                placeholder="JazzCash/EasyPaisa/Bank ref number"
                                onChange={(e) => setTransactionRef(e.target.value)}
                                style={{ width: '100%', padding: '9px 12px', border: '2px solid #e5e7eb', borderRadius: 10, boxSizing: 'border-box' }}
                            />
                        </div>

                        <div className="modal-form-group">
                            <label>Payment Screenshot *</label>
                            <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp,image/gif"
                                onChange={(e) => handleScreenshotChange(e.target.files?.[0])}
                            />
                            {screenshot && <div style={{ fontSize: '0.78rem', color: '#059669', marginTop: 4 }}>{screenshot.name}</div>}
                            {screenshotError && <div style={{ fontSize: '0.78rem', color: '#dc2626', marginTop: 4 }}>{screenshotError}</div>}
                        </div>

                        <div className="modal-form-group">
                            <label>Notes (optional)</label>
                            <textarea
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                                rows={3}
                                style={{ width: '100%', padding: '9px 12px', border: '2px solid #e5e7eb', borderRadius: 10, boxSizing: 'border-box', fontFamily: 'inherit' }}
                            />
                        </div>

                        {modalError && <div className="error-message">{modalError}</div>}

                        <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
                            <button
                                type="button"
                                className="btn-reject"
                                disabled={submitting}
                                onClick={() => setPendingSettle(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn-approve"
                                disabled={submitting || !canSubmitSettlement}
                                onClick={submitSettlement}
                            >
                                {submitting ? 'Settling…' : 'Confirm Settlement'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Settlement history ── */}
            {showHistory && (
                <div
                    onClick={() => setShowHistory(false)}
                    style={{
                        position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 20,
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 640, maxHeight: '80vh', overflowY: 'auto', padding: '22px 24px' }}
                    >
                        <h3 style={{ margin: '0 0 12px' }}>Settlement History{week ? ` — ${week}` : ''}</h3>
                        {historyLoading ? (
                            <span className="rdr-muted">Loading…</span>
                        ) : history.length === 0 ? (
                            <p className="no-data">No settlements recorded yet.</p>
                        ) : (
                            history.map((h) => (
                                <div key={h._id} style={{ borderBottom: '1px dashed #e5e7eb', padding: '10px 0' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <strong>{h.entityName} ({h.entityType})</strong>
                                        <span>{money(h.amount)}</span>
                                    </div>
                                    <div style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: 3 }}>
                                        {h.settlement_week_id} · ref {h.transactionRef} · settled{' '}
                                        {new Date(h.settledAt).toLocaleDateString()} by {h.settledByName}
                                    </div>
                                    <a href={h.screenshotUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.8rem' }}>
                                        View proof
                                    </a>
                                    {h.notes && <div style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: 3 }}>{h.notes}</div>}
                                </div>
                            ))
                        )}
                        <button type="button" className="btn-reject" style={{ marginTop: 16 }} onClick={() => setShowHistory(false)}>
                            Close
                        </button>
                    </div>
                </div>
            )}

            {/* ── Pharmacy order drill-down ── */}
            {viewOrdersFor && (
                <div
                    onClick={() => setViewOrdersFor(null)}
                    style={{
                        position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 20,
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            background: '#fff', borderRadius: 16, width: '100%', maxWidth: 640,
                            maxHeight: '70vh', display: 'flex', flexDirection: 'column',
                            boxShadow: '0 20px 50px rgba(0,0,0,0.28)', padding: '22px 24px',
                        }}
                    >
                        <h3 style={{ margin: '0 0 12px', flexShrink: 0 }}>
                            Orders for {viewOrdersFor.name}
                            {weekInfo ? ` — ${weekInfo.weekStart} – ${weekInfo.weekEnd}` : ''}
                        </h3>
                        <div style={{ overflowY: 'auto' }}>
                            {ordersLoading && !pharmacyOrders[viewOrdersFor.pharmacyId] ? (
                                <span className="rdr-muted">Loading orders…</span>
                            ) : (pharmacyOrders[viewOrdersFor.pharmacyId] || []).length === 0 ? (
                                <p className="no-data">No delivery orders found for this week.</p>
                            ) : (
                                (pharmacyOrders[viewOrdersFor.pharmacyId] || []).map((o) => (
                                    <div key={o._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderBottom: '1px dashed #e5e7eb', padding: '10px 0' }}>
                                        <div style={{ minWidth: 0 }}>
                                            <div style={{ fontSize: '0.72rem', color: '#9ca3af' }}>{o.orderId}</div>
                                            <div style={{ fontWeight: 600 }}>{o.customerName}</div>
                                            <div style={{ fontSize: '0.78rem', color: '#6b7280' }}>{new Date(o.createdAt).toLocaleDateString()}</div>
                                        </div>
                                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                            <div style={{ fontWeight: 700 }}>{money(o.totalAmount)}</div>
                                            <span className={`badge ${o.paymentMethod === 'cod' ? 'pending' : 'approved'}`} style={{ marginTop: 3 }}>
                                                {o.paymentMethod === 'cod' ? 'COD' : 'Online'}
                                            </span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                        <button type="button" className="btn-reject" style={{ marginTop: 16, flexShrink: 0, alignSelf: 'flex-start' }} onClick={() => setViewOrdersFor(null)}>
                            Close
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

export default WeeklySettlement;

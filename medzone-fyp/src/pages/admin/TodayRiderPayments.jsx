import { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { showToast } from '../../utils/toastStore';
import './AdminPages.css';

const STATUS_BADGE = {
    confirmed: 'approved',
    pending: 'pending',
    overdue: 'banned',
};

const STATUS_LABEL = {
    confirmed: '✅ Confirmed',
    pending: '⏳ Pending',
    overdue: '❌ Overdue',
};

const money = (value) => `Rs ${(Number(value) || 0).toLocaleString()}`;

function TodayRiderPayments() {
    const [rows, setRows] = useState([]);
    const [totals, setTotals] = useState({ codOwed: 0, deposited: 0, mismatch: 0 });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [confirmingId, setConfirmingId] = useState(null);
    // { [riderId]: outstandingAfter } — set right after a confirm whose deposit
    // didn't fully clear what that rider owed, so the shortfall is visible long
    // enough for the admin to decide whether to flag it. Cleared by a fresh fetch.
    const [shortfalls, setShortfalls] = useState({});
    const [flaggingId, setFlaggingId] = useState(null);

    const fetchRows = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/admin/riders/today-payments');
            setRows(res.data?.data || []);
            setTotals(res.data?.totals || { codOwed: 0, deposited: 0, mismatch: 0 });
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load today\'s rider payments');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchRows(); }, [fetchRows]);

    const confirm = async (riderId) => {
        setConfirmingId(riderId);
        try {
            const res = await api.put(`/admin/riders/confirm-deposit/${riderId}`);
            showToast({ title: res.data?.message || 'Confirmed', variant: 'success' });
            const outstandingAfter = res.data?.reconciliation?.outstandingAfter || 0;
            await fetchRows();
            // applyConfirmedDeposits credits partial deposits oldest-debt-first on
            // purpose — a nonzero remainder isn't automatically fraud, it might just
            // be a rider mid-way through a multi-day backlog. Surface it and let the
            // admin decide, rather than auto-flagging every partial payment.
            if (outstandingAfter > 0) {
                setShortfalls((prev) => ({ ...prev, [riderId]: outstandingAfter }));
            } else {
                setShortfalls((prev) => {
                    const next = { ...prev };
                    delete next[riderId];
                    return next;
                });
            }
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to confirm deposit', variant: 'warning' });
        } finally {
            setConfirmingId(null);
        }
    };

    const flagShortfall = async (riderId, riderName, outstandingAfter) => {
        setFlaggingId(riderId);
        try {
            await api.put(`/admin/riders/${riderId}/warning`, {
                reason: `Deposit shortfall: Rs ${outstandingAfter} still outstanding after confirming today's deposit.`,
                severity: 'medium',
            });
            showToast({ title: `${riderName} flagged for a deposit shortfall.`, variant: 'success' });
            setShortfalls((prev) => {
                const next = { ...prev };
                delete next[riderId];
                return next;
            });
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to flag rider', variant: 'warning' });
        } finally {
            setFlaggingId(null);
        }
    };

    const today = new Date().toLocaleDateString('en-PK', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Today's Rider Payments — {today}</h1>
                <p>Daily COD reconciliation across every rider with outstanding or newly deposited cash</p>
            </div>

            {error && <div className="error-message">{error}</div>}

            {/* Stats row for quick overview on all screens */}
            <div className="stats-row" style={{ marginBottom: 18 }}>
                <div className="stat-card warning with-icon">
                    <div className="stat-icon-circle icon-amber"><i className="bi bi-cash-coin"></i></div>
                    <div className="stat-info">
                        <h3>COD Owed</h3>
                        <p className="stat-number">{money(totals.codOwed)}</p>
                        <span className="stat-label">Pending from riders</span>
                    </div>
                </div>
                <div className="stat-card success with-icon">
                    <div className="stat-icon-circle icon-green"><i className="bi bi-piggy-bank"></i></div>
                    <div className="stat-info">
                        <h3>Deposited Today</h3>
                        <p className="stat-number">{money(totals.deposited)}</p>
                        <span className="stat-label">Cleared cash</span>
                    </div>
                </div>
                <div className="stat-card primary with-icon">
                    <div className="stat-icon-circle icon-blue"><i className="bi bi-arrow-left-right"></i></div>
                    <div className="stat-info">
                        <h3>Mismatch</h3>
                        <p className="stat-number" style={{ color: totals.mismatch < 0 ? '#dc2626' : '#10b981' }}>
                            {money(totals.mismatch)}
                        </p>
                        <span className="stat-label">Reconciliation gap</span>
                    </div>
                </div>
            </div>

            {loading ? (
                <div className="admin-loading">Loading…</div>
            ) : rows.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-icon">💵</div>
                    <p>No rider has outstanding COD or an unconfirmed deposit right now.</p>
                </div>
            ) : (
                <>
                    {/* Desktop table */}
                    <div className="table-container desktop-only">
                        <table className="user-table">
                            <thead>
                                <tr>
                                    <th><i className="bi bi-person" /> Rider</th>
                                    <th><i className="bi bi-cash-coin" /> COD Owed</th>
                                    <th><i className="bi bi-piggy-bank" /> Deposited Today</th>
                                    <th><i className="bi bi-hourglass-split" /> Unconfirmed</th>
                                    <th><i className="bi bi-flag" /> Status</th>
                                    <th><i className="bi bi-sliders" /> Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((r) => (
                                    <tr key={r.riderId} className={r.status === 'overdue' ? 'row-alert' : ''}>
                                        <td>
                                            <strong>{r.name}</strong>
                                            {r.zone && <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>{r.zone}</div>}
                                        </td>
                                        <td>{money(r.codOwed)}</td>
                                        <td>{money(r.deposited)}</td>
                                        <td>
                                            {r.unconfirmedCount > 0
                                                ? `${money(r.unconfirmedAmount)} (${r.unconfirmedCount})`
                                                : '—'}
                                        </td>
                                        <td>
                                            <span className={`badge ${STATUS_BADGE[r.status]}`}>
                                                {STATUS_LABEL[r.status]}
                                            </span>
                                        </td>
                                        <td>
                                            {r.unconfirmedCount > 0 ? (
                                                <button
                                                    className="btn-approve"
                                                    disabled={confirmingId === r.riderId}
                                                    onClick={() => confirm(r.riderId)}
                                                >
                                                    {confirmingId === r.riderId ? 'Confirming…' : 'Confirm'}
                                                </button>
                                            ) : (
                                                <span className="settled-note">Nothing to confirm</span>
                                            )}
                                            {shortfalls[r.riderId] > 0 && (
                                                <div style={{ marginTop: 6 }}>
                                                    <div style={{ color: '#92400e', fontSize: '0.75rem', fontWeight: 600 }}>
                                                        Rs {shortfalls[r.riderId]} still outstanding
                                                    </div>
                                                    <button
                                                        className="btn-reject"
                                                        disabled={flaggingId === r.riderId}
                                                        onClick={() => flagShortfall(r.riderId, r.name, shortfalls[r.riderId])}
                                                    >
                                                        {flaggingId === r.riderId ? 'Flagging…' : '🚩 Flag Shortfall'}
                                                    </button>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot>
                                <tr>
                                    <td>Totals</td>
                                    <td>{money(totals.codOwed)}</td>
                                    <td>{money(totals.deposited)}</td>
                                    <td></td>
                                    <td colSpan={2}>
                                        Mismatch:{' '}
                                        <span className={totals.mismatch < 0 ? 'mismatch-negative' : 'mismatch-positive'}>
                                            {money(totals.mismatch)}
                                        </span>
                                    </td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    {/* Mobile stacked cards */}
                    <div className="mobile-records admin-card-body" style={{ padding: 0 }}>
                        {rows.map((r) => (
                            <div className={`mobile-record ${r.status === 'overdue' ? 'row-alert' : ''}`} key={r.riderId}>
                                <div className="mobile-record-head">
                                    <div>
                                        <div className="mobile-record-title">{r.name}</div>
                                        {r.zone && <div className="mobile-record-sub">{r.zone}</div>}
                                    </div>
                                    <span className={`badge ${STATUS_BADGE[r.status]}`}>
                                        {STATUS_LABEL[r.status]}
                                    </span>
                                </div>
                                <div className="mobile-record-rows">
                                    <div className="mobile-record-row">
                                        <span className="label">COD Owed</span>
                                        <span className="value cell-amount">{money(r.codOwed)}</span>
                                    </div>
                                    <div className="mobile-record-row">
                                        <span className="label">Deposited Today</span>
                                        <span className="value">{money(r.deposited)}</span>
                                    </div>
                                    <div className="mobile-record-row">
                                        <span className="label">Unconfirmed</span>
                                        <span className="value">
                                            {r.unconfirmedCount > 0 ? `${money(r.unconfirmedAmount)} (${r.unconfirmedCount})` : '—'}
                                        </span>
                                    </div>
                                </div>
                                <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {r.unconfirmedCount > 0 ? (
                                        <button
                                            className="btn-approve"
                                            style={{ width: '100%', padding: '10px' }}
                                            disabled={confirmingId === r.riderId}
                                            onClick={() => confirm(r.riderId)}
                                        >
                                            {confirmingId === r.riderId ? 'Confirming…' : '✅ Confirm Deposit'}
                                        </button>
                                    ) : (
                                        <span className="settled-note" style={{ textAlign: 'center' }}>Nothing to confirm</span>
                                    )}
                                    {shortfalls[r.riderId] > 0 && (
                                        <div style={{ marginTop: 4 }}>
                                            <div style={{ color: '#92400e', fontSize: '0.75rem', fontWeight: 600, marginBottom: 4 }}>
                                                Rs {shortfalls[r.riderId]} still outstanding
                                            </div>
                                            <button
                                                className="btn-reject"
                                                style={{ width: '100%', padding: '8px' }}
                                                disabled={flaggingId === r.riderId}
                                                onClick={() => flagShortfall(r.riderId, r.name, shortfalls[r.riderId])}
                                            >
                                                {flaggingId === r.riderId ? 'Flagging…' : '🚩 Flag Shortfall'}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}

export default TodayRiderPayments;

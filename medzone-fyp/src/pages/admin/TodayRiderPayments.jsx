import { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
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
            alert(res.data?.message || 'Confirmed');
            await fetchRows();
        } catch (err) {
            alert(err.response?.data?.message || 'Failed to confirm deposit');
        } finally {
            setConfirmingId(null);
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

            {loading ? (
                <div className="admin-loading">Loading…</div>
            ) : rows.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-icon">💵</div>
                    <p>No rider has outstanding COD or an unconfirmed deposit right now.</p>
                </div>
            ) : (
                <div className="table-container">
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
            )}
        </div>
    );
}

export default TodayRiderPayments;

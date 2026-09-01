import { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import './AdminPages.css';

const money = (value) => `Rs ${(Number(value) || 0).toLocaleString()}`;

function WeeklySettlement() {
    const [week, setWeek] = useState('');
    const [availableWeeks, setAvailableWeeks] = useState([]);
    const [weekInfo, setWeekInfo] = useState(null);
    const [riders, setRiders] = useState([]);
    const [pharmacies, setPharmacies] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busyKey, setBusyKey] = useState(null);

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
    // ?force=true. Confirmed here so the admin isn't surprised by a refusal.
    const weekIsOver = weekInfo ? new Date() >= new Date(`${weekInfo.weekEnd}T23:59:59+05:00`) : true;

    const confirmForce = () => window.confirm(
        `Settlement week ${week} does not end until ${weekInfo?.weekEnd}. Settle early anyway?`
    );

    const settleRider = async (riderId) => {
        if (!weekIsOver && !confirmForce()) return;
        setBusyKey(`rider-${riderId}`);
        try {
            const res = await api.put(`/admin/settlements/settle-rider/${riderId}`, null, {
                params: { week, force: !weekIsOver ? 'true' : undefined },
            });
            alert(res.data?.message || 'Settled');
            await fetchWeek(week);
        } catch (err) {
            alert(err.response?.data?.message || 'Failed to settle rider');
        } finally {
            setBusyKey(null);
        }
    };

    const settlePharmacy = async (pharmacyId) => {
        if (!weekIsOver && !confirmForce()) return;
        setBusyKey(`pharmacy-${pharmacyId}`);
        try {
            const res = await api.put(`/admin/settlements/settle-pharmacy/${pharmacyId}`, null, {
                params: { week, force: !weekIsOver ? 'true' : undefined },
            });
            alert(res.data?.message || 'Settled');
            await fetchWeek(week);
        } catch (err) {
            alert(err.response?.data?.message || 'Failed to settle pharmacy');
        } finally {
            setBusyKey(null);
        }
    };

    const settleAll = async (kind) => {
        if (!weekIsOver && !confirmForce()) return;
        setBusyKey(`all-${kind}`);
        try {
            const res = await api.put(`/admin/settlements/settle-all-${kind}`, null, {
                params: { week, force: !weekIsOver ? 'true' : undefined },
            });
            alert(res.data?.message || 'Done');
            await fetchWeek(week);
        } catch (err) {
            alert(err.response?.data?.message || 'Failed to settle');
        } finally {
            setBusyKey(null);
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
                            {weekInfo.weekStart} – {weekInfo.weekEnd} · Settlement Day: {weekInfo.settlementDay}
                            {!weekIsOver && <span style={{ color: '#dc2626', marginLeft: 8 }}>(still in progress)</span>}
                        </span>
                    </div>
                )}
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
                    {riders.length === 0 ? (
                        <p className="no-data">No rider earnings for this week</p>
                    ) : (
                        <div className="table-container">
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
                                            <td>
                                                <span className={`badge ${r.settled ? 'approved' : 'pending'}`}>
                                                    {r.settled ? '✅ Settled' : '⏳ Pending'}
                                                </span>
                                            </td>
                                            <td>
                                                {r.settled ? (
                                                    <span className="settled-note">Read-only</span>
                                                ) : (
                                                    <button
                                                        className="btn-approve"
                                                        disabled={busyKey === `rider-${r.riderId}`}
                                                        onClick={() => settleRider(r.riderId)}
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
                    )}
                    {riders.some((r) => !r.settled) && (
                        <button
                            className="btn-approve"
                            style={{ marginTop: 12 }}
                            disabled={busyKey === 'all-riders'}
                            onClick={() => settleAll('riders')}
                        >
                            Settle All Riders
                        </button>
                    )}

                    <div className="page-header" style={{ marginTop: 32 }}>
                        <h1 style={{ fontSize: '1.1rem' }}>Pharmacies</h1>
                    </div>
                    {pharmacies.length === 0 ? (
                        <p className="no-data">No pharmacy sales for this week</p>
                    ) : (
                        <div className="table-container">
                            <table className="user-table">
                                <thead>
                                    <tr>
                                        <th><i className="bi bi-shop" /> Pharmacy</th>
                                        <th><i className="bi bi-box-seam" /> Orders</th>
                                        <th><i className="bi bi-cash-stack" /> Total Sales</th>
                                        <th><i className="bi bi-flag" /> Status</th>
                                        <th><i className="bi bi-sliders" /> Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {pharmacies.map((p) => (
                                        <tr key={p.pharmacyId} className={p.settled ? 'row-settled' : ''}>
                                            <td><strong>{p.name}</strong></td>
                                            <td>{p.orders}</td>
                                            <td>{money(p.totalSales)}</td>
                                            <td>
                                                <span className={`badge ${p.settled ? 'approved' : 'pending'}`}>
                                                    {p.settled ? '✅ Settled' : '⏳ Pending'}
                                                </span>
                                            </td>
                                            <td>
                                                {p.settled ? (
                                                    <span className="settled-note">Read-only</span>
                                                ) : (
                                                    <button
                                                        className="btn-approve"
                                                        disabled={busyKey === `pharmacy-${p.pharmacyId}`}
                                                        onClick={() => settlePharmacy(p.pharmacyId)}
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
                    )}
                    {pharmacies.some((p) => !p.settled) && (
                        <button
                            className="btn-approve"
                            style={{ marginTop: 12 }}
                            disabled={busyKey === 'all-pharmacies'}
                            onClick={() => settleAll('pharmacies')}
                        >
                            Settle All Pharmacies
                        </button>
                    )}
                </>
            )}
        </div>
    );
}

export default WeeklySettlement;

import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import './AdminPages.css';

function AdminShifts() {
    const [shifts, setShifts] = useState([]);
    const [branches, setBranches] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [date, setDate] = useState('');
    // 'grid' (branch cards, default) | 'branch' (one branch's own table) | 'all'
    const [viewMode, setViewMode] = useState('grid');
    const [selectedManagerId, setSelectedManagerId] = useState(null);

    const fetchShifts = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/admin/shifts', { params: date ? { date } : {} });
            setShifts(res.data?.data || []);
            setBranches(res.data?.branches || []);
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load shifts');
        } finally {
            setLoading(false);
        }
    }, [date]);

    useEffect(() => { fetchShifts(); }, [fetchShifts]);

    const selectedBranch = branches.find((b) => String(b.managerId) === String(selectedManagerId)) || null;

    const visibleShifts = useMemo(() => {
        if (viewMode === 'branch' && selectedManagerId) {
            return shifts.filter((s) => String(s.branchId) === String(selectedManagerId));
        }
        return shifts;
    }, [shifts, viewMode, selectedManagerId]);

    const openBranch = (managerId) => {
        setSelectedManagerId(managerId);
        setViewMode('branch');
    };

    const backToGrid = () => {
        setViewMode('grid');
        setSelectedManagerId(null);
    };

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Shifts</h1>
                <p>
                    {viewMode === 'grid'
                        ? 'Click a branch to see its cashier shifts'
                        : viewMode === 'branch'
                            ? `${selectedBranch?.pharmacyName ? selectedBranch.pharmacyName + ' — ' : ''}${selectedBranch?.branchName || ''}`
                            : 'Cashier shifts across every branch'}
                </p>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', margin: '16px 0' }}>
                <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    style={{ padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '0.9rem' }}
                />
                {viewMode === 'grid' ? (
                    <button type="button" className="btn-approve" onClick={() => setViewMode('all')}>
                        📋 All Branches
                    </button>
                ) : (
                    <button type="button" className="btn-approve" onClick={backToGrid}>
                        ← Back to Branches
                    </button>
                )}
            </div>

            <div className="admin-content">
                {viewMode === 'grid' ? (
                    branches.length === 0 ? (
                        <p className="no-data">No branches found</p>
                    ) : (
                        <div className="pharmacist-grid">
                            {branches.map((b) => (
                                <div
                                    key={b.managerId}
                                    className="pharmacist-card approved"
                                    style={{ cursor: 'pointer' }}
                                    onClick={() => openBranch(b.managerId)}
                                >
                                    <div style={{ fontWeight: 800, color: '#111827', fontSize: '1.05rem' }}>{b.branchName}</div>
                                    {b.pharmacyName && b.pharmacyName !== b.branchName && (
                                        <div style={{ fontSize: '0.82rem', color: '#6b7280', marginTop: '2px' }}>{b.pharmacyName}</div>
                                    )}
                                    <div style={{ display: 'flex', gap: '16px', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #f3f4f6' }}>
                                        <div>
                                            <div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#111827' }}>{b.totalCashiers}</div>
                                            <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>Cashiers</div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: '1.2rem', fontWeight: 800, color: b.activeShiftsToday > 0 ? '#059669' : '#9ca3af' }}>
                                                {b.activeShiftsToday}
                                            </div>
                                            <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>Active Today</div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )
                ) : visibleShifts.length === 0 ? (
                    <p className="no-data">No shifts found</p>
                ) : (
                    <div className="table-container">
                        <table className="user-table">
                            <thead>
                                <tr>
                                    <th>Cashier</th>
                                    {viewMode === 'all' && <th>Branch</th>}
                                    <th>Clock In</th>
                                    <th>Clock Out</th>
                                    <th>Duration (hrs)</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleShifts.map((s) => (
                                    <tr key={s._id}>
                                        <td>{s.cashierName}</td>
                                        {viewMode === 'all' && <td>{s.branchName}</td>}
                                        <td>{new Date(s.clockIn).toLocaleString()}</td>
                                        <td>{s.clockOut ? new Date(s.clockOut).toLocaleString() : '—'}</td>
                                        <td>{s.duration ?? '—'}</td>
                                        <td>
                                            <span className={`badge ${s.isActive ? 'active' : 'inactive'}`}>
                                                {s.isActive ? 'Active' : 'Ended'}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

export default AdminShifts;

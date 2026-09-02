import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import './AdminPages.css';

const dateTime = (value) =>
    value
        ? new Date(value).toLocaleString('en-GB', {
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
          })
        : '—';

const initialOf = (name) => (name || '?').trim().charAt(0).toUpperCase();

const hours = (duration) => (duration || duration === 0 ? `${duration} hrs` : '—');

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

    // Headline numbers for the branch grid, derived from what the endpoint
    // already returns — no extra request.
    const totals = useMemo(() => ({
        branches: branches.length,
        cashiers: branches.reduce((sum, b) => sum + (b.totalCashiers || 0), 0),
        activeNow: shifts.filter((s) => s.isActive).length,
        shifts: shifts.length,
    }), [branches, shifts]);

    const openBranch = (managerId) => {
        setSelectedManagerId(managerId);
        setViewMode('branch');
    };

    const backToGrid = () => {
        setViewMode('grid');
        setSelectedManagerId(null);
    };

    const subtitle =
        viewMode === 'grid'
            ? 'Select a branch to review its cashier shifts'
            : viewMode === 'branch'
                ? `${selectedBranch?.pharmacyName ? selectedBranch.pharmacyName + ' — ' : ''}${selectedBranch?.branchName || 'Branch'}`
                : 'Cashier shifts across every branch';

    if (loading) {
        return (
            <div className="admin-loading">
                <span className="loading-spinner"></span>
                Loading shifts...
            </div>
        );
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <div>
                    <h1>Shifts</h1>
                    <p>{subtitle}</p>
                </div>
                <div className="page-header-actions">
                    <input
                        type="date"
                        className="admin-date-input"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        aria-label="Filter shifts by date"
                    />
                    {date && (
                        <button type="button" className="btn-ghost" onClick={() => setDate('')}>
                            <i className="bi bi-x-circle"></i> Clear date
                        </button>
                    )}
                    {viewMode === 'grid' ? (
                        <button type="button" className="btn-ghost" onClick={() => setViewMode('all')}>
                            <i className="bi bi-list-ul"></i> All Branches
                        </button>
                    ) : (
                        <button type="button" className="btn-ghost" onClick={backToGrid}>
                            <i className="bi bi-arrow-left"></i> Back to Branches
                        </button>
                    )}
                </div>
            </div>

            {error && (
                <div className="error-message">
                    <i className="bi bi-exclamation-triangle-fill"></i>
                    {error}
                </div>
            )}

            <div className="stats-row">
                <div className="stat-card primary with-icon">
                    <div className="stat-icon-circle icon-blue"><i className="bi bi-shop"></i></div>
                    <div className="stat-info">
                        <h3>Branches</h3>
                        <p className="stat-number">{totals.branches}</p>
                    </div>
                </div>
                <div className="stat-card info with-icon">
                    <div className="stat-icon-circle icon-purple"><i className="bi bi-person-badge-fill"></i></div>
                    <div className="stat-info">
                        <h3>Cashiers</h3>
                        <p className="stat-number">{totals.cashiers}</p>
                    </div>
                </div>
                <div className="stat-card success with-icon">
                    <div className="stat-icon-circle icon-green"><i className="bi bi-broadcast"></i></div>
                    <div className="stat-info">
                        <h3>On Shift Now</h3>
                        <p className="stat-number">{totals.activeNow}</p>
                    </div>
                </div>
                <div className="stat-card warning with-icon">
                    <div className="stat-icon-circle icon-amber"><i className="bi bi-clock-history"></i></div>
                    <div className="stat-info">
                        <h3>Shift Records</h3>
                        <p className="stat-number">{totals.shifts}</p>
                        <span className="stat-label">{date ? 'On selected date' : 'All time'}</span>
                    </div>
                </div>
            </div>

            {viewMode === 'grid' ? (
                branches.length === 0 ? (
                    <div className="admin-card">
                        <div className="empty-state">
                            <div className="empty-icon"><i className="bi bi-shop"></i></div>
                            <h3>No branches found</h3>
                            <p>Branches appear here once a CEO's branch request is approved.</p>
                        </div>
                    </div>
                ) : (
                    <div className="pharmacist-grid">
                        {branches.map((b) => (
                            <div
                                key={b.managerId}
                                className="pharmacist-card branch-card"
                                role="button"
                                tabIndex={0}
                                onClick={() => openBranch(b.managerId)}
                                onKeyDown={(e) => { if (e.key === 'Enter') openBranch(b.managerId); }}
                            >
                                <div className="card-header">
                                    <div className="cell-identity">
                                        <span className="cell-avatar">{initialOf(b.branchName)}</span>
                                        <div className="cell-identity-text">
                                            <div className="cell-identity-name">{b.branchName}</div>
                                            {b.pharmacyName && b.pharmacyName !== b.branchName && (
                                                <div className="cell-identity-sub">{b.pharmacyName}</div>
                                            )}
                                        </div>
                                    </div>
                                    <span className={`badge ${b.activeShiftsToday > 0 ? 'active' : 'inactive'}`}>
                                        {b.activeShiftsToday > 0 ? 'Open' : 'Closed'}
                                    </span>
                                </div>

                                <div className="branch-metrics">
                                    <div className="branch-metric">
                                        <span className="branch-metric-value">{b.totalCashiers}</span>
                                        <span className="branch-metric-label">Cashiers</span>
                                    </div>
                                    <div className="branch-metric">
                                        <span className={`branch-metric-value ${b.activeShiftsToday > 0 ? 'is-live' : ''}`}>
                                            {b.activeShiftsToday}
                                        </span>
                                        <span className="branch-metric-label">Active today</span>
                                    </div>
                                </div>

                                <div className="card-cta">
                                    View shifts <i className="bi bi-chevron-right"></i>
                                </div>
                            </div>
                        ))}
                    </div>
                )
            ) : (
                <div className="admin-card">
                    <div className="admin-card-head">
                        <h2>
                            <i className="bi bi-clock-history"></i>
                            {viewMode === 'branch' ? (selectedBranch?.branchName || 'Branch shifts') : 'All shifts'}
                            <span className="count-pill">{visibleShifts.length}</span>
                        </h2>
                    </div>

                    {visibleShifts.length === 0 ? (
                        <div className="empty-state">
                            <div className="empty-icon"><i className="bi bi-calendar-x"></i></div>
                            <h3>No shifts found</h3>
                            <p>{date ? 'No cashier clocked in on this date.' : 'Shifts appear here once cashiers start clocking in.'}</p>
                        </div>
                    ) : (
                        <>
                            {/* Desktop table */}
                            <div className="table-container desktop-only">
                                <table className="user-table">
                                    <thead>
                                        <tr>
                                            <th><i className="bi bi-person"></i> Cashier</th>
                                            {viewMode === 'all' && <th><i className="bi bi-shop"></i> Branch</th>}
                                            <th><i className="bi bi-box-arrow-in-right"></i> Clock In</th>
                                            <th><i className="bi bi-box-arrow-right"></i> Clock Out</th>
                                            <th><i className="bi bi-stopwatch"></i> Duration</th>
                                            <th><i className="bi bi-check-circle"></i> Status</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visibleShifts.map((s) => (
                                            <tr key={s._id}>
                                                <td>
                                                    <div className="cell-identity">
                                                        <span className="cell-avatar">{initialOf(s.cashierName)}</span>
                                                        <div className="cell-identity-text">
                                                            <div className="cell-identity-name">{s.cashierName}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                {viewMode === 'all' && <td>{s.branchName}</td>}
                                                <td>{dateTime(s.clockIn)}</td>
                                                <td className={s.clockOut ? '' : 'cell-muted'}>{dateTime(s.clockOut)}</td>
                                                <td className="cell-primary">{hours(s.duration)}</td>
                                                <td>
                                                    <span className={`badge ${s.isActive ? 'active' : 'inactive'}`}>
                                                        {s.isActive ? 'On shift' : 'Ended'}
                                                    </span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile stacked cards */}
                            <div className="mobile-records admin-card-body">
                                {visibleShifts.map((s) => (
                                    <div className="mobile-record" key={s._id}>
                                        <div className="mobile-record-head">
                                            <div className="cell-identity">
                                                <span className="cell-avatar">{initialOf(s.cashierName)}</span>
                                                <div className="cell-identity-text">
                                                    <div className="mobile-record-title">{s.cashierName}</div>
                                                    {viewMode === 'all' && (
                                                        <div className="mobile-record-sub">{s.branchName}</div>
                                                    )}
                                                </div>
                                            </div>
                                            <span className={`badge ${s.isActive ? 'active' : 'inactive'}`}>
                                                {s.isActive ? 'On shift' : 'Ended'}
                                            </span>
                                        </div>
                                        <div className="mobile-record-rows">
                                            <div className="mobile-record-row">
                                                <span className="label">Clock in</span>
                                                <span className="value">{dateTime(s.clockIn)}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Clock out</span>
                                                <span className="value">{dateTime(s.clockOut)}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Duration</span>
                                                <span className="value">{hours(s.duration)}</span>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

export default AdminShifts;

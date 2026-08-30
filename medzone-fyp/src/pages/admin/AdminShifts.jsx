import { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import './AdminPages.css';

function AdminShifts() {
    const [shifts, setShifts] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [date, setDate] = useState('');

    const fetchShifts = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/admin/shifts', { params: date ? { date } : {} });
            setShifts(res.data?.data || []);
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load shifts');
        } finally {
            setLoading(false);
        }
    }, [date]);

    useEffect(() => { fetchShifts(); }, [fetchShifts]);

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Shifts</h1>
                <p>Cashier shifts across every branch</p>
            </div>

            {error && <div className="error-message">{error}</div>}

            <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                style={{ padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '0.9rem', margin: '16px 0' }}
            />

            <div className="admin-content">
                {shifts.length === 0 ? (
                    <p className="no-data">No shifts found</p>
                ) : (
                    <div className="table-container">
                        <table className="user-table">
                            <thead>
                                <tr>
                                    <th>Cashier</th>
                                    <th>Branch</th>
                                    <th>Clock In</th>
                                    <th>Clock Out</th>
                                    <th>Duration (hrs)</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shifts.map((s) => (
                                    <tr key={s._id}>
                                        <td>{s.cashierName}</td>
                                        <td>{s.branchName}</td>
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

import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './AdminPages.css';

// The roles the platform actually issues, in the order an admin scans for them.
// 'all' is the default chip; anything the API returns outside this list still
// shows under "All".
const ROLE_FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'user', label: 'Customers' },
    { key: 'pharmacist', label: 'Pharmacists' },
    { key: 'ceo', label: 'CEOs' },
    { key: 'cashier', label: 'Cashiers' },
    { key: 'rider', label: 'Riders' },
];

function AdminUsers() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [users, setUsers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [roleFilter, setRoleFilter] = useState('all');

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/login');
            return;
        }
        fetchUsers();
    }, [user, navigate]);

    const fetchUsers = async () => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get('/auth/users');
            setUsers(response.data?.data || []);
        } catch (err) {
            setError(err.response?.data?.message || err.message || 'Failed to load users');
        } finally {
            setLoading(false);
        }
    };

    const roleCounts = useMemo(() => {
        const counts = { all: users.length };
        users.forEach((u) => {
            counts[u.role] = (counts[u.role] || 0) + 1;
        });
        return counts;
    }, [users]);

    const filteredUsers = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return users.filter((u) => {
            const matchesRole = roleFilter === 'all' || u.role === roleFilter;
            const matchesSearch =
                !q ||
                u.name?.toLowerCase().includes(q) ||
                u.email?.toLowerCase().includes(q);
            return matchesRole && matchesSearch;
        });
    }, [users, searchTerm, roleFilter]);

    // Derives a real account-status badge instead of hardcoding "Active" for
    // every row — pharmacists/CEOs awaiting approval and deactivated accounts
    // both need to be distinguishable to an admin.
    const getStatusBadge = (u) => {
        if ((u.role === 'pharmacist' || u.role === 'ceo') && !u.isApproved) {
            return { label: 'Pending Approval', className: 'pending' };
        }
        if (u.isActive === false) {
            return { label: 'Suspended', className: 'inactive' };
        }
        return { label: 'Active', className: 'approved' };
    };

    const initialOf = (name) => (name || '?').trim().charAt(0).toUpperCase();

    const formatDate = (value) =>
        value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

    if (loading) {
        return (
            <div className="admin-loading">
                <span className="loading-spinner"></span>
                Loading users...
            </div>
        );
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <div>
                    <h1>User Management</h1>
                    <p>Every account registered on the MeDZone platform</p>
                </div>
                <div className="page-header-actions">
                    <button type="button" className="btn-ghost" onClick={fetchUsers}>
                        <i className="bi bi-arrow-clockwise"></i> Refresh
                    </button>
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
                    <div className="stat-icon-circle icon-blue"><i className="bi bi-people-fill"></i></div>
                    <div className="stat-info">
                        <h3>Total Users</h3>
                        <p className="stat-number">{users.length}</p>
                    </div>
                </div>
                <div className="stat-card success with-icon">
                    <div className="stat-icon-circle icon-green"><i className="bi bi-person-check-fill"></i></div>
                    <div className="stat-info">
                        <h3>Customers</h3>
                        <p className="stat-number">{roleCounts.user || 0}</p>
                    </div>
                </div>
                <div className="stat-card info with-icon">
                    <div className="stat-icon-circle icon-purple"><i className="bi bi-hospital-fill"></i></div>
                    <div className="stat-info">
                        <h3>Pharmacists</h3>
                        <p className="stat-number">{roleCounts.pharmacist || 0}</p>
                    </div>
                </div>
                <div className="stat-card warning with-icon">
                    <div className="stat-icon-circle icon-amber"><i className="bi bi-hourglass-split"></i></div>
                    <div className="stat-info">
                        <h3>Pending Approval</h3>
                        <p className="stat-number">
                            {users.filter((u) => (u.role === 'pharmacist' || u.role === 'ceo') && !u.isApproved).length}
                        </p>
                    </div>
                </div>
            </div>

            {/* Search + role filter */}
            <div className="admin-toolbar">
                <div className="search-wrapper">
                    <i className="bi bi-search"></i>
                    <input
                        type="text"
                        placeholder="Search by name or email..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="search-input"
                    />
                </div>
                <div className="chip-row">
                    {ROLE_FILTERS.map((r) => (
                        <button
                            key={r.key}
                            type="button"
                            className={`chip ${roleFilter === r.key ? 'active' : ''}`}
                            onClick={() => setRoleFilter(r.key)}
                        >
                            {r.label}
                            <span className="chip-count">{roleCounts[r.key] || 0}</span>
                        </button>
                    ))}
                </div>
            </div>

            <div className="admin-card">
                <div className="admin-card-head">
                    <h2>
                        <i className="bi bi-person-lines-fill"></i>
                        {roleFilter === 'all' ? 'All Users' : ROLE_FILTERS.find((r) => r.key === roleFilter)?.label}
                        <span className="count-pill">{filteredUsers.length}</span>
                    </h2>
                    {(searchTerm || roleFilter !== 'all') && (
                        <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => { setSearchTerm(''); setRoleFilter('all'); }}
                        >
                            <i className="bi bi-x-circle"></i> Clear filters
                        </button>
                    )}
                </div>

                {filteredUsers.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-icon"><i className="bi bi-person-x"></i></div>
                        <h3>No users found</h3>
                        <p>Try a different search term or role filter.</p>
                    </div>
                ) : (
                    <>
                        {/* Desktop table */}
                        <div className="table-container desktop-only">
                            <table className="user-table">
                                <thead>
                                    <tr>
                                        <th><i className="bi bi-person"></i> User</th>
                                        <th><i className="bi bi-shield"></i> Role</th>
                                        <th><i className="bi bi-calendar"></i> Joined</th>
                                        <th><i className="bi bi-check-circle"></i> Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredUsers.map((u) => {
                                        const status = getStatusBadge(u);
                                        return (
                                            <tr key={u._id}>
                                                <td>
                                                    <div className="cell-identity">
                                                        <span className="cell-avatar">{initialOf(u.name)}</span>
                                                        <div className="cell-identity-text">
                                                            <div className="cell-identity-name">{u.name}</div>
                                                            <div className="cell-identity-sub">{u.email}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className={`role-badge ${u.role}`}>{u.role}</span>
                                                </td>
                                                <td>{formatDate(u.createdAt)}</td>
                                                <td>
                                                    <span className={`badge ${status.className}`}>{status.label}</span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile stacked cards — same data, no sideways scroll */}
                        <div className="mobile-records admin-card-body">
                            {filteredUsers.map((u) => {
                                const status = getStatusBadge(u);
                                return (
                                    <div className="mobile-record" key={u._id}>
                                        <div className="mobile-record-head">
                                            <div className="cell-identity">
                                                <span className="cell-avatar">{initialOf(u.name)}</span>
                                                <div className="cell-identity-text">
                                                    <div className="mobile-record-title">{u.name}</div>
                                                    <div className="mobile-record-sub">{u.email}</div>
                                                </div>
                                            </div>
                                            <span className={`badge ${status.className}`}>{status.label}</span>
                                        </div>
                                        <div className="mobile-record-rows">
                                            <div className="mobile-record-row">
                                                <span className="label">Role</span>
                                                <span className={`role-badge ${u.role}`}>{u.role}</span>
                                            </div>
                                            <div className="mobile-record-row">
                                                <span className="label">Joined</span>
                                                <span className="value">{formatDate(u.createdAt)}</span>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

export default AdminUsers;

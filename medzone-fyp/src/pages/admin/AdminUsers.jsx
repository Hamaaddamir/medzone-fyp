import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './AdminPages.css';

function AdminUsers() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [users, setUsers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');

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

    const filteredUsers = users.filter(user =>
        user.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        user.email?.toLowerCase().includes(searchTerm.toLowerCase())
    );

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

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>User Management</h1>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="search-bar">
                <div className="search-wrapper">
                    <i className="bi bi-search"></i>
                    <input
                        type="text"
                        placeholder="Search users by name or email..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="search-input"
                    />
                </div>
            </div>

            <div className="admin-content">
                <div className="stats-row">
                    <div className="stat-card primary with-icon">
                        <div className="stat-icon-circle icon-blue"><i className="bi bi-people"></i></div>
                        <div className="stat-info">
                            <h3>Total Users</h3>
                            <p className="stat-number">{users.length}</p>
                        </div>
                    </div>
                    <div className="stat-card success with-icon">
                        <div className="stat-icon-circle icon-green"><i className="bi bi-person-check"></i></div>
                        <div className="stat-info">
                            <h3>Customers</h3>
                            <p className="stat-number">{users.filter(u => u.role === 'user').length}</p>
                        </div>
                    </div>
                    <div className="stat-card info with-icon">
                        <div className="stat-icon-circle icon-purple"><i className="bi bi-bag-plus"></i></div>
                        <div className="stat-info">
                            <h3>Pharmacists</h3>
                            <p className="stat-number">{users.filter(u => u.role === 'pharmacist').length}</p>
                        </div>
                    </div>
                </div>

                <div className="user-list">
                    <h2>All Users ({filteredUsers.length})</h2>
                    {filteredUsers.length === 0 ? (
                        <p className="no-data">No users found</p>
                    ) : (
                        <div className="table-container">
                            <table className="user-table">
                                <thead>
                                    <tr>
                                        <th><i className="bi bi-person"></i> Name</th>
                                        <th><i className="bi bi-envelope"></i> Email</th>
                                        <th><i className="bi bi-shield"></i> Role</th>
                                        <th><i className="bi bi-calendar"></i> Joined</th>
                                        <th><i className="bi bi-check-circle"></i> Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredUsers.map((user) => {
                                        const status = getStatusBadge(user);
                                        return (
                                        <tr key={user._id}>
                                            <td>{user.name}</td>
                                            <td>{user.email}</td>
                                            <td>
                                                <span className={`role-badge ${user.role}`}>
                                                    {user.role}
                                                </span>
                                            </td>
                                            <td>{new Date(user.createdAt).toLocaleDateString()}</td>
                                            <td>
                                                <span className={`badge ${status.className}`}>{status.label}</span>
                                            </td>
                                        </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default AdminUsers;
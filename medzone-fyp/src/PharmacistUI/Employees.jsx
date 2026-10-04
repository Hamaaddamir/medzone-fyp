import { useState, useEffect, useCallback } from 'react';
import employeeService from '../services/employee.service';
import api from '../services/api';
import { showToast } from '../utils/toastStore';
import { confirmAction } from '../utils/confirmStore';

const Employees = () => {
    const [cashiers, setCashiers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showAddForm, setShowAddForm] = useState(false);
    const [formData, setFormData] = useState({ name: '', email: '', password: '', phone: '' });
    const [addError, setAddError] = useState('');
    const [adding, setAdding] = useState(false);
    const [resetPasswordId, setResetPasswordId] = useState(null);
    const [newPassword, setNewPassword] = useState('');
    const [actionLoading, setActionLoading] = useState({});
    const [error, setError] = useState('');
    const [shiftCashier, setShiftCashier] = useState(null);
    const [shiftRows, setShiftRows] = useState([]);
    const [shiftLoading, setShiftLoading] = useState(false);
    const [shiftError, setShiftError] = useState('');

    const formatDate = (d) => {
        if (!d) return 'N/A';
        const date = new Date(d);
        return isNaN(date.getTime())
            ? 'N/A'
            : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    const fmtShiftDate = (d) => {
        if (!d) return 'N/A';
        const date = new Date(d);
        return isNaN(date.getTime())
            ? 'N/A'
            : date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    };

    const fmtShiftTime = (d) => {
        if (!d) return 'N/A';
        const date = new Date(d);
        return isNaN(date.getTime()) ? 'N/A' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    };

    const fmtDuration = (clockIn, clockOut) => {
        if (!clockOut) return 'Active';
        const start = new Date(clockIn);
        const end = new Date(clockOut);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) return 'Active';
        const hours = (end - start) / (1000 * 60 * 60);
        return hours.toFixed(2) + ' hrs';
    };

    const fmtRs = (n) => 'Rs ' + (Number(n) || 0).toLocaleString();

    const fetchCashiers = useCallback(async () => {
        try {
            const response = await employeeService.getEmployees();
            setCashiers(response.data || []);
            setError('');
        } catch (err) {
            setError(err?.message || 'Failed to load cashiers');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchCashiers();
    }, [fetchCashiers]);

    const openShiftHistory = async (cashier) => {
        setShiftCashier(cashier);
        setShiftRows([]);
        setShiftLoading(true);
        setShiftError('');
        try {
            const response = await api.get(`/employees/${cashier._id}/shifts`);
            setShiftRows(response.data?.data || []);
        } catch (err) {
            setShiftError(err?.response?.data?.message || err?.message || 'Failed to load shift history');
        } finally {
            setShiftLoading(false);
        }
    };

    const closeShiftHistory = () => {
        setShiftCashier(null);
        setShiftRows([]);
        setShiftError('');
    };

    const toggleActionLoading = (id, on) => {
        setActionLoading(prev => ({ ...prev, [id]: on }));
    };

    const getInitials = (name) => {
        if (!name) return '?';
        return name.trim().split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();
    };

    const handleInputChange = (e) => {
        setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
    };

    const validateForm = () => {
        if (!formData.name.trim() || !formData.email.trim() || !formData.password || !formData.phone.trim()) {
            return 'All fields are required.';
        }
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(formData.email.trim())) {
            return 'Please enter a valid email address.';
        }
        if (formData.password.length < 6) {
            return 'Password must be at least 6 characters long.';
        }
        return null;
    };

    const handleAddCashier = async (e) => {
        e.preventDefault();
        const validationError = validateForm();
        if (validationError) {
            setAddError(validationError);
            return;
        }
        setAddError('');
        setAdding(true);
        try {
            await employeeService.addEmployee({
                name: formData.name.trim(),
                email: formData.email.trim(),
                password: formData.password,
                phone: formData.phone.trim(),
            });
            showToast({ title: 'Cashier added', variant: 'success' });
            setFormData({ name: '', email: '', password: '', phone: '' });
            setShowAddForm(false);
            await fetchCashiers();
        } catch (err) {
            const msg = err?.message || 'Unknown error';
            showToast({ title: `Error: ${msg}`, variant: 'warning' });
        } finally {
            setAdding(false);
        }
    };

    const handleToggle = async (cashier) => {
        const target = !cashier.isActive;
        const confirmMsg = target
            ? `Activate ${cashier.name}?`
            : `Disable ${cashier.name}?`;
        const confirmed = await confirmAction({ title: confirmMsg, message: '', confirmText: target ? 'Activate' : 'Disable', cancelText: 'Cancel', danger: !target });
        if (!confirmed) return;

        toggleActionLoading(cashier._id, true);
        try {
            await employeeService.toggleEmployee(cashier._id);
            showToast({ title: `Cashier ${target ? 'activated' : 'deactivated'}`, variant: 'success' });
            await fetchCashiers();
        } catch (err) {
            const msg = err?.message || 'Unknown error';
            showToast({ title: `Error: ${msg}`, variant: 'warning' });
        } finally {
            toggleActionLoading(cashier._id, false);
        }
    };

    const handleResetPassword = async (cashier) => {
        if (!newPassword) {
            showToast({ title: 'Please enter a new password.', variant: 'warning' });
            return;
        }
        if (newPassword.length < 6) {
            showToast({ title: 'Password must be at least 6 characters long.', variant: 'warning' });
            return;
        }
        toggleActionLoading(cashier._id, true);
        try {
            await employeeService.resetPassword(cashier._id, newPassword);
            showToast({ title: 'Password reset successfully', variant: 'success' });
            setResetPasswordId(null);
            setNewPassword('');
        } catch (err) {
            const msg = err?.message || 'Unknown error';
            showToast({ title: `Failed: ${msg}`, variant: 'warning' });
        } finally {
            toggleActionLoading(cashier._id, false);
        }
    };

    const handleRemove = async (cashier) => {
        const confirmed = await confirmAction({ title: 'Are you sure?', message: 'This cannot be undone.', confirmText: 'Remove', cancelText: 'Cancel', danger: true });
        if (!confirmed) return;
        toggleActionLoading(cashier._id, true);
        try {
            await employeeService.deleteEmployee(cashier._id);
            showToast({ title: 'Cashier removed', variant: 'success' });
            await fetchCashiers();
        } catch (err) {
            const msg = err?.message || 'Unknown error';
            showToast({ title: `Error: ${msg}`, variant: 'warning' });
        } finally {
            toggleActionLoading(cashier._id, false);
        }
    };

    const renderCashierCard = (cashier) => {
        const initials = getInitials(cashier.name);
        const active = cashier.isActive !== false;
        const busy = actionLoading[cashier._id];
        const todayOrders = cashier.todayOrders || 0;
        const onShift = !!cashier.hasActiveShift;

        return (
            <div key={cashier._id} className={`team-card ${active ? '' : 'inactive'}`}>
                <div className="team-card-top">
                    <div className={`avatar ${active ? 'avatar-active' : 'avatar-inactive'}`}>
                        {initials}
                    </div>
                    <div className="team-main">
                        <div className="team-name">{cashier.name}</div>
                        <span className={`status-pill ${active ? 'pill-active' : 'pill-inactive'}`}>
                            {active ? 'Active' : 'Inactive'}
                        </span>
                    </div>
                </div>

                <div className="team-contact">
                    <div><i className="bi bi-envelope me-1"></i>{cashier.email}</div>
                    <div><i className="bi bi-telephone me-1"></i>{cashier.phone || 'N/A'}</div>
                </div>

                <div className="team-stats">
                    <div className="stat-chip">
                        <span className="stat-chip-label">Joined</span>
                        <span className="stat-chip-value">{formatDate(cashier.createdAt)}</span>
                    </div>
                    <div className="stat-chip">
                        <span className="stat-chip-label">Today's Orders</span>
                        <span className="stat-chip-value">{todayOrders}</span>
                    </div>
                    <div className="stat-chip">
                        <span className="stat-chip-label">Active Now</span>
                        <span className={`stat-chip-value ${onShift ? 'value-green' : ''}`}>
                            {onShift ? 'On Shift' : 'Off Shift'}
                        </span>
                    </div>
                </div>

                <div className="team-actions">
                    <button
                        className="btn-outline"
                        disabled={busy}
                        onClick={() => setResetPasswordId(resetPasswordId === cashier._id ? null : cashier._id)}
                    >
                        <i className="bi bi-key me-1"></i> Reset Password
                    </button>
                    {active ? (
                        <button
                            className="btn-outline btn-danger-soft"
                            disabled={busy}
                            onClick={() => handleToggle(cashier)}
                        >
                            {busy ? <i className="bi bi-arrow-repeat"></i> : <i className="bi bi-person-x me-1"></i>} Disable
                        </button>
                    ) : (
                        <button
                            className="btn-primary-sm"
                            disabled={busy}
                            onClick={() => handleToggle(cashier)}
                        >
                            <i className="bi bi-check-circle me-1"></i> Activate
                        </button>
                    )}
                    <button
                        className="btn-outline"
                        disabled={busy}
                        onClick={() => openShiftHistory(cashier)}
                    >
                        <i className="bi bi-clock-history me-1"></i> Shift History
                    </button>
                    <button
                        className="btn-outline btn-danger"
                        disabled={busy}
                        onClick={() => handleRemove(cashier)}
                    >
                        <i className="bi bi-trash me-1"></i> Remove
                    </button>
                </div>

                {resetPasswordId === cashier._id && (
                    <div className="reset-box">
                        <input
                            type="password"
                            className="reset-input"
                            name="cashier-new-password"
                            autoComplete="new-password"
                            placeholder="New Password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                        />
                        <div className="reset-box-actions">
                            <button className="btn-primary-sm" disabled={busy} onClick={() => handleResetPassword(cashier)}>
                                {busy ? <i className="bi bi-arrow-repeat"></i> : <i className="bi bi-check me-1"></i>} Confirm
                            </button>
                            <button className="btn-outline" onClick={() => { setResetPasswordId(null); setNewPassword(''); }}>
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="team-page">
            {/* ── Header Bar ── */}
            <div className="team-header-bar">
                <div className="d-flex align-items-center gap-2">
                    <div className="team-header-icon">
                        <i className="bi bi-people"></i>
                    </div>
                    <div>
                        <h4 className="team-title mb-0">My Team</h4>
                        <small className="team-subtitle">Manage your cashiers and view their performance</small>
                    </div>
                </div>
                <button className="btn-add-cashier" onClick={() => setShowAddForm(!showAddForm)}>
                    {showAddForm ? (
                        <><i className="bi bi-x-lg me-1"></i> Close</>
                    ) : (
                        <><i className="bi bi-plus-lg me-1"></i> Add Cashier</>
                    )}
                </button>
            </div>

            <div className="team-content">
                {error && (
                    <div className="alert alert-danger py-2 small mb-3">
                        {error}
                    </div>
                )}

                {showAddForm && (
                    <div className="add-form-card">
                        <div className="add-form-header">
                            <i className="bi bi-person-plus-fill me-2"></i> Add New Cashier
                        </div>
                        <form onSubmit={handleAddCashier}>
                            <div className="add-form-grid">
                                <div className="add-field">
                                    <label>Full Name</label>
                                    <input
                                        type="text"
                                        name="name"
                                        placeholder="Ali Ahmad"
                                        value={formData.name}
                                        onChange={handleInputChange}
                                    />
                                </div>
                                <div className="add-field">
                                    <label>Email</label>
                                    <input
                                        type="email"
                                        name="email"
                                        placeholder="ali@example.com"
                                        value={formData.email}
                                        onChange={handleInputChange}
                                    />
                                </div>
                                <div className="add-field">
                                    <label>Password</label>
                                    <input
                                        type="password"
                                        name="password"
                                        autoComplete="new-password"
                                        placeholder="Min. 6 characters"
                                        value={formData.password}
                                        onChange={handleInputChange}
                                    />
                                </div>
                                <div className="add-field">
                                    <label>Phone</label>
                                    <input
                                        type="text"
                                        name="phone"
                                        placeholder="0300-1234567"
                                        value={formData.phone}
                                        onChange={handleInputChange}
                                    />
                                </div>
                            </div>
                            {addError && <div className="add-form-error">{addError}</div>}
                            <div className="add-form-actions">
                                <button type="submit" className="btn-primary-lg" disabled={adding}>
                                    {adding ? (
                                        <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span> Adding...</>
                                    ) : (
                                        <><i className="bi bi-plus-lg me-1"></i> Add Cashier</>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                )}

                {loading ? (
                    <div className="team-grid">
                        {[1, 2, 3].map((i) => (
                            <div key={i} className="team-card">
                                <div className="d-flex align-items-center gap-3 mb-3">
                                    <div className="skeleton-block" style={{ width: '52px', height: '52px', borderRadius: '50%' }}></div>
                                    <div style={{ flex: 1 }}>
                                        <div className="skeleton-block" style={{ width: '45%', height: '16px' }}></div>
                                        <div className="skeleton-block mt-2" style={{ width: '30%', height: '20px', borderRadius: '999px' }}></div>
                                    </div>
                                </div>
                                <div className="skeleton-block" style={{ width: '70%', height: '12px' }}></div>
                                <div className="skeleton-block mt-2" style={{ width: '50%', height: '12px' }}></div>
                                <div className="skeleton-block mt-4" style={{ width: '100%', height: '36px', borderRadius: '8px' }}></div>
                            </div>
                        ))}
                    </div>
                ) : cashiers.length === 0 ? (
                    <div className="team-empty-card">
                        <div className="team-empty-icon"><i className="bi bi-people"></i></div>
                        <h5 className="team-empty-title">No cashiers yet</h5>
                        <p className="team-empty-text">Add your first cashier above</p>
                    </div>
                ) : (
                    <div className="team-grid">
                        {cashiers.map(cashier => renderCashierCard(cashier))}
                    </div>
                )}
            </div>

            {shiftCashier && (
                <div
                    onClick={closeShiftHistory}
                    style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ background: '#fff', borderRadius: '16px', width: '100%', maxWidth: '720px', maxHeight: '82vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px', borderBottom: '1px solid #e5e7eb' }}>
                            <div>
                                <div style={{ fontSize: '17px', fontWeight: 800, color: '#111827' }}>Shift History</div>
                                <div style={{ fontSize: '12px', color: '#6b7280' }}>{shiftCashier.name}{shiftCashier.email ? ` · ${shiftCashier.email}` : ''}</div>
                            </div>
                            <button onClick={closeShiftHistory} style={{ border: 'none', background: '#f3f4f6', width: '34px', height: '34px', borderRadius: '50%', fontSize: '1.1rem', fontWeight: 700, color: '#374151', cursor: 'pointer', lineHeight: 1 }}>✕</button>
                        </div>

                        <div style={{ padding: '16px 20px' }}>
                            {shiftLoading ? (
                                <div>
                                    {[0, 1, 2].map((i) => (
                                        <div key={i} style={{ height: '46px', background: '#e5e7eb', borderRadius: '8px', marginBottom: '10px', animation: 'team-pulse 1.5s ease-in-out infinite' }} />
                                    ))}
                                </div>
                            ) : shiftError ? (
                                <div style={{ background: '#fee2e2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '12px', padding: '20px', textAlign: 'center' }}>{shiftError}</div>
                            ) : shiftRows.length === 0 ? (
                                <div style={{ textAlign: 'center', color: '#9ca3af', padding: '32px 16px' }}>
                                    <div style={{ fontSize: '2rem', marginBottom: '8px' }}>🕐</div>
                                    No shift history for this cashier.
                                </div>
                            ) : (
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                                    <thead>
                                        <tr style={{ color: '#6b7280', textAlign: 'left', borderBottom: '2px solid #e5e7eb' }}>
                                            <th style={{ padding: '10px 8px' }}>Date</th>
                                            <th style={{ padding: '10px 8px' }}>Clock In</th>
                                            <th style={{ padding: '10px 8px' }}>Clock Out</th>
                                            <th style={{ padding: '10px 8px' }}>Duration</th>
                                            <th style={{ padding: '10px 8px' }}>Sales</th>
                                            <th style={{ padding: '10px 8px' }}>Orders</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {shiftRows.map((s) => (
                                            <tr key={s._id} style={{
                                                borderBottom: '1px solid #f3f4f6',
                                                borderLeft: s.isActive ? '4px solid #22c55e' : '4px solid transparent',
                                                background: s.isActive ? '#f0fdf4' : 'transparent',
                                            }}>
                                                <td style={{ padding: '10px 8px', fontWeight: 700, color: '#111827' }}>{fmtShiftDate(s.clockIn)}</td>
                                                <td style={{ padding: '10px 8px', color: '#374151' }}>{fmtShiftTime(s.clockIn)}</td>
                                                <td style={{ padding: '10px 8px', color: '#374151' }}>{fmtShiftTime(s.clockOut)}</td>
                                                <td style={{ padding: '10px 8px', color: s.isActive ? '#15803d' : '#374151', fontWeight: s.isActive ? 700 : 400 }}>{fmtDuration(s.clockIn, s.clockOut)}</td>
                                                <td style={{ padding: '10px 8px', color: '#059669', fontWeight: 700 }}>{fmtRs(s.totalSales)}</td>
                                                <td style={{ padding: '10px 8px', color: '#374151' }}>{s.orderCount ?? 0}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ── Scoped CSS ── */}
            <style>{`
                .team-page {
                    background: #f0f2f5;
                    min-height: 100vh;
                    max-width: 1200px;
                    margin: 0 auto;
                    box-sizing: border-box;
                }
                .team-header-bar {
                    background: #ffffff;
                    border-bottom: 1px solid #e8eaed;
                    padding: 20px 24px;
                    margin-bottom: 20px;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 16px;
                    flex-wrap: wrap;
                }
                .team-header-icon {
                    width: 40px;
                    height: 40px;
                    border-radius: 10px;
                    background: #ecfdf5;
                    color: #059669;
                    font-size: 20px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    flex-shrink: 0;
                }
                .team-title {
                    font-size: 22px;
                    font-weight: 700;
                    color: #111827;
                }
                .team-subtitle {
                    font-size: 13px;
                    color: #6b7280;
                }
                .btn-add-cashier {
                    background: linear-gradient(135deg, #10b981, #059669);
                    border: none;
                    color: white;
                    font-size: 14px;
                    font-weight: 600;
                    padding: 10px 20px;
                    border-radius: 8px;
                    cursor: pointer;
                    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);
                    transition: all 0.15s ease;
                    display: inline-flex;
                    align-items: center;
                }
                .btn-add-cashier:hover {
                    transform: translateY(-1px);
                    filter: brightness(1.1);
                }
                .team-content {
                    padding: 0 24px 24px 24px;
                }
                .add-form-card {
                    background: #ffffff;
                    border: 1px solid #e8eaed;
                    border-left: 4px solid #10b981;
                    border-radius: 12px;
                    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
                    padding: 20px 24px;
                    margin-bottom: 24px;
                }
                .add-form-header {
                    font-size: 15px;
                    font-weight: 700;
                    color: #059669;
                    margin-bottom: 16px;
                    display: flex;
                    align-items: center;
                }
                .add-form-grid {
                    display: grid;
                    grid-template-columns: repeat(2, 1fr);
                    gap: 16px;
                }
                .add-field {
                    display: flex;
                    flex-direction: column;
                    gap: 6px;
                }
                .add-field label {
                    font-size: 13px;
                    font-weight: 600;
                    color: #475569;
                }
                .add-field input {
                    height: 42px;
                    padding: 0 12px;
                    font-size: 14px;
                    color: #1e293b;
                    background: #f8fafc;
                    border: 1px solid #e2e8f0;
                    border-radius: 8px;
                    outline: none;
                    transition: all 0.15s ease;
                }
                .add-field input:focus {
                    border-color: #10b981;
                    background: white;
                    box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
                }
                .add-form-error {
                    margin-top: 12px;
                    padding: 8px 12px;
                    background: #fef2f2;
                    color: #dc2626;
                    border: 1px solid #fecaca;
                    border-radius: 8px;
                    font-size: 13px;
                    font-weight: 500;
                }
                .add-form-actions {
                    margin-top: 16px;
                    display: flex;
                    justify-content: flex-end;
                }
                .btn-primary-lg {
                    border: none;
                    background: linear-gradient(135deg, #10b981, #059669);
                    color: white;
                    font-weight: 600;
                    font-size: 14px;
                    padding: 10px 24px;
                    border-radius: 8px;
                    cursor: pointer;
                    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);
                    transition: all 0.15s ease;
                    display: inline-flex;
                    align-items: center;
                }
                .btn-primary-lg:hover:not(:disabled) {
                    transform: translateY(-1px);
                    filter: brightness(1.1);
                }
                .btn-primary-lg:disabled {
                    opacity: 0.6;
                    cursor: not-allowed;
                }
                .btn-primary-sm {
                    border: none;
                    background: linear-gradient(135deg, #10b981, #059669);
                    color: white;
                    font-weight: 600;
                    font-size: 12px;
                    padding: 7px 14px;
                    border-radius: 7px;
                    cursor: pointer;
                    transition: all 0.15s ease;
                    display: inline-flex;
                    align-items: center;
                }
                .btn-primary-sm:hover:not(:disabled) {
                    filter: brightness(1.1);
                }
                .btn-outline {
                    background: white;
                    border: 1px solid #d1d5db;
                    color: #374151;
                    font-weight: 600;
                    font-size: 12px;
                    padding: 7px 14px;
                    border-radius: 7px;
                    cursor: pointer;
                    transition: all 0.15s ease;
                    display: inline-flex;
                    align-items: center;
                }
                .btn-outline:hover:not(:disabled) {
                    background: #f9fafb;
                    border-color: #9ca3af;
                }
                .btn-danger-soft {
                    color: #b91c1c;
                    border-color: #fecaca;
                }
                .btn-danger-soft:hover:not(:disabled) {
                    background: #fef2f2;
                    border-color: #ef4444;
                    color: #b91c1c;
                }
                .btn-danger {
                    color: #dc2626;
                    border-color: #fecaca;
                }
                .btn-danger:hover:not(:disabled) {
                    background: #fef2f2;
                    border-color: #ef4444;
                    color: #b91c1c;
                }
                .btn-outline:disabled,
                .btn-primary-sm:disabled {
                    opacity: 0.6;
                    cursor: not-allowed;
                }
                .team-grid {
                    display: grid;
                    grid-template-columns: repeat(2, 1fr);
                    gap: 16px;
                }
                .team-card {
                    background: #ffffff;
                    border: 1px solid #e8eaed;
                    border-radius: 12px;
                    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04);
                    padding: 18px 20px;
                    transition: transform 0.15s ease, box-shadow 0.15s ease;
                }
                .team-card:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
                }
                .team-card.inactive {
                    opacity: 0.85;
                }
                .team-card-top {
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    margin-bottom: 12px;
                }
                .avatar {
                    width: 52px;
                    height: 52px;
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-weight: 700;
                    font-size: 18px;
                    color: white;
                    flex-shrink: 0;
                }
                .avatar-active {
                    background: linear-gradient(135deg, #10b981, #059669);
                }
                .avatar-inactive {
                    background: #9ca3af;
                }
                .team-main {
                    flex: 1;
                    min-width: 0;
                }
                .team-name {
                    font-size: 17px;
                    font-weight: 700;
                    color: #111827;
                    margin-bottom: 4px;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
                .status-pill {
                    display: inline-block;
                    font-size: 12px;
                    font-weight: 600;
                    padding: 3px 12px;
                    border-radius: 999px;
                }
                .pill-active {
                    background: #d1fae5;
                    color: #065f46;
                }
                .pill-inactive {
                    background: #f3f4f6;
                    color: #4b5563;
                }
                .team-contact {
                    font-size: 13px;
                    color: #374151;
                    background: #f8fafc;
                    border: 1px solid #e2e8f0;
                    border-radius: 8px;
                    padding: 10px 12px;
                    margin-bottom: 12px;
                    display: flex;
                    flex-direction: column;
                    gap: 4px;
                }
                .team-stats {
                    display: grid;
                    grid-template-columns: repeat(3, 1fr);
                    gap: 8px;
                    margin-bottom: 14px;
                }
                .stat-chip {
                    background: #f0fdf4;
                    border: 1px solid #bbf7d0;
                    border-radius: 8px;
                    padding: 10px 8px;
                    text-align: center;
                    display: flex;
                    flex-direction: column;
                    gap: 2px;
                }
                .stat-chip-label {
                    font-size: 11px;
                    font-weight: 600;
                    text-transform: uppercase;
                    letter-spacing: 0.4px;
                    color: #059669;
                }
                .stat-chip-value {
                    font-size: 14px;
                    font-weight: 700;
                    color: #1e293b;
                }
                .value-green {
                    color: #059669;
                }
                .team-actions {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 8px;
                }
                .reset-box {
                    margin-top: 12px;
                    background: #f8fafc;
                    border: 1px solid #e2e8f0;
                    border-radius: 8px;
                    padding: 12px;
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                }
                .reset-input {
                    height: 38px;
                    padding: 0 12px;
                    font-size: 13px;
                    color: #1e293b;
                    background: white;
                    border: 1px solid #e2e8f0;
                    border-radius: 6px;
                    outline: none;
                }
                .reset-input:focus {
                    border-color: #10b981;
                    box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
                }
                .reset-box-actions {
                    display: flex;
                    gap: 8px;
                }
                .team-empty-card {
                    background: #ffffff;
                    border: 1px solid #e8eaed;
                    border-radius: 12px;
                    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
                    padding: 64px 24px;
                    text-align: center;
                }
                .team-empty-icon {
                    width: 80px;
                    height: 80px;
                    margin: 0 auto 16px;
                    border-radius: 50%;
                    background: #f3f4f6;
                    color: #9ca3af;
                    font-size: 36px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }
                .team-empty-title {
                    font-size: 18px;
                    font-weight: 600;
                    color: #374151;
                    margin: 0 0 8px 0;
                }
                .team-empty-text {
                    font-size: 13px;
                    color: #9ca3af;
                    margin: 0;
                }
                .skeleton-block {
                    background: #e5e7eb;
                    border-radius: 4px;
                    animation: team-pulse 1.5s ease-in-out infinite;
                }
                @keyframes team-pulse {
                    0%, 100% { opacity: 1; }
                    50% { opacity: 0.5; }
                }
                @media (max-width: 767.98px) {
                    .team-header-bar {
                        padding: 16px;
                    }
                    .team-content {
                        padding: 0 16px 16px 16px;
                    }
                    .add-form-grid {
                        grid-template-columns: 1fr;
                    }
                }
                @media (max-width: 600px) {
                    .team-grid {
                        grid-template-columns: 1fr;
                    }
                }
            `}</style>
        </div>
    );
};

export default Employees;
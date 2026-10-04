import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api, { mediaUrl } from '../../services/api';
import { showToast } from '../../utils/toastStore';
import { promptAction } from '../../utils/promptStore';
import './AdminPages.css';

const DOCUMENT_FIELDS = [
    { key: 'license', label: 'License' },
    { key: 'cnicFront', label: 'CNIC Front / ID Proof' },
    { key: 'cnicBack', label: 'CNIC Back' },
    { key: 'pharmacyPhoto', label: 'Exterior Photo' },
    { key: 'degree', label: 'Degree' },
];

const FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'small', label: 'Small Scale' },
    { key: 'large', label: 'Large Scale' },
    { key: 'managers', label: 'Branch Managers' },
    { key: 'pending', label: 'Pending Approvals' },
];

// Config for each reason-collecting action, so one modal serves all of them.
const ACTION_CONFIG = {
    warning: {
        title: 'Issue Warning',
        placeholder: 'What is this warning for?',
        confirmLabel: 'Issue Warning',
        withSeverity: true,
        required: true,
    },
    suspend: {
        title: 'Suspend Account',
        placeholder: 'Why is this account being suspended?',
        confirmLabel: 'Confirm Suspension',
        warn: 'The pharmacy will be logged out and blocked from signing in until the suspension is lifted.',
        required: true,
    },
    ban: {
        title: 'Permanently Ban Account',
        placeholder: 'Why is this account being banned?',
        confirmLabel: 'Confirm Permanent Ban',
        warn: 'This permanently blocks the account from signing in. Any existing suspension is cleared.',
        required: true,
    },
    resubmit: {
        title: 'Request Document Resubmission',
        placeholder: 'Tell them which documents to re-upload and why.',
        confirmLabel: 'Send Request',
        required: false,
    },
};

const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid #e2e8f0',
    fontSize: '0.85rem',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
};

function PharmacyRecords() {
    const [records, setRecords] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState(null);
    const [actionLoading, setActionLoading] = useState(false);
    const [resetPasswordValue, setResetPasswordValue] = useState('');
    // { type, record } — drives the shared reason modal
    const [pendingAction, setPendingAction] = useState(null);
    const [actionReason, setActionReason] = useState('');
    const [actionSeverity, setActionSeverity] = useState('low');

    const showPending = filter === 'pending';

    const fetchRecords = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get(`/admin/pharmacy-records${showPending ? '?status=pending' : ''}`);
            setRecords(res.data?.data || []);
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load pharmacy records');
        } finally {
            setLoading(false);
        }
    }, [showPending]);

    useEffect(() => { fetchRecords(); }, [fetchRecords]);

    const isManager = (r) => r.role === 'pharmacist' && !!r.parentId;
    const pharmacyNameOf = (r) => r.pharmacyName || r.parentId?.pharmacyName || '';

    const filtered = records.filter((r) => {
        if (filter === 'small' && !(r.businessScale === 'small' && !isManager(r))) return false;
        if (filter === 'large' && r.businessScale !== 'large') return false;
        if (filter === 'managers' && !isManager(r)) return false;

        if (search.trim()) {
            const q = search.trim().toLowerCase();
            const pName = pharmacyNameOf(r);
            const haystack = `${r.name} ${pName} ${r.branchName || ''} ${r.email} ${r.licenseNumber || ''}`.toLowerCase();
            if (!haystack.includes(q)) return false;
        }
        return true;
    });

    const scaleLabel = (r) => (r.role === 'ceo' ? 'Large Scale' : isManager(r) ? 'Branch Manager' : 'Small Scale');

    const openDetail = (record) => {
        setSelected(record);
        setResetPasswordValue('');
    };

    // Applies a fresh record to both the grid and the open modal, so the UI
    // reflects the new status without waiting on a refetch.
    const applyRecord = (updated) => {
        if (!updated?._id) return;
        setRecords((prev) => prev.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)));
        setSelected((prev) => (prev && prev._id === updated._id ? { ...prev, ...updated } : prev));
    };

    const handleDeactivate = async () => {
        if (!selected) return;
        setActionLoading(true);
        try {
            const res = await api.put(`/admin/pharmacy-records/${selected._id}/deactivate`);
            showToast({ title: res.data?.message || 'Updated', variant: 'success' });
            await fetchRecords();
            setSelected((prev) => (prev ? { ...prev, isActive: res.data?.data?.isActive } : prev));
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to update account', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleResetPassword = async () => {
        if (!selected) return;
        if (!resetPasswordValue || resetPasswordValue.length < 6) {
            showToast({ title: 'New password must be at least 6 characters.', variant: 'warning' });
            return;
        }
        setActionLoading(true);
        try {
            await api.put(`/admin/pharmacy-records/${selected._id}/reset-password`, { newPassword: resetPasswordValue });
            showToast({ title: 'Password reset successfully', variant: 'success' });
            setResetPasswordValue('');
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to reset password', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    // ─── Reason-modal actions (warning / suspend / ban / resubmit) ──────────
    const openAction = (type, record) => {
        setPendingAction({ type, record });
        setActionReason('');
        setActionSeverity('low');
    };

    const submitAction = async () => {
        if (!pendingAction) return;
        const { type, record } = pendingAction;
        const config = ACTION_CONFIG[type];

        if (config.required && !actionReason.trim()) {
            showToast({ title: 'Please provide a reason.', variant: 'warning' });
            return;
        }

        setActionLoading(true);
        try {
            let res;
            if (type === 'warning') {
                res = await api.post(`/admin/pharmacy-records/${record._id}/warning`, {
                    reason: actionReason.trim(),
                    severity: actionSeverity,
                });
            } else if (type === 'resubmit') {
                res = await api.put(`/admin/pharmacy-records/${record._id}/request-resubmit`, {
                    notes: actionReason.trim(),
                });
            } else {
                res = await api.put(`/admin/pharmacy-records/${record._id}/${type}`, {
                    reason: actionReason.trim(),
                });
            }
            showToast({ title: res.data?.message || 'Done', variant: 'success' });
            applyRecord(res.data?.data);
            setPendingAction(null);
            await fetchRecords();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Action failed', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    // Simple status changes that need no reason.
    const runSimpleAction = async (type, record) => {
        setActionLoading(true);
        try {
            const res = await api.put(`/admin/pharmacy-records/${record._id}/${type}`);
            showToast({ title: res.data?.message || 'Done', variant: 'success' });
            applyRecord(res.data?.data);
            await fetchRecords();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Action failed', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    // ─── Pending-approval actions ──────────────────────────────────────────
    const handleAccept = async (record) => {
        setActionLoading(true);
        try {
            await api.patch(`/auth/users/${record._id}`, { isApproved: true });
            showToast({ title: `${record.name} approved`, variant: 'success' });
            await fetchRecords();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to approve', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    const handleRejectPending = async (record) => {
        const reason = await promptAction({
            title: `Reject ${record.name}'s application?`,
            message: 'Optional reason:',
            placeholder: 'Reason (optional)',
            confirmText: 'Reject',
        });
        if (reason === null) return;
        setActionLoading(true);
        try {
            await api.patch(`/auth/users/${record._id}`, { isApproved: false, rejectionReason: reason });
            showToast({ title: 'Application rejected', variant: 'success' });
            await fetchRecords();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to reject', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    const statusBadges = (r) => {
        const badges = [];
        if (r.isBanned) badges.push({ cls: 'banned', label: 'Banned' });
        else if (r.isSuspended) badges.push({ cls: 'suspended', label: 'Suspended' });
        if (r.resubmitRequired) badges.push({ cls: 'resubmit', label: 'Resubmission Requested' });
        if (r.warnings?.length > 0) badges.push({ cls: 'warned', label: `Warnings: ${r.warnings.length}` });
        return badges;
    };

    const getInitials = (name) => {
        if (!name) return '?';
        return name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
    };

    // Single resolver for the card's top-border accent and avatar tint, so the
    // most severe state always wins instead of classes stacking unpredictably.
    const recordState = (r) => {
        if (r.isBanned) return 'banned';
        if (r.isSuspended) return 'suspended';
        if (r.isActive === false) return 'inactive';
        if (r.warnings?.length > 0) return 'warned';
        return 'active';
    };

    const avatarClass = (state) =>
        state === 'banned' ? 'avatar-banned'
            : state === 'suspended' ? 'avatar-suspended'
                : state === 'inactive' ? 'avatar-inactive'
                    : '';

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    const actionConfig = pendingAction ? ACTION_CONFIG[pendingAction.type] : null;

    return (
        <div className="admin-page">
            <div className="page-header">
                <div>
                    <h1>Pharmacy Records</h1>
                    <p>{showPending
                        ? 'Pharmacist and CEO signups awaiting approval'
                        : 'Full credentials and documents for every approved pharmacy'}</p>
                </div>
                <div className="page-header-actions">
                    <span className="count-pill">{filtered.length} shown</span>
                </div>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="admin-tabs">
                {FILTERS.map((f) => (
                    <button key={f.key} className={`tab-button ${filter === f.key ? 'active' : ''}`} onClick={() => setFilter(f.key)}>
                        {f.label}
                    </button>
                ))}
            </div>

            <div className="admin-toolbar">
                <div className="search-wrapper">
                    <i className="bi bi-search"></i>
                    {/*
                      name + autoComplete are load-bearing, not cosmetic. The record
                      modal below mounts a bare <input type="password"> for the admin
                      password reset; Chrome's password manager pairs a lone password
                      field with the nearest preceding text input and silently
                      autofills it with the saved account — this box, which then
                      filtered every record off the page the moment the modal opened.
                    */}
                    <input
                        type="text"
                        name="pharmacy-records-search"
                        autoComplete="off"
                        placeholder="Search by name, email, or license number..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="search-input"
                    />
                </div>
                {search && (
                    <button type="button" className="btn-ghost" onClick={() => setSearch('')}>
                        <i className="bi bi-x-circle"></i> Clear
                    </button>
                )}
            </div>

            <div className="admin-content">
                {filtered.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-icon"><i className="bi bi-folder2-open"></i></div>
                        <h3>{showPending ? 'No pending applications' : 'No pharmacy records found'}</h3>
                        <p>
                            {search
                                ? `Nothing matches "${search}" — clear the search to see every record.`
                                : showPending
                                    ? 'New pharmacist and CEO signups will queue up here.'
                                    : 'Approved pharmacies will appear here.'}
                        </p>
                    </div>
                ) : (
                    <div className="pharmacist-grid">
                        {filtered.map((r) => {
                            const state = showPending ? 'pending' : recordState(r);
                            const pName = pharmacyNameOf(r);
                            return (
                            <div
                                key={r._id}
                                className={`pharmacist-card ${showPending ? '' : `approved state-${state}`}`}
                                onClick={showPending ? undefined : () => openDetail(r)}
                                style={showPending ? undefined : { cursor: 'pointer' }}
                            >
                                <div className="card-header">
                                    <div className="record-card-head">
                                        <div className={`record-avatar ${showPending ? '' : avatarClass(state)}`}>
                                            {getInitials(pName || r.name)}
                                        </div>
                                        <div style={{ minWidth: 0 }}>
                                            <div className="record-card-name" title={pName || r.name}>{pName || r.name}</div>
                                            <div className="record-card-sub">
                                                {pName ? `${r.name} • ${scaleLabel(r)}` : scaleLabel(r)}
                                            </div>
                                        </div>
                                    </div>
                                    {showPending ? (
                                        <span className="badge pending">Pending</span>
                                    ) : (
                                        <span className={`badge ${r.isSubscribed ? 'active' : 'inactive'}`}>
                                            {r.isSubscribed ? 'Subscribed' : 'Not Subscribed'}
                                        </span>
                                    )}
                                </div>

                                {(statusBadges(r).length > 0 || !showPending) && (
                                    <div className="record-badge-row">
                                        {!showPending && (
                                            <span className={`badge ${r.isActive === false ? 'inactive' : 'active'}`}>
                                                {r.isActive === false ? 'Inactive' : 'Active'}
                                            </span>
                                        )}
                                        {statusBadges(r).map((b) => (
                                            <span key={b.cls} className={`badge ${b.cls}`}>{b.label}</span>
                                        ))}
                                    </div>
                                )}

                                <div className="card-body">
                                    {pName && (
                                        <p className="info-row"><i className="bi bi-hospital"></i><span><strong>Pharmacy:</strong> {pName}</span></p>
                                    )}
                                    <p className="info-row"><i className="bi bi-envelope"></i><span>{r.email}</span></p>
                                    {r.branchName && (
                                        <p className="info-row"><i className="bi bi-shop"></i><span><strong>Branch:</strong> {r.branchName}</span></p>
                                    )}
                                    {showPending ? (
                                        <>
                                            <p className="info-row"><i className="bi bi-card-text"></i><span><strong>License:</strong> {r.licenseNumber || '—'}</span></p>
                                            <p className="info-row"><i className="bi bi-calendar"></i><span><strong>Applied:</strong> {new Date(r.createdAt).toLocaleDateString()}</span></p>
                                        </>
                                    ) : (
                                        <p className="info-row"><i className="bi bi-calendar-check"></i><span><strong>Approved:</strong> {new Date(r.createdAt).toLocaleDateString()}</span></p>
                                    )}
                                </div>

                                {!showPending && (
                                    <div className="card-cta">
                                        View full record <i className="bi bi-chevron-right"></i>
                                    </div>
                                )}

                                {showPending && (
                                    <>
                                        <div className="pending-documents">
                                            <p className="pending-documents-title"><i className="bi bi-paperclip"></i> Uploaded Documents</p>
                                            {DOCUMENT_FIELDS.filter(({ key }) => r.documents?.[key]).length === 0 ? (
                                                <p className="no-data">No documents on file</p>
                                            ) : (
                                                DOCUMENT_FIELDS.map(({ key, label }) => {
                                                    const docPath = r.documents?.[key];
                                                    if (!docPath) return null;
                                                    const isPdf = docPath.toLowerCase().endsWith('.pdf');
                                                    const fullUrl = mediaUrl(docPath);
                                                    return (
                                                        <div key={key} className="pending-doc-row">
                                                            <span className="pending-doc-label">{label}</span>
                                                            {isPdf ? (
                                                                <span className="pending-doc-pdf"><i className="bi bi-file-earmark-pdf"></i></span>
                                                            ) : (
                                                                <img className="pending-doc-thumb" src={fullUrl} alt={label} />
                                                            )}
                                                            <a className="pending-doc-view" href={fullUrl} target="_blank" rel="noopener noreferrer">View</a>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>

                                        {r.resubmitRequired && r.resubmitNotes && (
                                            <p className="rejection-reason-display">
                                                <i className="bi bi-info-circle"></i> Awaiting resubmission: {r.resubmitNotes}
                                            </p>
                                        )}

                                        <div className="card-actions">
                                            <button className="btn-approve" disabled={actionLoading} onClick={() => handleAccept(r)}>
                                                Accept
                                            </button>
                                            <button className="btn-approve" style={{ background: '#374151' }} disabled={actionLoading}
                                                onClick={() => openAction('resubmit', r)}>
                                                Request Resubmission
                                            </button>
                                            <button className="btn-reject" disabled={actionLoading} onClick={() => handleRejectPending(r)}>
                                                Reject
                                            </button>
                                        </div>
                                    </>
                                )}
                            </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {selected && (
                <div className="record-modal-overlay" onClick={() => setSelected(null)}>
                    <div className="record-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="record-modal-header">
                            <div className="record-card-head">
                                <div className={`record-avatar record-avatar-lg ${avatarClass(recordState(selected))}`}>
                                    {getInitials(pharmacyNameOf(selected) || selected.name)}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: '17px', fontWeight: 800, color: '#111827' }}>
                                        {pharmacyNameOf(selected) || selected.name}
                                    </div>
                                    <div className="record-card-sub">
                                        {pharmacyNameOf(selected) ? `${selected.name} (${selected.email})` : selected.email}
                                    </div>
                                </div>
                            </div>
                            <button className="record-modal-close" onClick={() => setSelected(null)} aria-label="Close">✕</button>
                        </div>

                        <div className="record-modal-body">
                            <div className="record-badge-row">
                                <span className={`badge ${selected.isSubscribed ? 'active' : 'inactive'}`}>
                                    {selected.isSubscribed ? 'Subscribed' : 'Not Subscribed'}
                                </span>
                                <span className={`badge ${selected.isActive === false ? 'inactive' : 'active'}`}>
                                    {selected.isActive === false ? 'Inactive' : 'Active'}
                                </span>
                                {statusBadges(selected).map((b) => (
                                    <span key={b.cls} className={`badge ${b.cls}`}>{b.label}</span>
                                ))}
                            </div>

                            {selected.isBanned && selected.banReason && (
                                <p className="rejection-reason-display">
                                    <i className="bi bi-slash-circle"></i> <strong>Ban reason:</strong> {selected.banReason}
                                </p>
                            )}
                            {selected.isSuspended && selected.suspensionReason && (
                                <p className="rejection-reason-display">
                                    <i className="bi bi-pause-circle"></i> <strong>Suspension reason:</strong> {selected.suspensionReason}
                                </p>
                            )}

                            <div className="record-modal-grid">
                                {/* ── Left column ───────────────────────────────── */}
                                <div className="record-col">
                                    <div className="record-section">
                                        <p className="record-section-title"><i className="bi bi-person"></i> Profile</p>
                                        <p className="info-row"><i className="bi bi-envelope"></i><span>{selected.email}</span></p>
                                        <p className="info-row"><i className="bi bi-telephone"></i><span>{selected.phone || '—'}</span></p>
                                        <p className="info-row"><i className="bi bi-geo-alt"></i><span>{selected.address || '—'}</span></p>
                                    </div>

                                    <div className="record-section">
                                        <p className="record-section-title"><i className="bi bi-patch-check"></i> Credentials</p>
                                        <p className="info-row">
                                            <i className="bi bi-card-text"></i>
                                            <span><strong>License:</strong> {selected.licenseNumber || '—'}</span>
                                        </p>
                                        <p className="info-row">
                                            <i className="bi bi-mortarboard"></i>
                                            <span>
                                                <strong>Degree:</strong>{' '}
                                                {selected.documents?.degree ? (
                                                    <a href={mediaUrl(selected.documents.degree)} target="_blank" rel="noopener noreferrer"
                                                        style={{ color: '#059669', fontWeight: 600 }}>
                                                        View document
                                                    </a>
                                                ) : '—'}
                                            </span>
                                        </p>
                                    </div>

                                    <div className="record-section">
                                        <p className="record-section-title"><i className="bi bi-paperclip"></i> Documents</p>
                                        {DOCUMENT_FIELDS.filter((f) => selected.documents?.[f.key]).length === 0 ? (
                                            <p className="no-data">No documents on file</p>
                                        ) : (
                                            <div className="record-doc-grid">
                                                {DOCUMENT_FIELDS.map(({ key, label }) => {
                                                    const docPath = selected.documents?.[key];
                                                    if (!docPath) return null;
                                                    const isPdf = docPath.toLowerCase().endsWith('.pdf');
                                                    const fullUrl = mediaUrl(docPath);
                                                    return (
                                                        <a key={key} className="record-doc" href={fullUrl}
                                                            target="_blank" rel="noopener noreferrer">
                                                            {isPdf ? (
                                                                <span className="record-doc-pdf"><i className="bi bi-file-earmark-pdf"></i></span>
                                                            ) : (
                                                                <img src={fullUrl} alt={label} />
                                                            )}
                                                            {label}
                                                        </a>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* ── Right column ──────────────────────────────── */}
                                <div className="record-col">
                                    <div className="record-section">
                                        <p className="record-section-title"><i className="bi bi-briefcase"></i> Business</p>
                                        {pharmacyNameOf(selected) && (
                                            <p className="info-row">
                                                <i className="bi bi-hospital"></i>
                                                <span><strong>Pharmacy:</strong> {pharmacyNameOf(selected)}</span>
                                            </p>
                                        )}
                                        <p className="info-row"><i className="bi bi-diagram-3"></i><span><strong>Scale:</strong> {scaleLabel(selected)}</span></p>
                                        {selected.branchName && (
                                            <p className="info-row"><i className="bi bi-shop"></i><span><strong>Branch:</strong> {selected.branchName}</span></p>
                                        )}
                                        {isManager(selected) && (
                                            <p className="info-row">
                                                <i className="bi bi-person-badge"></i>
                                                <span><strong>Parent CEO:</strong> {selected.parentId?.name || '—'} ({selected.parentId?.email || '—'})</span>
                                            </p>
                                        )}
                                        <p className="info-row">
                                            <i className="bi bi-star"></i>
                                            <span>
                                                <strong>Subscription:</strong> {selected.subscriptionStatus || 'none'}
                                                {selected.subscriptionExpiry
                                                    ? ` (expires ${new Date(selected.subscriptionExpiry).toLocaleDateString()})`
                                                    : ''}
                                            </span>
                                        </p>
                                    </div>

                                    <div className="record-section">
                                        <p className="record-section-title"><i className="bi bi-exclamation-triangle"></i> Warning History</p>
                                        {!selected.warnings || selected.warnings.length === 0 ? (
                                            <p className="no-data">No warnings issued</p>
                                        ) : (
                                            <div style={{ overflowX: 'auto' }}>
                                                <table className="record-warn-table">
                                                    <thead>
                                                        <tr>
                                                            <th>Date</th>
                                                            <th>Severity</th>
                                                            <th>Reason</th>
                                                            <th>Issued By</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {selected.warnings.map((w, i) => (
                                                            <tr key={w._id || i}>
                                                                <td style={{ whiteSpace: 'nowrap' }}>
                                                                    {w.issuedAt ? new Date(w.issuedAt).toLocaleDateString() : '—'}
                                                                </td>
                                                                <td><span className="badge warned">{w.severity || 'low'}</span></td>
                                                                <td>{w.reason}</td>
                                                                <td>{w.issuedBy?.name || 'Admin'}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}
                                    </div>

                                    <div className="record-section">
                                        <p className="record-section-title"><i className="bi bi-sliders"></i> Actions</p>
                                        <div className="record-actions">
                                            <button className="btn-suspend" disabled={actionLoading}
                                                onClick={() => openAction('warning', selected)}>
                                                Issue Warning
                                            </button>
                                            {selected.isSuspended ? (
                                                <button className="btn-approve" disabled={actionLoading}
                                                    onClick={() => runSimpleAction('unsuspend', selected)}>
                                                    Unsuspend
                                                </button>
                                            ) : (
                                                <button className="btn-suspend" disabled={actionLoading || selected.isBanned}
                                                    onClick={() => openAction('suspend', selected)}>
                                                    Suspend Account
                                                </button>
                                            )}
                                            {selected.isBanned ? (
                                                <button className="btn-approve" disabled={actionLoading}
                                                    onClick={() => runSimpleAction('unban', selected)}>
                                                    Unban
                                                </button>
                                            ) : (
                                                <button className="btn-reject" disabled={actionLoading}
                                                    onClick={() => openAction('ban', selected)}>
                                                    Permanently Ban
                                                </button>
                                            )}
                                            <button className="btn-neutral" disabled={actionLoading} onClick={handleDeactivate}>
                                                {selected.isActive === false ? 'Activate' : 'Deactivate'}
                                            </button>
                                            <Link to="/admin/payments" className="btn-approve"
                                                style={{ textDecoration: 'none', flex: '0 1 auto' }}>
                                                View Billing
                                            </Link>
                                        </div>

                                        <div className="record-reset-row">
                                            <input type="password" placeholder="New password (min 6 chars)"
                                                name="pharmacy-record-new-password"
                                                autoComplete="new-password"
                                                value={resetPasswordValue}
                                                onChange={(e) => setResetPasswordValue(e.target.value)} />
                                            <button className="btn-approve" disabled={actionLoading} onClick={handleResetPassword}>
                                                Reset Password
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {pendingAction && actionConfig && (
                <div onClick={() => setPendingAction(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: '20px' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: '16px',
                        width: '100%', maxWidth: '420px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)', padding: '24px' }}>
                        <h3 style={{ marginTop: 0 }}>{actionConfig.title}</h3>
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>
                            {pendingAction.record.name} — {pendingAction.record.email}
                        </p>

                        {actionConfig.warn && (
                            <p style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b',
                                padding: '10px 12px', borderRadius: '8px', fontSize: '0.82rem' }}>
                                {actionConfig.warn}
                            </p>
                        )}

                        {actionConfig.withSeverity && (
                            <div style={{ marginBottom: '12px' }}>
                                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, marginBottom: '6px' }}>
                                    Severity
                                </label>
                                <select value={actionSeverity} onChange={(e) => setActionSeverity(e.target.value)} style={inputStyle}>
                                    <option value="low">Low</option>
                                    <option value="medium">Medium</option>
                                    <option value="high">High</option>
                                </select>
                            </div>
                        )}

                        <textarea
                            value={actionReason}
                            onChange={(e) => setActionReason(e.target.value)}
                            placeholder={actionConfig.placeholder}
                            style={{ ...inputStyle, minHeight: '90px', marginBottom: '14px', resize: 'vertical' }}
                        />

                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                            <button className="btn-reject" disabled={actionLoading} onClick={() => setPendingAction(null)}>
                                Cancel
                            </button>
                            <button className="btn-approve" disabled={actionLoading} onClick={submitAction}>
                                {actionLoading ? 'Working…' : actionConfig.confirmLabel}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default PharmacyRecords;

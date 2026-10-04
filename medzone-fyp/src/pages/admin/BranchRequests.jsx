import { useEffect, useState, useCallback } from 'react';
import api, { mediaUrl } from '../../services/api';
import { showToast } from '../../utils/toastStore';
import './AdminPages.css';

const DOCUMENT_LABELS = ['Degree Certificate', 'Pharmacy License', 'ID Proof'];

function BranchRequests() {
    const [requests, setRequests] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = useState('pending');
    const [docsRequest, setDocsRequest] = useState(null);
    const [rejectRequest, setRejectRequest] = useState(null);
    const [rejectNotes, setRejectNotes] = useState('');
    const [resubmitRequest, setResubmitRequest] = useState(null);
    const [resubmitNotes, setResubmitNotes] = useState('');
    const [actionLoading, setActionLoading] = useState({});

    const fetchRequests = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/branch-requests');
            setRequests(res.data?.data || []);
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load branch requests');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchRequests(); }, [fetchRequests]);

    const filtered = requests.filter((r) => r.status === activeTab);

    const handleApprove = async (id) => {
        setActionLoading((p) => ({ ...p, [id]: 'approve' }));
        try {
            const res = await api.put(`/branch-requests/${id}/approve`);
            // Use the server's message so the "approved, but the credentials
            // email could not be sent" case is visible rather than silently
            // reported as a clean success.
            showToast({ title: res.data?.message || 'Branch request approved — manager account created', variant: 'success' });
            await fetchRequests();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to approve request', variant: 'warning' });
        } finally {
            setActionLoading((p) => ({ ...p, [id]: '' }));
        }
    };

    const openResubmit = (request) => {
        setResubmitRequest(request);
        setResubmitNotes('');
    };

    const submitResubmit = async () => {
        if (!resubmitRequest) return;
        setActionLoading((p) => ({ ...p, [resubmitRequest._id]: 'resubmit' }));
        try {
            await api.put(`/branch-requests/${resubmitRequest._id}/request-resubmit`, {
                notes: resubmitNotes.trim(),
            });
            setResubmitRequest(null);
            await fetchRequests();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to request resubmission', variant: 'warning' });
        } finally {
            setActionLoading((p) => ({ ...p, [resubmitRequest._id]: '' }));
        }
    };

    const openReject = (request) => {
        setRejectRequest(request);
        setRejectNotes('');
    };

    const submitReject = async () => {
        if (!rejectRequest) return;
        setActionLoading((p) => ({ ...p, [rejectRequest._id]: 'reject' }));
        try {
            await api.put(`/branch-requests/${rejectRequest._id}/reject`, { adminNotes: rejectNotes });
            setRejectRequest(null);
            await fetchRequests();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Failed to reject request', variant: 'warning' });
        } finally {
            setActionLoading((p) => ({ ...p, [rejectRequest._id]: '' }));
        }
    };

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Branch Requests</h1>
                <p>Review and approve CEO branch + manager credential requests</p>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="admin-tabs">
                <button className={`tab-button ${activeTab === 'pending' ? 'active' : ''}`} onClick={() => setActiveTab('pending')}>
                    Pending ({requests.filter((r) => r.status === 'pending').length})
                </button>
                <button className={`tab-button ${activeTab === 'resubmit_required' ? 'active' : ''}`} onClick={() => setActiveTab('resubmit_required')}>
                    Resubmission ({requests.filter((r) => r.status === 'resubmit_required').length})
                </button>
                <button className={`tab-button ${activeTab === 'approved' ? 'active' : ''}`} onClick={() => setActiveTab('approved')}>
                    Approved ({requests.filter((r) => r.status === 'approved').length})
                </button>
                <button className={`tab-button ${activeTab === 'rejected' ? 'active' : ''}`} onClick={() => setActiveTab('rejected')}>
                    Rejected ({requests.filter((r) => r.status === 'rejected').length})
                </button>
            </div>

            <div className="admin-content">
                {filtered.length === 0 ? (
                    <p className="no-data">No {activeTab} requests</p>
                ) : (
                    <div className="pharmacist-grid">
                        {filtered.map((r) => (
                            <div key={r._id} className={`pharmacist-card ${r.status === 'approved' ? 'approved' : ''}`}>
                                <div className="card-header">
                                    <h3>{r.branchName}</h3>
                                    <span className={`badge ${r.status}`}>{r.status}</span>
                                </div>
                                <div className="card-body">
                                    <p className="info-row"><i className="bi bi-person-badge"></i><span><strong>CEO:</strong> {r.ceoId?.name || '—'} ({r.ceoId?.email || '—'})</span></p>
                                    <p className="info-row"><i className="bi bi-geo-alt"></i><span><strong>Address:</strong> {r.branchAddress || '—'}</span></p>
                                    <p className="info-row"><i className="bi bi-person"></i><span><strong>Manager:</strong> {r.managerName}</span></p>
                                    <p className="info-row"><i className="bi bi-envelope"></i><span><strong>Email:</strong> {r.managerEmail}</span></p>
                                    <p className="info-row"><i className="bi bi-telephone"></i><span><strong>Phone:</strong> {r.managerPhone}</span></p>
                                    <p className="info-row"><i className="bi bi-mortarboard"></i><span><strong>Degree:</strong> {r.managerDegree}</span></p>
                                    <p className="info-row"><i className="bi bi-card-text"></i><span><strong>License:</strong> {r.managerLicenseNumber}</span></p>
                                    {r.status === 'rejected' && r.adminNotes && (
                                        <p className="info-row"><i className="bi bi-chat-left-text"></i><span><strong>Notes:</strong> {r.adminNotes}</span></p>
                                    )}
                                    {r.status === 'resubmit_required' && (
                                        <p className="info-row"><i className="bi bi-arrow-repeat"></i><span><strong>Awaiting resubmission:</strong> {r.resubmitNotes || 'No notes provided'}</span></p>
                                    )}
                                </div>
                                <div className="card-actions">
                                    <button className="btn-approve" style={{ background: '#374151' }} onClick={() => setDocsRequest(r)}>
                                        View Documents
                                    </button>
                                    {['pending', 'resubmit_required'].includes(r.status) && (
                                        <>
                                            <button className="btn-approve" disabled={!!actionLoading[r._id]} onClick={() => handleApprove(r._id)}>
                                                Approve
                                            </button>
                                            {r.status === 'pending' && (
                                                <button
                                                    className="btn-approve"
                                                    style={{ background: '#f59e0b' }}
                                                    disabled={!!actionLoading[r._id]}
                                                    onClick={() => openResubmit(r)}
                                                >
                                                    Request Resubmission
                                                </button>
                                            )}
                                            <button className="btn-reject" disabled={!!actionLoading[r._id]} onClick={() => openReject(r)}>
                                                Reject
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {docsRequest && (
                <div onClick={() => setDocsRequest(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: '16px',
                        width: '100%', maxWidth: '520px', maxHeight: '80vh', overflowY: 'auto',
                        boxShadow: '0 20px 50px rgba(0,0,0,0.25)', padding: '24px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
                            <h3 style={{ margin: 0 }}>{docsRequest.managerName}'s Documents</h3>
                            <button onClick={() => setDocsRequest(null)} style={{ background: '#f3f4f6', border: 'none',
                                width: '34px', height: '34px', borderRadius: '50%', fontSize: '1.1rem', cursor: 'pointer' }}>✕</button>
                        </div>
                        {(docsRequest.managerDocuments || []).length === 0 ? (
                            <p className="no-data">No documents uploaded</p>
                        ) : (
                            docsRequest.managerDocuments.map((docPath, i) => {
                                const isPdf = docPath.toLowerCase().endsWith('.pdf');
                                const fullUrl = mediaUrl(docPath);
                                return (
                                    <div key={docPath} style={{ display: 'flex', alignItems: 'center', gap: '12px',
                                        padding: '10px 0', borderBottom: '1px solid #f3f4f6' }}>
                                        <span style={{ width: '110px', fontSize: '0.85rem', fontWeight: 600, color: '#374151' }}>
                                            {DOCUMENT_LABELS[i] || `Document ${i + 1}`}
                                        </span>
                                        {isPdf ? (
                                            <i className="bi bi-file-earmark-pdf" style={{ fontSize: '1.5rem', color: '#dc2626' }}></i>
                                        ) : (
                                            <img src={fullUrl} alt={DOCUMENT_LABELS[i]} style={{ width: '50px', height: '50px', objectFit: 'cover', borderRadius: '6px' }} />
                                        )}
                                        <a href={fullUrl} target="_blank" rel="noopener noreferrer" style={{ marginLeft: 'auto' }}>View</a>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}

            {/* Same shape as the pharmacy-signup resubmission modal, so both
                review queues behave identically for the admin. */}
            {resubmitRequest && (
                <div onClick={() => setResubmitRequest(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: '16px',
                        width: '100%', maxWidth: '420px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)', padding: '24px' }}>
                        <h3 style={{ marginTop: 0 }}>Request Document Resubmission</h3>
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>{resubmitRequest.branchName} — {resubmitRequest.managerEmail}</p>
                        <textarea value={resubmitNotes} onChange={(e) => setResubmitNotes(e.target.value)}
                            placeholder="Tell them which documents to re-upload and why."
                            style={{ width: '100%', minHeight: '90px', padding: '10px', borderRadius: '8px',
                                border: '1px solid #e2e8f0', fontSize: '0.9rem', boxSizing: 'border-box', marginBottom: '14px' }} />
                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                            <button className="btn-reject" onClick={() => setResubmitRequest(null)}>Cancel</button>
                            <button className="btn-approve" style={{ background: '#f59e0b' }}
                                disabled={!!actionLoading[resubmitRequest._id]} onClick={submitResubmit}>
                                Send Request
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {rejectRequest && (
                <div onClick={() => setRejectRequest(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: '16px',
                        width: '100%', maxWidth: '420px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)', padding: '24px' }}>
                        <h3 style={{ marginTop: 0 }}>Reject Branch Request</h3>
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>{rejectRequest.branchName} — {rejectRequest.managerEmail}</p>
                        <textarea value={rejectNotes} onChange={(e) => setRejectNotes(e.target.value)}
                            placeholder="Reason for rejection (optional)"
                            style={{ width: '100%', minHeight: '90px', padding: '10px', borderRadius: '8px',
                                border: '1px solid #e2e8f0', fontSize: '0.9rem', boxSizing: 'border-box', marginBottom: '14px' }} />
                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                            <button className="btn-reject" onClick={() => setRejectRequest(null)}>Cancel</button>
                            <button className="btn-approve" disabled={!!actionLoading[rejectRequest._id]} onClick={submitReject}>
                                Confirm Reject
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default BranchRequests;

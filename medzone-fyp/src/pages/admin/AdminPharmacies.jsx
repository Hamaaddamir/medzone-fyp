import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api, { mediaUrl } from '../../services/api';
import { confirmAction } from '../../utils/confirmStore';
import './AdminPages.css';

// Document fields shown in pending pharmacist cards
const DOCUMENT_FIELDS = [
    { key: 'license', label: 'License' },
    { key: 'cnicFront', label: 'CNIC Front' },
    { key: 'cnicBack', label: 'CNIC Back' },
    { key: 'pharmacyPhoto', label: 'Exterior Photo' },
    { key: 'degree', label: 'Degree' },
];

function AdminPharmacies() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [pendingPharmacists, setPendingPharmacists] = useState([]);
    const [allPharmacists, setAllPharmacists] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = useState('pending');

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/login');
            return;
        }
        fetchData();
    }, [user, navigate]);

    const fetchData = async () => {
        setLoading(true);
        setError('');
        try {
            // Fetch all users and filter pharmacists client-side. A "pharmacy"
            // account is either an independent pharmacist signup or a CEO
            // (large-scale) signup — both go through this same approval queue.
            // Filtering on role === 'pharmacist' alone silently hid every pending
            // (and approved) CEO from this page entirely.
            const res = await api.get('/auth/users');
            const allUsers = res.data?.data || [];
            const pharmacists = allUsers.filter(u => u.role === 'pharmacist' || u.role === 'ceo');

            setPendingPharmacists(pharmacists.filter(p => !p.isApproved));
            setAllPharmacists(pharmacists);
        } catch (err) {
            setError(err.response?.data?.message || err.message || 'Failed to load data');
        } finally {
            setLoading(false);
        }
    };

    const handleApprove = async (id) => {
        try {
            await api.patch(`/auth/users/${id}`, { isApproved: true });
            fetchData(); // Refresh the lists
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to approve pharmacist');
        }
    };

    const handleReject = async (id) => {
        const confirmed = await confirmAction({
            title: 'Reject this pharmacist application?',
            message: '',
            confirmText: 'Reject',
            cancelText: 'Cancel',
            danger: true,
        });
        if (confirmed) {
            try {
                await api.patch(`/auth/users/${id}`, { isApproved: false });
                fetchData(); // Refresh the lists
            } catch (err) {
                setError(err.response?.data?.message || 'Failed to reject pharmacist');
            }
        }
    };

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Pharmacy Management</h1>
                <p>Manage pharmacy registrations and approvals</p>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="admin-tabs">
                <button
                    className={`tab-button ${activeTab === 'pending' ? 'active' : ''}`}
                    onClick={() => setActiveTab('pending')}
                >
                    Pending Approvals ({pendingPharmacists.length})
                </button>
                <button
                    className={`tab-button ${activeTab === 'all' ? 'active' : ''}`}
                    onClick={() => setActiveTab('all')}
                >
                    All Pharmacies ({allPharmacists.length})
                </button>
            </div>

            <div className="admin-content">
                {activeTab === 'pending' && (
                    <div className="pharmacist-list">
                        <h2>Pending Applications</h2>
                        {pendingPharmacists.length === 0 ? (
                            <p className="no-data">No pending applications</p>
                        ) : (
                            <div className="pharmacist-grid">
                                {pendingPharmacists.map((pharmacist) => (
                                    <div key={pharmacist._id} className="pharmacist-card">
                                        <div className="card-header">
                                            <h3>{pharmacist.name}</h3>
                                            <span className="badge pending">Pending</span>
                                        </div>
                                        <div className="card-body">
                                            <p className="info-row"><i className="bi bi-envelope"></i><span><strong>Email:</strong> {pharmacist.email}</span></p>
                                            <p className="info-row"><i className="bi bi-building"></i><span><strong>Pharmacy:</strong> {pharmacist.pharmacyName}</span></p>
                                            <p className="info-row"><i className="bi bi-card-text"></i><span><strong>License:</strong> {pharmacist.licenseNumber}</span></p>
                                            <p className="info-row"><i className="bi bi-calendar"></i><span><strong>Applied:</strong> {new Date(pharmacist.createdAt).toLocaleDateString()}</span></p>
                                        </div>
                                        <div className="pending-documents">
                                            <p className="pending-documents-title"><i className="bi bi-paperclip"></i> Uploaded Documents</p>
                                            {DOCUMENT_FIELDS.map(({ key, label }) => {
                                                const docPath = pharmacist.documents?.[key];
                                                if (!docPath) return null;
                                                const isPdf = docPath.toLowerCase().endsWith('.pdf');
                                                const fileName = docPath.split('/').pop();
                                                const fullUrl = mediaUrl(docPath);
                                                return (
                                                    <div key={key} className="pending-doc-row">
                                                        <span className="pending-doc-label">{label}</span>
                                                        {isPdf ? (
                                                            <span className="pending-doc-pdf"><i className="bi bi-file-earmark-pdf"></i></span>
                                                        ) : (
                                                            <img className="pending-doc-thumb" src={fullUrl} alt={label} />
                                                        )}
                                                        <span className="pending-doc-name" title={fileName}>{fileName}</span>
                                                        <a className="pending-doc-view" href={fullUrl} target="_blank" rel="noopener noreferrer">View</a>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                        <div className="card-actions">
                                            <button
                                                className="btn-approve"
                                                onClick={() => handleApprove(pharmacist._id)}
                                            >
                                                Approve
                                            </button>
                                            <button
                                                className="btn-reject"
                                                onClick={() => handleReject(pharmacist._id)}
                                            >
                                                Reject
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {activeTab === 'all' && (
                    <div className="pharmacist-list">
                        <h2>All Pharmacies</h2>
                        {allPharmacists.length === 0 ? (
                            <p className="no-data">No pharmacies found</p>
                        ) : (
                            <div className="pharmacist-grid">
                                {allPharmacists.map((pharmacist) => (
                                    <div key={pharmacist._id} className={`pharmacist-card ${pharmacist.isApproved ? 'approved' : ''}`}>
                                        <div className="card-header">
                                            <h3>{pharmacist.name}</h3>
                                            <span className={`badge ${pharmacist.isApproved ? 'approved' : 'pending'}`}>
                                                {pharmacist.isApproved ? 'Approved' : 'Pending'}
                                            </span>
                                        </div>
                                        <div className="card-body">
                                            <p className="info-row"><i className="bi bi-envelope"></i><span><strong>Email:</strong> {pharmacist.email}</span></p>
                                            <p className="info-row"><i className="bi bi-building"></i><span><strong>Pharmacy:</strong> {pharmacist.pharmacyName}</span></p>
                                            <p className="info-row"><i className="bi bi-card-text"></i><span><strong>License:</strong> {pharmacist.licenseNumber}</span></p>
                                            <p className="info-row"><i className="bi bi-calendar"></i><span><strong>Joined:</strong> {new Date(pharmacist.createdAt).toLocaleDateString()}</span></p>
                                            {pharmacist.subscriptionPlan && (
                                                <p className="info-row"><i className="bi bi-tag"></i><span><strong>Plan:</strong> {pharmacist.subscriptionPlan}</span></p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

export default AdminPharmacies;
import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import api, { mediaUrl } from '../../services/api';
import reviewService from '../../services/review.service';
import StarRating from '../../components/StarRating';
import { ratingColor, isLowRated, LOW_RATING_THRESHOLD } from '../../utils/rating';
import { showToast } from '../../utils/toastStore';
import { confirmAction } from '../../utils/confirmStore';
import './AdminPages.css';

// Server-side status filters, matching riderStatusFilters in routes/admin.js.
const FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'Pending' },
    { key: 'active', label: 'Active' },
    { key: 'suspended', label: 'Suspended' },
    { key: 'banned', label: 'Banned' },
    { key: 'flagged', label: 'Flagged' },
];

const DOCUMENT_FIELDS = [
    { key: 'riderPhoto', label: 'Rider Photo' },
    { key: 'cnicFront', label: 'CNIC Front' },
    { key: 'cnicBack', label: 'CNIC Back' },
    { key: 'license', label: 'Driving License' },
    { key: 'bikeRegistration', label: 'Vehicle Registration' },
    { key: 'guarantorCnic', label: 'Guarantor CNIC' },
];

const MODAL_TABS = [
    { key: 'profile', label: 'Profile', icon: 'bi-person' },
    { key: 'documents', label: 'Documents', icon: 'bi-paperclip' },
    { key: 'banking', label: 'Banking', icon: 'bi-bank' },
    { key: 'vehicle', label: 'Vehicle', icon: 'bi-bicycle' },
    { key: 'history', label: 'Work History', icon: 'bi-clock-history' },
    { key: 'reviews', label: 'Reviews', icon: 'bi-star' },
    { key: 'actions', label: 'Actions', icon: 'bi-sliders' },
];

// One reason-collecting modal serves every action that needs an explanation,
// mirroring ACTION_CONFIG in PharmacyRecords.jsx.
const ACTION_CONFIG = {
    warning: {
        title: 'Issue Fraud Warning',
        placeholder: 'What is this warning for?',
        confirmLabel: 'Issue Warning',
        withSeverity: true,
        required: true,
        method: 'put',
    },
    reject: {
        title: 'Reject Application',
        placeholder: 'Why is this application being rejected?',
        confirmLabel: 'Confirm Rejection',
        warn: 'The rider keeps their record and documents but cannot sign in. This can be reversed by approving them later.',
        required: true,
        method: 'put',
    },
    suspend: {
        title: 'Suspend Rider',
        placeholder: 'Why is this rider being suspended?',
        confirmLabel: 'Confirm Suspension',
        warn: 'The rider is logged out, forced offline and blocked from signing in until the suspension is lifted.',
        required: true,
        method: 'put',
    },
    ban: {
        title: 'Permanently Ban Rider',
        placeholder: 'Why is this rider being banned?',
        confirmLabel: 'Confirm Permanent Ban',
        warn: 'This permanently blocks the account from signing in. Any existing suspension is cleared.',
        required: true,
        method: 'put',
    },
    'police-case': {
        title: 'Open a Police Case',
        placeholder: 'What has been reported to the police, and about what?',
        confirmLabel: 'Record Police Case',
        warn: 'Records a critical-severity fraud flag. It counts toward the automatic ban at three flags, but does not ban the account by itself.',
        required: true,
        method: 'put',
    },
    'request-resubmit': {
        title: 'Request Document Resubmission',
        placeholder: 'Tell them which documents to re-upload and why.',
        confirmLabel: 'Send Request',
        required: false,
        method: 'put',
        bodyKey: 'notes',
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

const PDF_PATTERN = /\.pdf$/i;

/**
 * Daily average rating over the last 30 days, as an inline SVG bar chart.
 *
 * Hand-rolled rather than pulling in a charting library: the frontend carries nine
 * dependencies and none of them is a chart, and this is one graph on one modal. The
 * backend already buckets by day (`riderRatingStats`), so this only has to draw.
 *
 * Days with no reviews are simply absent from `trend` — a zero-height bar for them
 * would read as "rated 0 that day", which is the opposite of "not rated".
 */
function RatingTrend({ trend = [] }) {
    if (trend.length === 0) {
        return <p className="no-data">No reviews in the last 30 days</p>;
    }

    const W = 300;
    const H = 74;
    const PAD = 4;
    // One slot per bar, spread across the width. A single review gets a slot of the
    // full width rather than a division by zero.
    const slot = W / trend.length;
    const barW = Math.max(2, Math.min(14, slot - 2));

    // 5 is the top of the scale always, not the observed maximum: a rider whose
    // worst day was 4.8 should not have that drawn as a full-height bar.
    const heightFor = (avg) => Math.max(2, ((Number(avg) || 0) / 5) * (H - PAD * 2));

    return (
        <div className="rider-trend">
            <div className="rider-trend-head">
                <span>Daily average, last 30 days</span>
                <span className="rider-trend-scale">5 ★</span>
            </div>
            <svg
                className="rider-trend-svg"
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`Rating trend: ${trend.map((t) => `${t.day} ${t.average}`).join(', ')}`}
            >
                {/* The 2.5 warning line, so a dip below it is visible at a glance. */}
                <line
                    x1="0" x2={W}
                    y1={H - PAD - heightFor(LOW_RATING_THRESHOLD)}
                    y2={H - PAD - heightFor(LOW_RATING_THRESHOLD)}
                    className="rider-trend-threshold"
                />
                {trend.map((point, i) => {
                    const h = heightFor(point.average);
                    return (
                        <rect
                            key={point.day}
                            x={i * slot + (slot - barW) / 2}
                            y={H - PAD - h}
                            width={barW}
                            height={h}
                            rx={Math.min(2, barW / 2)}
                            fill={ratingColor(point.average)}
                        >
                            <title>{`${point.day}: ${point.average} ★ (${point.count} review${point.count === 1 ? '' : 's'})`}</title>
                        </rect>
                    );
                })}
            </svg>
            <div className="rider-trend-foot">
                <span>{trend[0].day}</span>
                <span>{trend[trend.length - 1].day}</span>
            </div>
        </div>
    );
}

function RiderRecords() {
    const [records, setRecords] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState(null);
    const [modalTab, setModalTab] = useState('profile');
    const [actionLoading, setActionLoading] = useState(false);
    // { type, record } — drives the shared reason modal
    const [pendingAction, setPendingAction] = useState(null);
    const [actionReason, setActionReason] = useState('');
    const [actionSeverity, setActionSeverity] = useState('low');
    // Rating stats for the open record. GET /admin/riders/:id already returns
    // these, so this is only overwritten after a review is deleted.
    const [stats, setStats] = useState(null);
    // Set only when the detail fetch itself fails — without this, a failed
    // request looked identical to "this rider genuinely has no documents",
    // since both left the Documents tab reading the (document-less) list row.
    const [detailError, setDetailError] = useState('');
    // { url, label } for the image lightbox — PDFs skip it and open directly,
    // since browsers already render PDFs full-page on their own.
    const [lightboxDoc, setLightboxDoc] = useState(null);

    // The file route is auth-protected by cookie, not a public static mount, so
    // a plain `<a download>` is silently ignored cross-origin by the browser —
    // this fetches the bytes through an authenticated request instead and saves
    // the result locally.
    const downloadDoc = async (path, label) => {
        try {
            const res = await axios.get(mediaUrl(path), { responseType: 'blob', withCredentials: true });
            const blobUrl = URL.createObjectURL(res.data);
            const ext = path.slice(path.lastIndexOf('.'));
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = `${label.replace(/\s+/g, '_')}${ext}`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(blobUrl);
        } catch {
            window.open(mediaUrl(path), '_blank', 'noopener');
        }
    };

    const fetchRecords = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/admin/riders', { params: { status: filter } });
            setRecords(res.data?.data || []);
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load riders');
        } finally {
            setLoading(false);
        }
    }, [filter]);

    useEffect(() => { fetchRecords(); }, [fetchRecords]);

    // Search is client-side over the already-fetched page, like PharmacyRecords —
    // the tab filter is what narrows the query server-side.
    const filtered = records.filter((r) => {
        if (!search.trim()) return true;
        const q = search.trim().toLowerCase();
        return `${r.name} ${r.phone || ''} ${r.zone || ''} ${r.email}`.toLowerCase().includes(q);
    });

    // Most severe state wins, so card accents never stack unpredictably.
    const riderState = (r) => {
        if (r.isBanned) return 'banned';
        if (r.isSuspended) return 'suspended';
        if (!r.isApproved) return 'pending';
        if (r.fraudFlags?.length > 0) return 'warned';
        if (r.isActive === false) return 'inactive';
        return 'active';
    };

    const STATE_LABELS = {
        banned: 'Banned',
        suspended: 'Suspended',
        pending: 'Pending',
        warned: 'Flagged',
        inactive: 'Inactive',
        active: 'Active',
    };

    const avatarClass = (state) =>
        state === 'banned' ? 'avatar-banned'
            : state === 'suspended' ? 'avatar-suspended'
                : state === 'inactive' || state === 'pending' ? 'avatar-inactive'
                    : '';

    const extraBadges = (r) => {
        const badges = [];
        if (r.resubmitRequired) badges.push({ cls: 'resubmit', label: 'Resubmission Requested' });
        if (r.fraudFlags?.length > 0) badges.push({ cls: 'warned', label: `Flags: ${r.fraudFlags.length}` });
        return badges;
    };

    const getInitials = (name) => {
        if (!name) return '?';
        return name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
    };

    const money = (value) => `Rs ${(Number(value) || 0).toLocaleString()}`;

    // Warnings inside the rolling 30-day window the backend's rating policy uses.
    // Mirrors SUSPEND_WINDOW_DAYS in backend/utils/riderRating.js; the server is
    // the authority, this only decides which action button to emphasise.
    const recentWarnings = (r) => {
        const since = Date.now() - 30 * 864e5;
        return (r.warnings || []).filter((w) => w.issuedAt && new Date(w.issuedAt).getTime() >= since).length;
    };

    // Shows the list row immediately, then fills in what only the detail endpoint
    // returns (ledger transactions and deposit history). Without the second fetch
    // the Work History tab would always claim there were no deposits.
    const openDetail = async (record) => {
        setSelected(record);
        setModalTab('profile');
        setStats(null);
        setDetailError('');
        try {
            const res = await api.get(`/admin/riders/${record._id}`);
            if (res.data?.data) {
                setSelected((prev) => (prev && prev._id === record._id ? res.data.data : prev));
                setStats(res.data.data.reviewStats || null);
            }
        } catch (err) {
            // Leave the list row on screen — every tab but Work History renders
            // fully from it — but flag it, since the list row never carries
            // Work History, and (rarely) may be missing Documents too.
            setDetailError(err.response?.data?.message || 'Could not load full rider details');
        }
    };

    // Applies a fresh record to both the grid and the open modal, so the UI
    // reflects the new status without waiting on the refetch.
    const applyRecord = (updated) => {
        if (!updated?._id) return;
        setRecords((prev) => prev.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)));
        setSelected((prev) => (prev && prev._id === updated._id ? { ...prev, ...updated } : prev));
    };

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
            const body = { [config.bodyKey || 'reason']: actionReason.trim() };
            if (config.withSeverity) body.severity = actionSeverity;

            const res = await api.put(`/admin/riders/${record._id}/${type}`, body);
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

    // Status changes that need no reason: approve / unsuspend / unban.
    const runSimpleAction = async (type, record) => {
        setActionLoading(true);
        try {
            const res = await api.put(`/admin/riders/${record._id}/${type}`);
            showToast({ title: res.data?.message || 'Done', variant: 'success' });
            applyRecord(res.data?.data);
            await fetchRecords();
        } catch (err) {
            showToast({ title: err.response?.data?.message || 'Action failed', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    // Delete a review and refresh the rider's rating from the response.
    const deleteReview = async (id) => {
        const confirmed = await confirmAction({
            title: 'Delete this review?',
            message: "The rider's average is recalculated without it.",
            confirmText: 'Delete',
            cancelText: 'Cancel',
            danger: true,
        });
        if (!confirmed) return;
        setActionLoading(true);
        try {
            const res = await reviewService.deleteRiderReview(id);
            const next = res?.data || {};
            // The delete endpoint returns the recomputed figures rather than the
            // whole record, so patch those in and drop the row locally instead of
            // refetching the modal.
            applyRecord({ _id: selected._id, rating: next.rating, totalReviews: next.totalReviews });
            setSelected((prev) => prev && ({
                ...prev,
                rating: next.rating,
                totalReviews: next.totalReviews,
                reviews: (prev.reviews || []).filter((r) => r._id !== id),
            }));
            const refreshed = await reviewService.getRiderStats(selected._id).catch(() => null);
            if (refreshed) setStats(refreshed);
        } catch (err) {
            showToast({ title: err.message || 'Failed to delete the review', variant: 'warning' });
        } finally {
            setActionLoading(false);
        }
    };

    const infoRow = (icon, label, value) => (
        <p className="info-row">
            <i className={`bi ${icon}`}></i>
            <span><strong>{label}:</strong> {value || '—'}</span>
        </p>
    );

    if (loading) {
        return <div className="admin-loading">Loading...</div>;
    }

    const actionConfig = pendingAction ? ACTION_CONFIG[pendingAction.type] : null;

    // Enforcement state of the open record, used by both the Reviews and Actions
    // tabs. Computed once here rather than inline three times.
    const flagCount = selected?.fraudFlags?.length || 0;
    const warnCount = selected ? recentWarnings(selected) : 0;
    const lowRated = selected ? isLowRated(selected.rating, selected.totalReviews) : false;
    const reviewRows = selected?.reviews || [];

    return (
        <div className="admin-page">
            <div className="page-header">
                <div>
                    <h1>Rider Records</h1>
                    <p>Delivery rider applications, documents, banking details and enforcement</p>
                </div>
                <div className="page-header-actions">
                    <span className="count-pill">{filtered.length} shown</span>
                </div>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="admin-tabs">
                {FILTERS.map((f) => (
                    <button
                        key={f.key}
                        className={`tab-button ${filter === f.key ? 'active' : ''}`}
                        onClick={() => setFilter(f.key)}
                    >
                        {f.label}
                    </button>
                ))}
            </div>

            <div className="admin-toolbar">
                <div className="search-wrapper">
                    <i className="bi bi-search"></i>
                    <input
                        type="text"
                        name="rider-records-search"
                        autoComplete="off"
                        placeholder="Search by name, phone, or zone..."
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
                        <div className="empty-icon"><i className="bi bi-scooter"></i></div>
                        <h3>No riders found</h3>
                        <p>{search ? `Nothing matches "${search}".` : 'Riders appear here once they sign up.'}</p>
                    </div>
                ) : (
                    <div className="pharmacist-grid">
                        {filtered.map((r) => {
                            const state = riderState(r);
                            const photo = r.documents?.riderPhoto;
                            return (
                                <div
                                    key={r._id}
                                    className={`pharmacist-card approved state-${state}`}
                                    onClick={() => openDetail(r)}
                                    style={{ cursor: 'pointer' }}
                                >
                                    <div className="card-header">
                                        <div className="record-card-head">
                                            {photo ? (
                                                <img
                                                    src={mediaUrl(photo)}
                                                    alt={r.name}
                                                    className="record-avatar record-avatar-photo"
                                                />
                                            ) : (
                                                <div className={`record-avatar ${avatarClass(state)}`}>
                                                    {getInitials(r.name)}
                                                </div>
                                            )}
                                            <div style={{ minWidth: 0 }}>
                                                <div className="record-card-name">{r.name}</div>
                                                <div className="record-card-sub">{r.phone || r.email}</div>
                                            </div>
                                        </div>
                                        <span className={`badge ${state === 'warned' ? 'warned' : state}`}>
                                            {STATE_LABELS[state]}
                                        </span>
                                    </div>

                                    <div className="record-badge-row">
                                        {r.zone && <span className="badge approved">{r.zone}</span>}
                                        {r.vehicleType && <span className="badge none">{r.vehicleType}</span>}
                                        {extraBadges(r).map((b) => (
                                            <span key={b.label} className={`badge ${b.cls}`}>{b.label}</span>
                                        ))}
                                    </div>

                                    <div className="card-body">
                                        <p className="info-row">
                                            <i className="bi bi-star-fill" style={{ color: '#f59e0b' }}></i>
                                            <span>
                                                <StarRating value={r.rating} />
                                                {' '}
                                                <span style={{ color: r.totalReviews ? ratingColor(r.rating) : undefined, fontWeight: 700 }}>
                                                    {(Number(r.rating) || 0).toFixed(1)}
                                                </span>
                                                <span className="record-card-sub" style={{ marginLeft: 5 }}>
                                                    ({r.totalReviews || 0})
                                                </span>
                                                {/* A red flag on the card itself, so a
                                                    low-rated rider is visible without
                                                    opening every record. */}
                                                {isLowRated(r.rating, r.totalReviews) && (
                                                    <i
                                                        className="bi bi-flag-fill rider-lowrated-flag"
                                                        title={`Rating below ${LOW_RATING_THRESHOLD}`}
                                                    ></i>
                                                )}
                                            </span>
                                        </p>
                                        {infoRow('bi-box-seam', 'Deliveries', r.totalDeliveries ?? 0)}
                                        {infoRow('bi-cash-coin', 'Earnings', money(r.totalEarnings))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* ─── Detail modal ─────────────────────────────────────────── */}
            {selected && (
                <div className="record-modal-overlay" onClick={() => setSelected(null)}>
                    <div className="record-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="record-modal-header">
                            <div className="record-card-head">
                                {selected.documents?.riderPhoto ? (
                                    <img
                                        src={mediaUrl(selected.documents.riderPhoto)}
                                        alt={selected.name}
                                        className="record-avatar record-avatar-lg record-avatar-photo"
                                    />
                                ) : (
                                    <div className={`record-avatar record-avatar-lg ${avatarClass(riderState(selected))}`}>
                                        {getInitials(selected.name)}
                                    </div>
                                )}
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: '17px', fontWeight: 800, color: '#111827' }}>
                                        {selected.name}
                                    </div>
                                    <div className="record-card-sub">{selected.email}</div>
                                </div>
                            </div>
                            <button className="record-modal-close" onClick={() => setSelected(null)} aria-label="Close">
                                ✕
                            </button>
                        </div>

                        <div className="record-modal-body">
                            <div className="record-badge-row">
                                <span className={`badge ${riderState(selected) === 'warned' ? 'warned' : riderState(selected)}`}>
                                    {STATE_LABELS[riderState(selected)]}
                                </span>
                                {selected.zone && <span className="badge approved">{selected.zone}</span>}
                                {extraBadges(selected).map((b) => (
                                    <span key={b.label} className={`badge ${b.cls}`}>{b.label}</span>
                                ))}
                            </div>

                            {selected.isBanned && selected.banReason && (
                                <p className="rejection-reason-display">
                                    <strong>Ban reason:</strong> {selected.banReason}
                                </p>
                            )}
                            {selected.isSuspended && selected.suspensionReason && (
                                <p className="rejection-reason-display">
                                    <strong>Suspension reason:</strong> {selected.suspensionReason}
                                </p>
                            )}
                            {!selected.isApproved && selected.rejectionReason && (
                                <p className="rejection-reason-display">
                                    <strong>Rejection reason:</strong> {selected.rejectionReason}
                                </p>
                            )}
                            {selected.resubmitRequired && selected.resubmitNotes && (
                                <p className="rejection-reason-display">
                                    <strong>Resubmission requested:</strong> {selected.resubmitNotes}
                                </p>
                            )}

                            {/* Reuses the page-level tab classes so the tabbed modal
                                needs no styling of its own. */}
                            <div className="admin-tabs" style={{ marginBottom: '18px' }}>
                                {MODAL_TABS.map((t) => (
                                    <button
                                        key={t.key}
                                        className={`tab-button ${modalTab === t.key ? 'active' : ''}`}
                                        onClick={() => setModalTab(t.key)}
                                    >
                                        <i className={`bi ${t.icon}`}></i> {t.label}
                                    </button>
                                ))}
                            </div>

                            {modalTab === 'profile' && (
                                <div className="record-section">
                                    <p className="record-section-title"><i className="bi bi-person"></i> Profile</p>
                                    {infoRow('bi-person', 'Name', selected.name)}
                                    {infoRow('bi-telephone', 'Phone', selected.phone)}
                                    {infoRow('bi-envelope', 'Email', selected.email)}
                                    {infoRow('bi-geo-alt', 'Address', selected.address)}
                                    {infoRow('bi-person-badge', 'Guarantor phone', selected.guarantorPhone)}
                                    {infoRow('bi-calendar', 'Applied', selected.createdAt
                                        ? new Date(selected.createdAt).toLocaleDateString()
                                        : '—')}
                                </div>
                            )}

                            {modalTab === 'documents' && (
                                <div className="record-section">
                                    <p className="record-section-title"><i className="bi bi-paperclip"></i> Documents</p>
                                    {detailError && (
                                        <p className="error-message" style={{ marginBottom: '10px' }}>
                                            {detailError} — the summary below may be incomplete.
                                        </p>
                                    )}
                                    <div className="record-doc-grid">
                                        {DOCUMENT_FIELDS.map((field) => {
                                            const path = selected.documents?.[field.key];
                                            if (!path) {
                                                return (
                                                    <div key={field.key} className="record-doc record-doc-missing">
                                                        <span className="record-doc-pdf">
                                                            <i className="bi bi-file-earmark-x"></i>
                                                        </span>
                                                        {field.label}
                                                        <span className="record-doc-missing-label">Not uploaded</span>
                                                    </div>
                                                );
                                            }
                                            const isPdf = PDF_PATTERN.test(path);
                                            const url = mediaUrl(path);
                                            return (
                                                <div key={field.key} className="record-doc">
                                                    {isPdf ? (
                                                        <span className="record-doc-pdf">
                                                            <i className="bi bi-file-earmark-pdf"></i>
                                                        </span>
                                                    ) : (
                                                        <img
                                                            src={url}
                                                            alt={field.label}
                                                            onClick={() => setLightboxDoc({ url, label: field.label })}
                                                            style={{ cursor: 'zoom-in' }}
                                                        />
                                                    )}
                                                    {field.label}
                                                    <div className="record-doc-actions">
                                                        <button
                                                            type="button"
                                                            className="record-doc-btn"
                                                            onClick={() => (isPdf
                                                                ? window.open(url, '_blank', 'noopener')
                                                                : setLightboxDoc({ url, label: field.label }))}
                                                        >
                                                            View
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="record-doc-btn"
                                                            onClick={() => downloadDoc(path, field.label)}
                                                        >
                                                            Download
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {modalTab === 'banking' && (
                                <div className="record-section">
                                    <p className="record-section-title"><i className="bi bi-bank"></i> Payout Details</p>
                                    {infoRow('bi-bank', 'Bank account / IBAN', selected.bankAccount)}
                                    {infoRow('bi-phone', 'JazzCash', selected.jazzCash)}
                                    {infoRow('bi-phone', 'EasyPaisa', selected.easyPaisa)}
                                </div>
                            )}

                            {modalTab === 'vehicle' && (
                                <div className="record-section">
                                    <p className="record-section-title"><i className="bi bi-bicycle"></i> Vehicle &amp; Zone</p>
                                    {infoRow('bi-bicycle', 'Vehicle type', selected.vehicleType)}
                                    {infoRow('bi-geo-alt', 'Delivery zone', selected.zone)}
                                    {infoRow('bi-broadcast', 'Current status', selected.riderStatus)}
                                </div>
                            )}

                            {modalTab === 'history' && (
                                <>
                                    <div className="record-section">
                                        <p className="record-section-title">
                                            <i className="bi bi-clock-history"></i> Work History
                                        </p>
                                        {infoRow('bi-box-seam', 'Total deliveries', selected.totalDeliveries ?? 0)}
                                        {infoRow('bi-cash-coin', 'Total earnings', money(selected.totalEarnings))}
                                        {infoRow('bi-star', 'Rating', `${(Number(selected.rating) || 0).toFixed(1)} / 5`)}
                                        {/* Riders have no Shift rows — that model is cashier-only
                                            (it requires cashierId and branchId). Rider shift
                                            tracking arrives with the shift batch. */}
                                        <p className="info-row">
                                            <i className="bi bi-info-circle"></i>
                                            <span>Shift tracking for riders is not enabled yet.</span>
                                        </p>
                                    </div>

                                    <div className="record-section" style={{ marginTop: '14px' }}>
                                        <p className="record-section-title">
                                            <i className="bi bi-wallet2"></i> Deposit History
                                        </p>
                                        {selected.workHistory?.deposits?.length > 0 ? (
                                            <table className="record-warn-table">
                                                <thead>
                                                    <tr>
                                                        <th>Date</th>
                                                        <th>Method</th>
                                                        <th>Amount</th>
                                                        <th>Reference</th>
                                                        <th>Confirmed</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {selected.workHistory.deposits.map((d) => (
                                                        <tr key={d._id}>
                                                            <td>{new Date(d.deposit_date).toLocaleDateString()}</td>
                                                            <td>{d.payment_method}</td>
                                                            <td>{money(d.amount)}</td>
                                                            <td>{d.transaction_reference || '—'}</td>
                                                            <td>{d.confirmed_by_admin ? 'Yes' : 'Pending'}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        ) : (
                                            <p className="no-data">No deposits recorded</p>
                                        )}
                                    </div>

                                    <div className="record-section" style={{ marginTop: '14px' }}>
                                        <p className="record-section-title">
                                            <i className="bi bi-exclamation-triangle"></i> Fraud Flags
                                        </p>
                                        {selected.fraudFlags?.length > 0 ? (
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
                                                    {selected.fraudFlags.map((f, i) => (
                                                        <tr key={f._id || i}>
                                                            <td>{f.issuedAt ? new Date(f.issuedAt).toLocaleDateString() : '—'}</td>
                                                            <td>{f.severity}</td>
                                                            <td>{f.reason}</td>
                                                            <td>{f.issuedBy?.name || '—'}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        ) : (
                                            <p className="no-data">No fraud flags</p>
                                        )}
                                    </div>
                                </>
                            )}

                            {modalTab === 'reviews' && (
                                <>
                                    <div className="record-section">
                                        <p className="record-section-title">
                                            <i className="bi bi-star"></i> Customer Rating
                                        </p>

                                        {(stats?.totalReviews || 0) === 0 ? (
                                            <p className="no-data">This rider has not been rated yet</p>
                                        ) : (
                                            <>
                                                <div className="rider-rating-head">
                                                    <div>
                                                        <StarRating value={stats.averageRating} size="large" />
                                                        <div
                                                            className="rider-rating-value"
                                                            style={{ color: ratingColor(stats.averageRating) }}
                                                        >
                                                            {stats.averageRating.toFixed(1)} / 5
                                                        </div>
                                                        <div className="record-card-sub">
                                                            {stats.totalReviews} review
                                                            {stats.totalReviews === 1 ? '' : 's'}
                                                        </div>
                                                    </div>

                                                    {/* Star breakdown as CSS-width bars. */}
                                                    <div className="rider-dist">
                                                        {[5, 4, 3, 2, 1].map((level) => {
                                                            const n = stats.distribution?.[level] || 0;
                                                            const pct = stats.totalReviews
                                                                ? Math.round((n / stats.totalReviews) * 100)
                                                                : 0;
                                                            return (
                                                                <div key={level} className="rider-dist-row">
                                                                    <span className="rider-dist-label">{level}★</span>
                                                                    <span className="rider-dist-track">
                                                                        <span
                                                                            className="rider-dist-fill"
                                                                            style={{ width: `${pct}%` }}
                                                                        />
                                                                    </span>
                                                                    <span className="rider-dist-count">{n}</span>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>

                                                <RatingTrend trend={stats.trend} />
                                            </>
                                        )}
                                    </div>

                                    <div className="record-section" style={{ marginTop: '14px' }}>
                                        <p className="record-section-title">
                                            <i className="bi bi-chat-quote"></i> All Reviews
                                        </p>
                                        {reviewRows.length > 0 ? (
                                            <table className="record-warn-table">
                                                <thead>
                                                    <tr>
                                                        <th>Date</th>
                                                        <th>Rating</th>
                                                        <th>Comment</th>
                                                        <th>Customer</th>
                                                        <th></th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {reviewRows.map((r) => (
                                                        <tr key={r._id}>
                                                            <td>{new Date(r.createdAt).toLocaleDateString()}</td>
                                                            <td><StarRating value={r.rating} /></td>
                                                            <td>{r.comment || '—'}</td>
                                                            <td>{r.customerName}</td>
                                                            <td>
                                                                {/* The release valve: a malicious one-star can
                                                                    pull a rider into the automatic warning
                                                                    chain, and deleting it recomputes the
                                                                    average back up. */}
                                                                <button
                                                                    className="btn-row-delete"
                                                                    disabled={actionLoading}
                                                                    title="Delete this review"
                                                                    onClick={() => deleteReview(r._id)}
                                                                >
                                                                    <i className="bi bi-trash"></i>
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        ) : (
                                            <p className="no-data">No reviews recorded</p>
                                        )}
                                    </div>

                                    <div className="record-section" style={{ marginTop: '14px' }}>
                                        <p className="record-section-title">
                                            <i className="bi bi-exclamation-circle"></i> Service Warnings
                                        </p>
                                        <p className="record-hint">
                                            Service warnings are a separate track from the cash-handling fraud
                                            flags in Work History. Three inside 30 days suspends the rider for
                                            7 days; three fraud flags ban them permanently.
                                        </p>
                                        {selected.warnings?.length > 0 ? (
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
                                                            <td>{w.issuedAt ? new Date(w.issuedAt).toLocaleDateString() : '—'}</td>
                                                            <td>{w.severity}</td>
                                                            <td>{w.reason}</td>
                                                            <td>{w.issuedBy?.name || 'System'}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        ) : (
                                            <p className="no-data">No service warnings</p>
                                        )}
                                    </div>
                                </>
                            )}

                            {modalTab === 'actions' && (
                                <div className="record-section">
                                    <p className="record-section-title"><i className="bi bi-sliders"></i> Actions</p>
                                    {/* Which action the record is actually asking for, so an admin
                                        does not have to work the thresholds out themselves. */}
                                    {(lowRated || warnCount >= 3 || flagCount >= 3) && (
                                        <p className="record-hint record-hint-alert">
                                            {flagCount >= 3
                                                ? `${flagCount} fraud flags — a permanent ban is warranted.`
                                                : warnCount >= 3
                                                    ? `${warnCount} service warnings in 30 days — a suspension is warranted.`
                                                    : `Rating is ${(Number(selected.rating) || 0).toFixed(1)} across ${selected.totalReviews} reviews — issue a warning.`}
                                        </p>
                                    )}
                                    <div className="record-actions">
                                        {!selected.isApproved && (
                                            <button
                                                className="btn-approve"
                                                disabled={actionLoading}
                                                onClick={() => runSimpleAction('approve', selected)}
                                            >
                                                Approve
                                            </button>
                                        )}
                                        <button
                                            className="btn-reject"
                                            disabled={actionLoading}
                                            onClick={() => openAction('reject', selected)}
                                        >
                                            Reject
                                        </button>
                                        <button
                                            className="btn-neutral"
                                            disabled={actionLoading}
                                            onClick={() => openAction('request-resubmit', selected)}
                                        >
                                            Request Resubmission
                                        </button>
                                        {selected.isSuspended ? (
                                            <button
                                                className="btn-approve"
                                                disabled={actionLoading}
                                                onClick={() => runSimpleAction('unsuspend', selected)}
                                            >
                                                Unsuspend
                                            </button>
                                        ) : (
                                            <button
                                                className={`btn-suspend${warnCount >= 3 ? ' action-urged' : ''}`}
                                                disabled={actionLoading}
                                                onClick={() => openAction('suspend', selected)}
                                            >
                                                Suspend
                                            </button>
                                        )}
                                        {selected.isBanned ? (
                                            <button
                                                className="btn-approve"
                                                disabled={actionLoading}
                                                onClick={() => runSimpleAction('unban', selected)}
                                            >
                                                Unban
                                            </button>
                                        ) : (
                                            <button
                                                className={`btn-reject${flagCount >= 3 ? ' action-urged' : ''}`}
                                                disabled={actionLoading}
                                                onClick={() => openAction('ban', selected)}
                                            >
                                                Permanently Ban
                                            </button>
                                        )}
                                        <button
                                            className={`btn-suspend${lowRated ? ' action-urged' : ''}`}
                                            disabled={actionLoading}
                                            onClick={() => openAction('warning', selected)}
                                        >
                                            Issue Warning
                                        </button>
                                        {/* Offered once there is anything on file worth reporting —
                                            a fraud flag or a rating that has already been warned. */}
                                        {(flagCount > 0 || warnCount > 0) && (
                                            <button
                                                className="btn-reject"
                                                disabled={actionLoading}
                                                onClick={() => openAction('police-case', selected)}
                                            >
                                                <i className="bi bi-shield-exclamation"></i> Police Case
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ─── Document lightbox ───────────────────────────────────── */}
            {lightboxDoc && (
                <div
                    className="record-modal-overlay record-lightbox-overlay"
                    onClick={() => setLightboxDoc(null)}
                >
                    <img
                        src={lightboxDoc.url}
                        alt={lightboxDoc.label}
                        className="record-lightbox-img"
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            )}

            {/* ─── Shared reason modal ──────────────────────────────────── */}
            {pendingAction && actionConfig && (
                <div
                    onClick={() => setPendingAction(null)}
                    style={{
                        position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 1100, padding: '20px',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            background: '#fff', borderRadius: '16px', width: '100%', maxWidth: '420px',
                            boxShadow: '0 20px 50px rgba(0,0,0,0.25)', padding: '24px',
                        }}
                    >
                        <h3 style={{ marginTop: 0 }}>{actionConfig.title}</h3>
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>
                            {pendingAction.record.name} — {pendingAction.record.phone || pendingAction.record.email}
                        </p>

                        {actionConfig.warn && (
                            <p style={{
                                background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b',
                                padding: '10px 12px', borderRadius: '8px', fontSize: '0.82rem',
                            }}>
                                {actionConfig.warn}
                            </p>
                        )}

                        {actionConfig.withSeverity && (
                            <select
                                value={actionSeverity}
                                onChange={(e) => setActionSeverity(e.target.value)}
                                style={{ ...inputStyle, marginBottom: '12px' }}
                            >
                                <option value="low">Low severity</option>
                                <option value="medium">Medium severity</option>
                                <option value="high">High severity</option>
                            </select>
                        )}

                        <textarea
                            value={actionReason}
                            onChange={(e) => setActionReason(e.target.value)}
                            placeholder={actionConfig.placeholder}
                            style={{ ...inputStyle, minHeight: '90px', marginBottom: '14px', resize: 'vertical' }}
                        />

                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                            <button className="btn-reject" onClick={() => setPendingAction(null)}>Cancel</button>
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

export default RiderRecords;

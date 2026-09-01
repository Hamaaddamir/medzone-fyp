import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import riderService from '../services/rider.service';
import { mediaUrl } from '../services/api';
import StarRating from '../components/StarRating';
import { ratingColor } from '../utils/rating';
import './rider.css';

const DOCUMENTS = [
    { key: 'riderPhoto', label: 'Your photo' },
    { key: 'cnicFront', label: 'CNIC front' },
    { key: 'cnicBack', label: 'CNIC back' },
    { key: 'license', label: 'Driving license' },
    { key: 'bikeRegistration', label: 'Vehicle registration' },
    { key: 'guarantorCnic', label: 'Guarantor CNIC' },
];

const dayMonth = (value) =>
    new Date(value).toLocaleDateString('en-PK', { month: 'short', day: 'numeric' });

export default function RiderProfile() {
    const [me, setMe] = useState(null);
    const [shifts, setShifts] = useState([]);
    const [reviews, setReviews] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        Promise.all([
            riderService.getMe(),
            riderService.getShifts(),
            // Reviews are supplementary: a failure here should leave the rest of
            // the profile intact rather than blanking the page.
            riderService.getMyReviews().catch(() => null),
        ])
            .then(([meRes, shiftRes, reviewRes]) => {
                if (!active) return;
                setMe(meRes.data);
                setShifts(shiftRes.data || []);
                setReviews(reviewRes);
            })
            .catch((err) => active && setError(err.message || 'Could not load your profile'))
            .finally(() => active && setLoading(false));
        return () => { active = false; };
    }, []);

    if (loading) return <div className="rdr-card"><span className="rdr-muted">Loading…</span></div>;
    if (error) return <div className="rdr-card"><span className="rdr-error">{error}</span></div>;
    if (!me) return null;

    // On-time deposit rate over closed shifts that actually owed cash. A rider who
    // has never carried cash has no rate rather than a misleading 0% or 100%.
    const owing = shifts.filter((s) => !s.isActive && s.codCollected > 0);
    const onTime = owing.filter((s) => s.depositStatus === 'deposited' && s.escalationStage === 0);
    const depositRate = owing.length > 0 ? Math.round((onTime.length / owing.length) * 100) : null;

    // Prefer the review endpoint's own count over the cached one on the user
    // record — they agree, but the endpoint is the source the list came from.
    const reviewCount = reviews?.totalReviews ?? me.totalReviews ?? 0;
    const recentReviews = reviews?.data || [];

    return (
        <>
            <div className="rdr-card" style={{ textAlign: 'center' }}>
                {me.photo ? (
                    <img src={mediaUrl(me.photo)} alt={me.name}
                        style={{ width: 84, height: 84, borderRadius: '50%', objectFit: 'cover', border: '3px solid #10b981' }} />
                ) : (
                    <div style={{
                        width: 84, height: 84, borderRadius: '50%', margin: '0 auto',
                        background: 'linear-gradient(135deg,#10b981,#059669)', color: '#fff',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 30, fontWeight: 800,
                    }}>
                        {(me.name || '?').trim().charAt(0).toUpperCase()}
                    </div>
                )}
                <div style={{ fontSize: 18, fontWeight: 800, color: '#111827', marginTop: 9 }}>{me.name}</div>
                <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginTop: 7, flexWrap: 'wrap' }}>
                    {me.zone && <span className="rdr-badge rdr-badge-zone">{me.zone}</span>}
                    {me.vehicleType && <span className="rdr-badge rdr-badge-live">{me.vehicleType}</span>}
                    <span className={`rdr-badge ${me.isApproved ? 'rdr-badge-paid' : 'rdr-badge-cod'}`}>
                        {me.isApproved ? 'Approved' : 'Pending approval'}
                    </span>
                </div>
            </div>

            <div className="rdr-money-grid">
                <div className="rdr-money">
                    <div className="rdr-money-label">Rating</div>
                    <div className="rdr-money-value" style={{ fontSize: 19 }}>
                        <StarRating value={me.rating} />
                    </div>
                    {/* An unrated rider gets a sentence, not "0.0 / 5 · 0 reviews",
                        which reads like a bad score rather than no score. */}
                    <div className="rdr-money-sub" style={{ color: reviewCount ? ratingColor(me.rating) : undefined }}>
                        {reviewCount
                            ? `${(Number(me.rating) || 0).toFixed(1)} / 5 · ${reviewCount} review${reviewCount === 1 ? '' : 's'}`
                            : 'No ratings yet — your first rated trip starts this off'}
                    </div>
                </div>
                <div className="rdr-money">
                    <div className="rdr-money-label">Deliveries</div>
                    <div className="rdr-money-value">{me.totalDeliveries ?? 0}</div>
                    <div className="rdr-money-sub">Rs {(me.totalEarnings ?? 0).toLocaleString()} earned</div>
                </div>
            </div>

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-person"></i> Personal information</p>
                <div className="rdr-row"><span>Name</span><span>{me.name}</span></div>
                <div className="rdr-row"><span>Phone</span><span>{me.phone || '—'}</span></div>
                <div className="rdr-row"><span>Email</span><span style={{ maxWidth: '58%' }}>{me.email}</span></div>
                <div className="rdr-row"><span>Address</span><span style={{ maxWidth: '58%' }}>{me.address || '—'}</span></div>
                <div className="rdr-row"><span>Guarantor phone</span><span>{me.guarantorPhone || '—'}</span></div>
                <p className="rdr-muted" style={{ marginTop: 8, marginBottom: 0 }}>
                    These details were verified at approval. Contact an admin to change them.
                </p>
            </div>

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-paperclip"></i> Documents</p>
                {DOCUMENTS.every((d) => !me.documents?.[d.key]) ? (
                    <span className="rdr-muted">No documents on file.</span>
                ) : DOCUMENTS.map((d) => {
                    const path = me.documents?.[d.key];
                    if (!path) return null;
                    return (
                        <div className="rdr-item" key={d.key}>
                            <span>{d.label}</span>
                            <a href={mediaUrl(path)} target="_blank" rel="noopener noreferrer"
                                style={{ fontWeight: 700, color: '#059669' }}>
                                View
                            </a>
                        </div>
                    );
                })}
            </div>

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-bicycle"></i> Vehicle</p>
                <div className="rdr-row"><span>Type</span><span>{me.vehicleType || '—'}</span></div>
                <div className="rdr-row"><span>Zone</span><span>{me.zone || '—'}</span></div>
            </div>

            {/* ── Customer reviews ── */}
            <div className="rdr-card">
                <p className="rdr-card-title">
                    <i className="bi bi-star"></i> Customer reviews
                </p>

                {reviewCount === 0 ? (
                    <p className="rdr-muted" style={{ margin: 0 }}>
                        No reviews yet. Customers are asked to rate you once a delivery is
                        confirmed — being on time and polite is what moves this.
                    </p>
                ) : (
                    <>
                        <div className="rdr-row">
                            <span>Average</span>
                            <span style={{ color: ratingColor(me.rating), fontWeight: 800 }}>
                                {(Number(me.rating) || 0).toFixed(1)} / 5
                            </span>
                        </div>
                        <div className="rdr-row">
                            <span>Total reviews</span>
                            <span>{reviewCount}</span>
                        </div>

                        {/* Star breakdown, highest first — a rider wants to see how many
                            of each, not a chart. */}
                        {reviews?.distribution && (
                            <div style={{ marginTop: 10 }}>
                                {[5, 4, 3, 2, 1].map((level) => {
                                    const n = reviews.distribution[level] || 0;
                                    const pct = reviewCount ? Math.round((n / reviewCount) * 100) : 0;
                                    return (
                                        <div key={level} className="rdr-dist">
                                            <span className="rdr-dist-label">{level}★</span>
                                            <span className="rdr-dist-track">
                                                <span className="rdr-dist-fill" style={{ width: `${pct}%` }} />
                                            </span>
                                            <span className="rdr-dist-count">{n}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {recentReviews.length > 0 && (
                            <>
                                <p className="rdr-card-title" style={{ marginTop: 14 }}>
                                    <i className="bi bi-chat-quote"></i> Recent
                                </p>
                                {recentReviews.map((r) => (
                                    <div key={r._id} style={{ borderBottom: '1px dashed #e5e7eb', padding: '8px 0' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                                            <StarRating value={r.rating} />
                                            <span className="rdr-muted">{dayMonth(r.createdAt)}</span>
                                        </div>
                                        {r.comment && (
                                            <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>
                                                “{r.comment}”
                                            </div>
                                        )}
                                        <div className="rdr-muted" style={{ fontSize: 11.5 }}>
                                            — {r.customerName}
                                            {r.orderIdDisplay ? ` · order ${r.orderIdDisplay}` : ''}
                                        </div>
                                    </div>
                                ))}
                            </>
                        )}
                    </>
                )}
            </div>

            {/* ── Account health ── */}
            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-heart-pulse"></i> Account health</p>
                <div className="rdr-row">
                    <span>Fraud flags</span>
                    <span style={{ color: me.fraudFlags?.length ? '#dc2626' : '#059669' }}>
                        {me.fraudFlags?.length || 0}
                    </span>
                </div>
                {/* Service warnings are a separate track from the cash-handling fraud
                    flags above, and escalate to a timed suspension rather than a ban. */}
                <div className="rdr-row">
                    <span>Service warnings</span>
                    <span style={{ color: me.warnings?.length ? '#b45309' : '#059669' }}>
                        {me.warnings?.length || 0}
                    </span>
                </div>
                <div className="rdr-row">
                    <span>On-time deposits</span>
                    <span>{depositRate === null ? 'No cash shifts yet' : `${depositRate}%`}</span>
                </div>
                <div className="rdr-row">
                    <span>Account status</span>
                    <span style={{ color: me.isActive ? '#059669' : '#dc2626' }}>
                        {me.isActive ? 'Active' : 'Deactivated'}
                    </span>
                </div>

                {me.fraudFlags?.length > 0 && (
                    <>
                        <p className="rdr-card-title" style={{ marginTop: 12 }}>
                            <i className="bi bi-exclamation-triangle"></i> Flag history
                        </p>
                        {me.fraudFlags.map((f, i) => (
                            <div key={f._id || i} style={{ borderBottom: '1px dashed #e5e7eb', padding: '8px 0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                    <span className="rdr-badge rdr-badge-returned">{f.severity}</span>
                                    <span className="rdr-muted">
                                        {f.issuedAt ? new Date(f.issuedAt).toLocaleDateString() : ''}
                                    </span>
                                </div>
                                <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>{f.reason}</div>
                                <div className="rdr-muted" style={{ fontSize: 11.5 }}>
                                    {/* A system-raised flag has no issuing admin — the backend
                                        leaves issuedBy unset for those. */}
                                    Issued by {f.issuedBy?.name || 'System'}
                                </div>
                            </div>
                        ))}
                    </>
                )}

                {me.warnings?.length > 0 && (
                    <>
                        <p className="rdr-card-title" style={{ marginTop: 12 }}>
                            <i className="bi bi-exclamation-circle"></i> Service warnings
                        </p>
                        {me.warnings.map((w, i) => (
                            <div key={w._id || i} style={{ borderBottom: '1px dashed #e5e7eb', padding: '8px 0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                    <span className="rdr-badge rdr-badge-cod">{w.severity}</span>
                                    <span className="rdr-muted">
                                        {w.issuedAt ? new Date(w.issuedAt).toLocaleDateString() : ''}
                                    </span>
                                </div>
                                <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>{w.reason}</div>
                                <div className="rdr-muted" style={{ fontSize: 11.5 }}>
                                    Issued by {w.issuedBy?.name || 'System'}
                                </div>
                            </div>
                        ))}
                    </>
                )}

                {me.isSuspended && (
                    <div className="rdr-warn-box" style={{ marginTop: 12 }}>
                        <strong>Your account is suspended.</strong>
                        {me.suspensionReason ? ` ${me.suspensionReason}` : ''}
                        {me.suspendedUntil
                            ? ` It lifts automatically on ${new Date(me.suspendedUntil).toLocaleDateString()}.`
                            : ' Contact an admin to have it reviewed.'}
                    </div>
                )}
            </div>

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-bank"></i> Payout account</p>
                <div className="rdr-row"><span>Bank / IBAN</span><span>{me.bankAccount || '—'}</span></div>
                <div className="rdr-row"><span>JazzCash</span><span>{me.jazzCash || '—'}</span></div>
                <div className="rdr-row"><span>EasyPaisa</span><span>{me.easyPaisa || '—'}</span></div>
                <Link to="/rider/payments" className="rdr-btn rdr-btn-outline rdr-btn-block"
                    style={{ marginTop: 10, textDecoration: 'none' }}>
                    <i className="bi bi-pencil"></i> Edit payout account
                </Link>
            </div>
        </>
    );
}

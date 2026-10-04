import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import PharmacyMap from '../components/PharmacyMap';
import OrderChatPanel from '../components/chat/OrderChatPanel';
import riderService from '../services/rider.service';
import { useSocket } from '../context/SocketContext';
import { getOrderItems } from '../utils/orderItems';
import { getRiderState, subscribe, setRiderState, refreshRiderState, setOtpState, clearOtpState } from './riderStore';
import { ZONE_CENTRES, DEFAULT_CENTRE } from '../utils/zoneCentres';
import { getLocationState, subscribeLocation } from './riderLocationStore';
import './rider.css';

// `customerId` / `pharmacistId` arrive as bare ids from the rider endpoints but as
// populated objects from elsewhere. String() on a populated object yields
// "[object Object]", which would silently make the chat peer id garbage.
const idOf = (ref) => (ref && typeof ref === 'object' ? ref._id : ref);

// The manager presets, from the brief's own use cases. Plain text sends, so each
// one is an ordinary audited chat row rather than a special message type.
const MANAGER_QUICK = [
    { icon: '⏳', label: 'Not ready yet', text: 'Medicine not ready yet, waiting 10 min.' },
    { icon: '🏠', label: 'Customer not home', text: 'Customer not home — should I return the order?' },
    { icon: '💊', label: 'Wrong medicine', text: 'Wrong medicine in the bag, I need a replacement.' },
];

// Rider position is simulated for the FYP, as the brief specifies. One fixed
// point per zone rather than a random walk: a jittering marker looks like a bug,
// and nothing downstream measures distance against it. Now shared with the admin
// fleet map too (utils/zoneCentres.js), so both sides of the app agree on where a
// zone "is".

// The stages a delivery moves through, in order. Drives both the progress bar
// and which single action button is offered — a rider should never have to pick
// the right button, only press the next one.
const STAGES = ['accepted', 'at_pharmacy', 'picked_up', 'arrived', 'verified'];

export default function RiderHome() {
    const rider = useSyncExternalStore(subscribe, getRiderState);
    const { socket, riderOffers, clearRiderOffer, orderUpdateFlag, otpReveal } = useSocket();

    const [active, setActive] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    // OTP entry, the return flow's reason/code, all persisted in riderStore so
    // switching tabs mid-entry doesn't lose them — see riderStore.js's `otp` slice.
    const otp = rider.otp.code;
    const otpError = rider.otp.error;
    const showReturn = rider.otp.showReturn;
    const returnReason = rider.otp.returnReason;
    const returnOtp = rider.otp.returnCode;
    const returning = rider.otp.returning;
    const setOtp = (code) => setOtpState({ code });
    const setOtpError = (error) => setOtpState({ error });
    const setShowReturn = (showReturn) => setOtpState({ showReturn });
    const setReturnReason = (returnReason) => setOtpState({ returnReason });
    const setReturnOtp = (returnCode) => setOtpState({ returnCode });
    const setReturning = (returning) => setOtpState({ returning });
    const [zone, setZone] = useState('');
    // Which order-scoped thread is open: 'customer', 'manager', or null.
    const [chatWith, setChatWith] = useState(null);

    // The offer currently on screen, and its live countdown.
    const [offer, setOffer] = useState(null);
    const [secondsLeft, setSecondsLeft] = useState(0);
    const declinedRef = useRef(new Set());

    // Batch H2: the rider's real position (or the zone they picked after denying
    // location). Until the first fix arrives — or when the rider is offline and
    // nothing has been asked yet — the map still needs somewhere to look, so it
    // falls back to the zone on their profile, as it always used to.
    const liveLocation = useSyncExternalStore(subscribeLocation, getLocationState);
    const location = useMemo(
        () => liveLocation.position || ZONE_CENTRES[zone] || DEFAULT_CENTRE,
        [liveLocation.position, zone]
    );

    const loadActive = useCallback(async () => {
        try {
            const [res, me] = await Promise.all([
                riderService.getDeliveries({ scope: 'active' }),
                riderService.getMe(),
            ]);
            const list = res?.data || [];
            // The one the rider has actually taken on; an unanswered offer is
            // shown by the popup instead.
            setActive(list.find((o) => o.riderAcceptedAt) || null);
            setZone(me?.data?.zone || '');
            setError('');
        } catch (err) {
            setError(err.message || 'Could not load your delivery');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { loadActive(); }, [loadActive]);
    useEffect(() => { if (orderUpdateFlag) loadActive(); }, [orderUpdateFlag, loadActive]);
    useEffect(() => { if (!rider.loaded) refreshRiderState(); }, [rider.loaded]);

    // The persisted OTP slice belongs to whichever delivery it was entered
    // for. A brand-new active order (a different id, or none at all after
    // one that just finished) means any leftover digits/errors are stale.
    // Gated on `!loading`: right after a remount (tab switch back to Home),
    // `active` is momentarily null again while loadActive() re-fetches it —
    // without this gate that instant would look like "order gone" and wipe
    // the very state this is supposed to preserve.
    useEffect(() => {
        if (loading) return;
        const activeId = active?._id || null;
        if (rider.otp.orderId !== activeId) {
            if (!activeId) {
                clearOtpState();
            } else {
                setOtpState({
                    orderId: activeId, code: '', error: '',
                    showReturn: false, returning: false, returnReason: '', returnCode: '', returnError: '',
                });
            }
        }
        // Only re-checked when the active order identity (or the loading gate
        // above) changes — otp/rider are read from the store, not tracked here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active?._id, loading]);

    // Countdown to the code's 15-minute TTL (utils/otp.js's OTP_TTL_MINUTES,
    // mirrored here since the two runtimes can't share a module), from the
    // issuance timestamp alone — never the code itself. "MM:SS", or null once
    // expired or before a code has been issued.
    const [otpSecondsLeft, setOtpSecondsLeft] = useState(null);
    useEffect(() => {
        const issuedAt = active?.otpIssuedAt;
        if (!issuedAt) {
            setOtpSecondsLeft(null);
            return undefined;
        }
        const OTP_TTL_MS = 15 * 60 * 1000;
        const tick = () => {
            const left = Math.max(0, OTP_TTL_MS - (Date.now() - new Date(issuedAt).getTime()));
            setOtpSecondsLeft(Math.ceil(left / 1000));
        };
        tick();
        const timer = setInterval(tick, 1000);
        return () => clearInterval(timer);
    }, [active?.otpIssuedAt]);

    const formatCountdown = (seconds) => {
        if (seconds === null || seconds === undefined) return null;
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m}:${String(s).padStart(2, '0')}`;
    };

    // Live position: from pickup until the OTP is verified — the window the
    // brief calls "on the road". Position is simulated by advancing an index
    // into the order's own cached route, the same posture ZONE_CENTRES already
    // takes for the map marker, rather than real GPS (a desktop browser's
    // watchPosition returns one static ISP-derived point and would never move).
    useEffect(() => {
        if (!socket || !active?._id || !active.riderPickedUpAt || active.otpVerified) {
            return undefined;
        }

        let cancelled = false;
        let timer = null;
        let points = null;
        let index = 0;
        const orderId = active._id;

        riderService.getRoute(orderId).then((res) => {
            if (cancelled) return;
            points = res?.data?.points || [];
            index = res?.data?.currentIndex || 0;
            if (points.length < 2) return;

            const TICK_MS = 5000;
            // A trip covers its whole route in roughly three minutes — plenty of
            // time to see it move on a demo, short enough not to make every
            // delivery feel like it's crawling.
            const TRIP_DURATION_MS = 3 * 60 * 1000;
            const step = Math.max(1, Math.ceil(points.length / (TRIP_DURATION_MS / TICK_MS)));

            timer = setInterval(() => {
                index = Math.min(index + step, points.length - 1);
                socket.emit('rider_location', { orderId, index });
            }, TICK_MS);
        }).catch(() => {
            // No route, no tracking — the map falls back to the static pins on
            // whichever page is watching, nothing here needs to surface an error.
        });

        return () => {
            cancelled = true;
            if (timer) clearInterval(timer);
        };
    }, [socket, active?._id, active?.riderPickedUpAt, active?.otpVerified]);

    // Pick up the newest offer the socket queued. RiderHome is the single draining
    // consumer, so it clears the queue itself — two clearers would race, which is
    // what the SocketContext comments warn about for the cashier queue.
    useEffect(() => {
        const next = (riderOffers || []).find(
            (o) => o?.orderId && !declinedRef.current.has(o.orderId)
        );
        if (next && (!offer || offer.orderId !== next.orderId)) {
            setOffer(next);
        }
    }, [riderOffers, offer]);

    // The countdown reads the server's deadline rather than starting its own 30s
    // clock, so a slow push cannot hand the rider extra time.
    useEffect(() => {
        if (!offer?.offerExpiresAt) {
            setSecondsLeft(0);
            return undefined;
        }
        const tick = () => {
            const left = Math.ceil((new Date(offer.offerExpiresAt) - Date.now()) / 1000);
            setSecondsLeft(Math.max(0, left));
            if (left <= 0) {
                // Auto-decline is what the brief asks for: no answer means the
                // order returns to the pool. The server enforces this too — the
                // sweep reclaims it — so this only closes the popup promptly.
                declinedRef.current.add(offer.orderId);
                clearRiderOffer?.(offer.orderId);
                setOffer(null);
            }
        };
        tick();
        const timer = setInterval(tick, 250);
        return () => clearInterval(timer);
    }, [offer, clearRiderOffer]);

    const dismissOffer = (orderId) => {
        declinedRef.current.add(orderId);
        clearRiderOffer?.(orderId);
        setOffer(null);
    };

    const acceptOffer = async () => {
        if (!offer) return;
        setBusy(true);
        try {
            await riderService.accept(offer.orderId);
            dismissOffer(offer.orderId);
            setRiderState({ riderStatus: 'on-delivery' });
            await loadActive();
        } catch (err) {
            setError(err.message || 'Could not accept');
            dismissOffer(offer.orderId);
        } finally {
            setBusy(false);
        }
    };

    const declineOffer = async () => {
        if (!offer) return;
        const id = offer.orderId;
        dismissOffer(id);
        try {
            await riderService.decline(id);
        } catch {
            // Already reclaimed by the sweep — nothing to undo.
        }
        await loadActive();
    };

    // ── Stage actions ──
    const runStage = async (fn, successState) => {
        setBusy(true);
        setError('');
        try {
            await fn();
            if (successState) setRiderState(successState);
            await loadActive();
        } catch (err) {
            setError(err.message || 'That did not work');
        } finally {
            setBusy(false);
        }
    };

    // Ask the customer to share their number for this delivery. Also fired by the
    // third quick message, so the chat carries the request as an ordinary message
    // and the customer sees who is asking and why.
    // useCallback so the quick-message list below keeps a stable identity between
    // renders rather than being rebuilt on every keystroke elsewhere on the page.
    const requestContact = useCallback(async () => {
        if (!active) return;
        setBusy(true);
        setError('');
        try {
            await riderService.requestContact(active._id);
            await loadActive();
        } catch (err) {
            setError(err.message || 'Could not ask the customer');
        } finally {
            setBusy(false);
        }
    }, [active, loadActive]);

    // The three customer presets from the brief. Built here rather than at module
    // level because the third carries a side effect — it also flips the order's
    // contactShareStatus so the customer gets a Yes/No prompt.
    const customerQuick = useMemo(() => [
        { icon: '📍', label: 'Address?', text: 'Address confirmed?' },
        { icon: '🛵', label: 'Leaving now', text: 'I am leaving the pharmacy now.' },
        {
            icon: '📞',
            label: 'Share number',
            text: 'Please share your contact number for delivery.',
            onSend: requestContact,
        },
    ], [requestContact]);

    const verifyOtp = async () => {
        setOtpError('');
        if (!/^\d{4}$/.test(otp.trim())) {
            setOtpError('Enter the 4 digits the customer read out');
            return;
        }
        setBusy(true);
        try {
            await riderService.verifyDeliveryOtp(active._id, otp.trim());
            setOtp('');
            await loadActive();
        } catch (err) {
            setOtpError(err.message || 'Incorrect code');
        } finally {
            setBusy(false);
        }
    };

    const verifyReturn = async () => {
        setOtpError('');
        if (!/^\d{4}$/.test(returnOtp.trim())) {
            setOtpError('Enter the 4 digits the manager gave you');
            return;
        }
        setBusy(true);
        try {
            await riderService.verifyReturnOtp(active._id, returnOtp.trim());
            setReturnOtp('');
            setShowReturn(false);
            setReturning(false);
            setRiderState({ riderStatus: 'online' });
            await loadActive();
        } catch (err) {
            setOtpError(err.message || 'Incorrect code');
        } finally {
            setBusy(false);
        }
    };

    const stageIndex = (order) => {
        if (!order) return -1;
        if (order.otpVerified) return 4;
        if (order.riderArrivedAt) return 3;
        if (order.riderPickedUpAt) return 2;
        if (order.riderAcceptedAt) return 0;
        return -1;
    };

    const addressText = (a) =>
        a?.street ? [a.street, a.city, a.state].filter(Boolean).join(', ') : 'No address provided';

    // Hands the rider off to their own maps app — the in-app map is a simulated
    // overview, not turn-by-turn navigation.
    const navigateExternal = (order) => {
        const dest = encodeURIComponent(addressText(order.deliveryAddress));
        window.open(
            `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`,
            '_blank',
            'noopener,noreferrer'
        );
    };

    const idx = stageIndex(active);

    return (
        <>
            {error && <div className="rdr-card" style={{ borderLeft: '4px solid #ef4444' }}><span className="rdr-error">{error}</span></div>}

            <div className="rdr-map">
                <PharmacyMap
                    pharmacies={[]}
                    userLocation={location}
                    onSelectPharmacy={null}
                    routeCoords={null}
                />
            </div>

            {!rider.isActive && (
                <div className="rdr-card">
                    <p className="rdr-card-title"><i className="bi bi-power"></i> You are off shift</p>
                    <p className="rdr-muted" style={{ marginBottom: 0 }}>
                        Tap <strong>Offline</strong> at the top of the screen to clock in and start
                        receiving deliveries.
                    </p>
                </div>
            )}

            {loading && <div className="rdr-card"><span className="rdr-muted">Loading…</span></div>}

            {!loading && !active && rider.isActive && (
                <div className="rdr-card">
                    <div className="rdr-empty">
                        <span className="rdr-empty-icon">🛵</span>
                        <div className="rdr-empty-title">Waiting for deliveries</div>
                        <div className="rdr-muted">
                            {rider.riderStatus === 'online'
                                ? 'You are online. New offers will appear here.'
                                : 'Go online to start receiving offers.'}
                        </div>
                    </div>
                </div>
            )}

            {/* ── Active delivery ── */}
            {active && (
                <div className="rdr-card">
                    <div className="rdr-stage-label">
                        {idx >= 4 ? 'Code verified — complete the delivery'
                            : idx === 3 ? 'Ask the customer for their code'
                                : idx === 2 ? 'On the way to the customer'
                                    : 'Collect from the pharmacy'}
                    </div>
                    <div className="rdr-stages">
                        {STAGES.map((s, i) => (
                            <span key={s} className={`rdr-stage${i <= idx ? ' done' : ''}`} />
                        ))}
                    </div>

                    <div className="rdr-row">
                        <span>Order</span>
                        <span>{active.orderId}</span>
                    </div>
                    <div className="rdr-row">
                        <span>Payment</span>
                        <span>
                            <span className={`rdr-badge ${active.isCod ? 'rdr-badge-cod' : 'rdr-badge-paid'}`}>
                                {active.isCod ? `COD Rs ${active.collectAmount}` : 'Prepaid'}
                            </span>
                        </span>
                    </div>
                    <div className="rdr-row">
                        <span>Your fee</span>
                        <span>Rs {active.riderEarning}</span>
                    </div>
                    <div className="rdr-row">
                        <span>Customer</span>
                        <span>{active.customerName}</span>
                    </div>
                    {/* The number is masked until the customer shares it, so the
                        in-chat request means something. Before that there is
                        nothing to dial, hence a request button rather than a link. */}
                    {active.contactNumber && (
                        <div className="rdr-row">
                            <span>Phone</span>
                            <span>
                                {active.contactShared ? (
                                    <a href={`tel:${active.contactNumber}`}>{active.contactNumber}</a>
                                ) : (
                                    <>
                                        <span style={{ color: '#9ca3af' }}>{active.contactNumber}</span>
                                        {active.contactShareStatus === 'requested' ? (
                                            <span className="rdr-badge rdr-badge-cod" style={{ marginLeft: 6 }}>
                                                asked
                                            </span>
                                        ) : active.contactShareStatus === 'declined' ? (
                                            <span className="rdr-badge rdr-badge-returned" style={{ marginLeft: 6 }}>
                                                declined
                                            </span>
                                        ) : (
                                            <button
                                                type="button"
                                                className="rdr-link-btn"
                                                disabled={busy}
                                                onClick={requestContact}
                                            >
                                                ask to share
                                            </button>
                                        )}
                                    </>
                                )}
                            </span>
                        </div>
                    )}
                    <div className="rdr-row">
                        <span>Deliver to</span>
                        <span style={{ maxWidth: '58%' }}>{addressText(active.deliveryAddress)}</span>
                    </div>

                    <p className="rdr-card-title" style={{ marginTop: 14 }}>
                        <i className="bi bi-capsule"></i> Items
                    </p>
                    {getOrderItems(active).map((item, i) => (
                        <div className="rdr-item" key={item.medicineId || i}>
                            <span>{item.name}</span>
                            <span className="rdr-item-qty">×{item.quantity}</span>
                        </div>
                    ))}

                    {/* Two rows, not three buttons in one: at the 44px minimum
                        touch height three side by side are unusably narrow on a
                        phone. Navigate takes the full width, the two chats share
                        the next row. */}
                    <div className="rdr-btn-row">
                        <button className="rdr-btn rdr-btn-outline rdr-btn-block" onClick={() => navigateExternal(active)}>
                            <i className="bi bi-signpost-2"></i> Navigate
                        </button>
                    </div>
                    <div className="rdr-btn-row">
                        {/* Opens the delivery's own thread in place. This used to
                            navigate to /rider/support, which created a
                            person-scoped conversation and redirected again to
                            /rider/chat — two page hops away from the doorstep. */}
                        <button
                            className="rdr-btn rdr-btn-outline"
                            onClick={() => setChatWith('customer')}
                        >
                            <i className="bi bi-chat-dots"></i> Customer
                        </button>
                        <button
                            className="rdr-btn rdr-btn-outline"
                            onClick={() => setChatWith('manager')}
                        >
                            <i className="bi bi-shop"></i> Manager
                        </button>
                    </div>

                    {/* One button per stage: the next thing to do, never a menu. */}
                    <div className="rdr-btn-row">
                        {idx === 0 && (
                            <button className="rdr-btn rdr-btn-primary rdr-btn-block" disabled={busy}
                                onClick={() => runStage(() => riderService.arrivedPharmacy(active._id))}>
                                <i className="bi bi-shop"></i> Arrived at Pharmacy
                            </button>
                        )}
                        {idx === 0 && (
                            <button className="rdr-btn rdr-btn-primary rdr-btn-block" disabled={busy}
                                onClick={() => runStage(() => riderService.pickedUp(active._id))}>
                                <i className="bi bi-bag-check"></i> Picked Up
                            </button>
                        )}
                        {idx === 2 && (
                            <button className="rdr-btn rdr-btn-primary rdr-btn-block" disabled={busy}
                                onClick={() => runStage(() => riderService.arrivedCustomer(active._id, {
                                    lat: location[0], lng: location[1],
                                }))}>
                                <i className="bi bi-geo-alt"></i> Arrived at Customer
                            </button>
                        )}
                        {idx >= 4 && (
                            <button className="rdr-btn rdr-btn-primary rdr-btn-block" disabled={busy}
                                onClick={() => runStage(
                                    () => riderService.markDelivered(active._id),
                                    { riderStatus: 'online' }
                                )}>
                                <i className="bi bi-check2-circle"></i> Mark Delivered
                            </button>
                        )}
                    </div>

                    {/* ── OTP entry, once the customer has been told the code ── */}
                    {idx === 3 && (
                        <div style={{ marginTop: 14 }}>
                            <p className="rdr-card-title"><i className="bi bi-shield-lock"></i> Delivery code</p>
                            <p className="rdr-muted" style={{ marginBottom: 8 }}>
                                {otpReveal?.orderId === active._id
                                    ? otpReveal.message
                                    : 'Please ask the customer for their 4-digit code.'}
                            </p>
                            <input
                                className={`rdr-otp-input${otpError ? ' error' : ''}`}
                                inputMode="numeric"
                                maxLength={4}
                                placeholder="––––"
                                value={otp}
                                onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '')); setOtpError(''); }}
                            />
                            {otpError && <span className="rdr-error">{otpError}</span>}
                            {otpSecondsLeft !== null && (
                                <p className={`rdr-muted${otpSecondsLeft === 0 ? ' rdr-error' : ''}`} style={{ marginTop: 6, marginBottom: 0 }}>
                                    {otpSecondsLeft > 0
                                        ? `Code expires in ${formatCountdown(otpSecondsLeft)}`
                                        : 'Code expired — ask the customer to resend it.'}
                                </p>
                            )}
                            <div className="rdr-btn-row">
                                <button className="rdr-btn rdr-btn-primary rdr-btn-block" disabled={busy || otp.length !== 4} onClick={verifyOtp}>
                                    {busy ? 'Checking…' : 'Verify code'}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* ── Return, if the customer refuses ── */}
                    {idx >= 2 && !active.otpVerified && (
                        <div style={{ marginTop: 14, borderTop: '1px solid #e5e7eb', paddingTop: 12 }}>
                            {!returning ? (
                                <button className="rdr-btn rdr-btn-danger rdr-btn-block" disabled={busy}
                                    onClick={() => setShowReturn(true)}>
                                    <i className="bi bi-arrow-return-left"></i> Customer refused — return to pharmacy
                                </button>
                            ) : (
                                <>
                                    <p className="rdr-card-title"><i className="bi bi-shield-lock"></i> Return code</p>
                                    <p className="rdr-muted" style={{ marginBottom: 8 }}>
                                        Take the order back and ask the manager for the 4-digit code.
                                    </p>
                                    <input
                                        className={`rdr-otp-input${otpError ? ' error' : ''}`}
                                        inputMode="numeric"
                                        maxLength={4}
                                        placeholder="––––"
                                        value={returnOtp}
                                        onChange={(e) => { setReturnOtp(e.target.value.replace(/\D/g, '')); setOtpError(''); }}
                                    />
                                    {otpError && <span className="rdr-error">{otpError}</span>}
                                    {otpSecondsLeft !== null && (
                                        <p className={`rdr-muted${otpSecondsLeft === 0 ? ' rdr-error' : ''}`} style={{ marginTop: 6, marginBottom: 0 }}>
                                            {otpSecondsLeft > 0
                                                ? `Code expires in ${formatCountdown(otpSecondsLeft)}`
                                                : 'Code expired — ask the manager to resend it.'}
                                        </p>
                                    )}
                                    <div className="rdr-btn-row">
                                        <button className="rdr-btn rdr-btn-primary rdr-btn-block"
                                            disabled={busy || returnOtp.length !== 4} onClick={verifyReturn}>
                                            {busy ? 'Checking…' : 'Confirm return'}
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* ── Incoming offer ── */}
            {offer && (
                <div className="rdr-offer-overlay">
                    <div className="rdr-offer">
                        <div className="rdr-offer-head">
                            <div>
                                <div className="rdr-offer-title">New delivery</div>
                                <div className="rdr-muted">{offer.pharmacyName || 'Pharmacy'}</div>
                            </div>
                            <div className={`rdr-countdown${secondsLeft <= 10 ? ' urgent' : ''}`}>
                                {secondsLeft}
                            </div>
                        </div>

                        <div className="rdr-row">
                            <span>Order</span>
                            <span>{offer.orderIdDisplay}</span>
                        </div>
                        <div className="rdr-row">
                            <span>Payment</span>
                            <span>
                                <span className={`rdr-badge ${offer.isCod ? 'rdr-badge-cod' : 'rdr-badge-paid'}`}>
                                    {offer.isCod ? 'Collect cash' : 'Prepaid'}
                                </span>
                            </span>
                        </div>
                        <div className="rdr-row">
                            <span>{offer.isCod ? 'Collect from customer' : 'Order value'}</span>
                            <span>Rs {offer.isCod ? offer.collectAmount : offer.totalAmount}</span>
                        </div>
                        <div className="rdr-row total">
                            <span>You earn</span>
                            <span>Rs {Math.round((offer.deliveryFee || 0) * 0.9)}</span>
                        </div>
                        <div className="rdr-row">
                            <span>Deliver to</span>
                            <span style={{ maxWidth: '58%' }}>{addressText(offer.deliveryAddress)}</span>
                        </div>

                        {offer.isCod && rider.capReached && (
                            <div className="rdr-muted" style={{ marginBottom: '8px' }}>
                                Cash cap reached — deposit pending COD before accepting another cash order.
                            </div>
                        )}

                        <div className="rdr-btn-row">
                            <button className="rdr-btn rdr-btn-neutral" disabled={busy} onClick={declineOffer}>
                                Decline
                            </button>
                            <button
                                className="rdr-btn rdr-btn-primary"
                                disabled={busy || secondsLeft === 0 || (offer.isCod && rider.capReached)}
                                onClick={acceptOffer}
                            >
                                {busy ? 'Accepting…' : 'Accept'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Return reason ── */}
            {showReturn && (
                <div className="rdr-modal-overlay" onClick={() => !busy && setShowReturn(false)}>
                    <div className="rdr-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>Return this order?</h3>
                        <p className="rdr-muted">
                            The pharmacy will be sent a code. Take the order back and ask the manager
                            for it. You will owe nothing for this delivery.
                        </p>
                        <div className="rdr-field">
                            <label>Why is it being returned?</label>
                            <textarea
                                value={returnReason}
                                onChange={(e) => setReturnReason(e.target.value)}
                                placeholder="e.g. Customer not at home, refused the order…"
                            />
                        </div>
                        <div className="rdr-btn-row">
                            <button className="rdr-btn rdr-btn-outline" disabled={busy} onClick={() => setShowReturn(false)}>
                                Cancel
                            </button>
                            <button className="rdr-btn rdr-btn-danger" disabled={busy}
                                onClick={async () => {
                                    setBusy(true);
                                    try {
                                        await riderService.startReturn(active._id, returnReason.trim());
                                        setShowReturn(false);
                                        setReturning(true);
                                        await loadActive();
                                    } catch (err) {
                                        setError(err.message || 'Could not start the return');
                                    } finally {
                                        setBusy(false);
                                    }
                                }}>
                                {busy ? 'Working…' : 'Start return'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Order chat ──
                Mounted last so it layers over the delivery panel, but at a lower
                z-index than the offer sheet: a new delivery offer must still win
                over an open chat. */}
            {chatWith && active && (
                <OrderChatPanel
                    orderId={active._id}
                    orderIdDisplay={active.orderId}
                    peerId={chatWith === 'manager' ? idOf(active.pharmacistId) : idOf(active.customerId)}
                    peerName={chatWith === 'manager' ? 'Pharmacy' : active.customerName}
                    peerLabel={chatWith === 'manager' ? 'Manager' : 'Customer'}
                    quickMessages={chatWith === 'manager' ? MANAGER_QUICK : customerQuick}
                    onClose={() => setChatWith(null)}
                />
            )}
        </>
    );
}

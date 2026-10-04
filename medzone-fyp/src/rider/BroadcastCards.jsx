import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../context/SocketContext';
import riderService from '../services/rider.service';
import { setRiderState } from './riderStore';
import { getLocationState, subscribeLocation } from './riderLocationStore';
import { haversineKm } from '../utils/geoDistance';
import { showToast } from '../utils/toastStore';

// The rider-picks order pool (Batch H1). Mounted once in RiderLayout so a card
// appears whichever tab the rider is on. Shows area only — the full address is
// withheld until the accept succeeds.
export default function BroadcastCards() {
    const { broadcastOrders, dismissBroadcastOrder, bumpOrderUpdate } = useSocket();
    const navigate = useNavigate();
    const [now, setNow] = useState(() => Date.now());
    const [busyId, setBusyId] = useState(null);
    // Orders this rider lost on the accept call itself (409), as opposed to the
    // ones the server told every rider about via `order_taken`.
    const [lostIds, setLostIds] = useState(() => new Set());

    useEffect(() => {
        if (!broadcastOrders.length) return undefined;
        const timer = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(timer);
    }, [broadcastOrders.length]);

    // The countdown ends the card; the server enforces the same deadline.
    useEffect(() => {
        broadcastOrders.forEach((o) => {
            if (!o.taken && o.expiresAt <= now) dismissBroadcastOrder(o.orderId);
        });
    }, [now, broadcastOrders, dismissBroadcastOrder]);

    // Nearest pharmacy first, measured from where the rider is right now (their
    // real position, or the centre of the zone they picked) — the pharmacy is the
    // first place they have to go. The distance the server stamped on the card
    // was measured at broadcast time; this one follows the rider as they move.
    const liveLocation = useSyncExternalStore(subscribeLocation, getLocationState);
    const rows = useMemo(() => {
        const origin = liveLocation.position;
        return broadcastOrders
            .map((o) => {
                const live = origin && typeof o.pharmacyLat === 'number' && typeof o.pharmacyLng === 'number'
                    ? haversineKm(origin[0], origin[1], o.pharmacyLat, o.pharmacyLng)
                    : o.distanceKm;
                return { order: o, km: typeof live === 'number' ? live : null };
            })
            .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
    }, [broadcastOrders, liveLocation.position]);

    if (!broadcastOrders.length) return null;

    const accept = async (order) => {
        setBusyId(order.orderId);
        try {
            await riderService.acceptBroadcast(order.orderId);
            dismissBroadcastOrder(order.orderId);
            setRiderState({ riderStatus: 'on-delivery' });
            showToast({ title: 'Order accepted', message: 'Head to the pharmacy to collect it.', variant: 'success' });
            bumpOrderUpdate();
            navigate('/rider/home');
        } catch (err) {
            if (err?.taken) {
                setLostIds((prev) => new Set(prev).add(order.orderId));
                setTimeout(() => dismissBroadcastOrder(order.orderId), 3000);
            } else {
                dismissBroadcastOrder(order.orderId);
                showToast({
                    title: err?.message || 'Could not accept this order',
                    variant: 'warning',
                });
            }
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div className="rdr-pool" role="region" aria-label="New orders nearby">
            {rows.map(({ order: o, km }) => {
                const gone = o.taken || lostIds.has(o.orderId);
                const secondsLeft = Math.max(0, Math.ceil((o.expiresAt - now) / 1000));
                return (
                    <div key={o.orderId} className={`rdr-pool-card${gone ? ' rdr-pool-card-gone' : ''}`}>
                        <div className="rdr-pool-head">
                            <div>
                                <div className="rdr-offer-title">{o.pharmacyName}</div>
                                <div className="rdr-muted">📍 {o.customerArea}</div>
                            </div>
                            {!gone && <div className="rdr-pool-timer">{secondsLeft}s</div>}
                        </div>
                        <div className="rdr-pool-meta">
                            <span className="rdr-pool-earn">Rs {o.riderEarnings}</span>
                            <span className="rdr-muted">
                                {km === null ? '' : `${km.toFixed(1)} km to pharmacy`}
                            </span>
                        </div>
                        {gone ? (
                            <div className="rdr-pool-taken">Already taken</div>
                        ) : (
                            <button
                                className="rdr-btn rdr-btn-primary rdr-btn-block"
                                disabled={busyId === o.orderId}
                                onClick={() => accept(o)}
                            >
                                {busyId === o.orderId ? 'Accepting…' : 'Accept'}
                            </button>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

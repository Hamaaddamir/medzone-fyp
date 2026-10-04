import { useSyncExternalStore } from 'react';
import {
    getLocationState,
    subscribeLocation,
    setZonePosition,
    dismissLocationBanner,
} from './riderLocationStore';
import { RIDER_FALLBACK_ZONES, centreForZone } from '../utils/zoneCentres';

// Shown while an online rider has not given the browser location access. It never
// blocks going online: a rider on the zone fallback still receives and accepts
// orders, they just get coarser distance sorting.
export default function LocationFallback({ online }) {
    const loc = useSyncExternalStore(subscribeLocation, getLocationState);

    if (!online || loc.permission !== 'denied') return null;

    return (
        <>
            {!loc.bannerDismissed && (
                <div className="rdr-banner rdr-banner-warn" role="alert">
                    <i className="bi bi-geo-alt-fill"></i>
                    <span>
                        Location required to receive nearby orders. Enable location in your browser
                        settings, or select your area below.
                    </span>
                    <button
                        className="rdr-banner-action"
                        style={{ background: 'none', border: 'none' }}
                        onClick={dismissLocationBanner}
                        aria-label="Dismiss"
                    >
                        <i className="bi bi-x-lg"></i>
                    </button>
                </div>
            )}
            <div className="rdr-card rdr-zone-picker">
                <label htmlFor="rdr-zone-select" className="rdr-card-title">
                    <i className="bi bi-pin-map"></i> Your area
                </label>
                <select
                    id="rdr-zone-select"
                    className="rdr-zone-select"
                    value={loc.zone}
                    onChange={(e) => setZonePosition(e.target.value, centreForZone(e.target.value))}
                >
                    <option value="" disabled>Select your area…</option>
                    {RIDER_FALLBACK_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
            </div>
        </>
    );
}

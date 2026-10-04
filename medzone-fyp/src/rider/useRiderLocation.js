import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
    getLocationState,
    subscribeLocation,
    setGpsPosition,
    setPermissionDenied,
    setZonePosition,
} from './riderLocationStore';
import { centreForZone } from '../utils/zoneCentres';

// How often a position is accepted and reported. While a delivery is in progress
// the customer and manager want a fresh point; when idle only the dispatch radius
// query cares, and 30s is well inside the server's two-minute freshness window.
export const DELIVERY_INTERVAL_MS = 5000;
export const IDLE_INTERVAL_MS = 30000;

const GEO_OPTIONS = { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 };

let acquiring = false;

function onGeoError(err) {
    // PERMISSION_DENIED is the only code that means "the rider said no". A
    // timeout or an unavailable fix with nothing to show yet is treated the same
    // way for the UI — without a position the zone picker is the only way forward.
    if (err?.code === 1 || !getLocationState().position) setPermissionDenied();
}

/**
 * Ask the browser for the rider's position once, right now. Called from the
 * Go Online click so the browser's own permission dialog appears at once rather
 * than after the shift-start requests finish. Safe to call repeatedly.
 */
export function acquireRiderLocationOnce() {
    if (acquiring) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setPermissionDenied();
        return;
    }
    acquiring = true;
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            acquiring = false;
            setGpsPosition(pos.coords.latitude, pos.coords.longitude);
        },
        (err) => {
            acquiring = false;
            onGeoError(err);
        },
        GEO_OPTIONS
    );
}

/**
 * Keep the rider's location current while they are online (Batch H2).
 *
 * Mounted once in RiderLayout. While `online` it holds a watchPosition, accepts
 * at most one fix per interval (5s on a delivery, 30s idle), and reports each
 * accepted position — plus a heartbeat when the rider is stationary — to the
 * server as `rider_location_update`. Going offline clears the watch and stops
 * the reports.
 */
export default function useRiderLocation({ online, onDelivery, socket }) {
    const loc = useSyncExternalStore(subscribeLocation, getLocationState);
    const intervalMs = onDelivery ? DELIVERY_INTERVAL_MS : IDLE_INTERVAL_MS;

    const intervalRef = useRef(intervalMs);
    const lastAcceptedAt = useRef(0);
    const lastSentAt = useRef(0);
    useEffect(() => { intervalRef.current = intervalMs; }, [intervalMs]);

    // The watch itself.
    useEffect(() => {
        if (!online) return undefined;
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            setPermissionDenied();
            return undefined;
        }

        acquireRiderLocationOnce();
        const watchId = navigator.geolocation.watchPosition(
            (pos) => {
                const now = Date.now();
                if (now - lastAcceptedAt.current < intervalRef.current) return;
                lastAcceptedAt.current = now;
                setGpsPosition(pos.coords.latitude, pos.coords.longitude);
            },
            onGeoError,
            GEO_OPTIONS
        );
        return () => navigator.geolocation.clearWatch(watchId);
    }, [online]);

    // A rider who denied location and already chose a zone (this session or an
    // earlier one) gets that zone's centre without having to pick it again.
    useEffect(() => {
        if (loc.permission === 'denied' && !loc.position && loc.zone) {
            setZonePosition(loc.zone, centreForZone(loc.zone));
        }
    }, [loc.permission, loc.position, loc.zone]);

    // Reporting: on every accepted position, and as a heartbeat so a rider who
    // is standing still (or on a desktop whose position never changes) does not
    // age out of the server's freshness window.
    useEffect(() => {
        if (!online || !socket) return undefined;

        const send = () => {
            const s = getLocationState();
            if (!s.position) return;
            lastSentAt.current = Date.now();
            socket.emit('rider_location_update', {
                lat: s.position[0],
                lng: s.position[1],
                timestamp: lastSentAt.current,
                source: s.source,
            });
            console.debug(`[rider-location] sent ${s.position[0].toFixed(5)},${s.position[1].toFixed(5)} (${s.source})`);
        };

        // Only a changed position is worth reporting — the store also changes for
        // a dismissed banner or a permission flip.
        let lastPosition = null;
        const unsubscribe = subscribeLocation(() => {
            const { position } = getLocationState();
            if (position && position !== lastPosition) {
                lastPosition = position;
                send();
            }
        });
        lastPosition = getLocationState().position;
        send();
        const timer = setInterval(() => {
            if (Date.now() - lastSentAt.current >= intervalMs * 0.8) send();
        }, intervalMs);

        return () => {
            unsubscribe();
            clearInterval(timer);
        };
    }, [online, socket, intervalMs]);

    return loc;
}

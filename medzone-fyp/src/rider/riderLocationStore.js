// Module-level store for the rider's location, shared by RiderLayout (which owns
// the tracking), RiderHome's map and the order pool's sorting. Same shape as
// riderStore.js, including the rule that every update assigns a NEW object —
// useSyncExternalStore detects change by reference.

const GRANTED_KEY = 'medzone_rider_geo_granted';
const ZONE_KEY = 'medzone_rider_zone';

const readStorage = (key) => {
    try { return localStorage.getItem(key); } catch { return null; }
};
const writeStorage = (key, value) => {
    try {
        if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    } catch {
        // Private mode or storage disabled — the store still works for this session.
    }
};

let state = {
    // [lat, lng] the map, the sorting and the server all use, or null before any fix.
    position: null,
    // 'gps' = the browser's real position; 'zone' = the centre of a zone the rider
    // picked after denying location; null = nothing yet.
    source: null,
    // 'unknown' until the browser answers; 'granted' | 'denied'. Seeded from
    // localStorage so a returning rider does not see the denied banner flash while
    // the first fix is still on its way.
    permission: readStorage(GRANTED_KEY) === '1' ? 'granted' : 'unknown',
    zone: readStorage(ZONE_KEY) || '',
    bannerDismissed: false,
};

const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export const getLocationState = () => state;

export const subscribeLocation = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export function setGpsPosition(lat, lng) {
    writeStorage(GRANTED_KEY, '1');
    state = { ...state, position: [lat, lng], source: 'gps', permission: 'granted', bannerDismissed: false };
    emit();
}

export function setPermissionDenied() {
    writeStorage(GRANTED_KEY, null);
    // A denial drops a stale GPS point: it no longer describes where the rider is
    // allowed to say they are, and the zone fallback takes over.
    state = {
        ...state,
        permission: 'denied',
        ...(state.source === 'gps' ? { position: null, source: null } : {}),
    };
    emit();
}

export function setZonePosition(zone, centre) {
    writeStorage(ZONE_KEY, zone);
    state = { ...state, zone, position: centre, source: 'zone' };
    emit();
}

export function dismissLocationBanner() {
    state = { ...state, bannerDismissed: true };
    emit();
}

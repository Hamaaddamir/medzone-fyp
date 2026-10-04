/**
 * Where each online rider says they are (Batch H2).
 *
 * In memory on purpose: positions arrive every 5-30s per rider and are only ever
 * asked about at broadcast time, so a database write per update would buy
 * nothing. A restart empties it, and riders repopulate it within one heartbeat.
 * The dispatch radius query (utils/dispatch.js) reads from here.
 */

// The client re-sends at least every 30s while online, so two minutes without an
// update means the app is closed or the rider lost signal — they must stop
// receiving offers rather than be matched against a stale point.
export const POSITION_MAX_AGE_MS = 2 * 60 * 1000;

// riderId -> { lat, lng, source, socketId, updatedAt }
const positions = new Map();

export function setRiderPosition(riderId, { lat, lng, source, socketId }) {
    positions.set(String(riderId), { lat, lng, source, socketId, updatedAt: Date.now() });
}

export function getRiderPosition(riderId) {
    return positions.get(String(riderId)) || null;
}

/** Ids of riders whose last update is recent enough to be matched against. */
export function freshRiderIds(now = Date.now()) {
    const ids = [];
    for (const [id, p] of positions) {
        if (now - p.updatedAt <= POSITION_MAX_AGE_MS) ids.push(id);
    }
    return ids;
}

/**
 * Forget a rider — only if the entry belongs to the socket that is closing, so a
 * rider with two tabs does not lose their position when one of them closes.
 */
export function clearRiderPosition(riderId, socketId) {
    const existing = positions.get(String(riderId));
    if (existing && (!socketId || existing.socketId === socketId)) {
        positions.delete(String(riderId));
    }
}

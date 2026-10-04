import Openrouteservice from 'openrouteservice-js';

/**
 * A road-following route between two points, with two fallbacks.
 *
 * OSRM's public demo server needs no API key and returns GeoJSON directly, so
 * it's the first call. If it's down or throttled, `backend/routes/delivery.js`
 * already proxies OpenRouteService with a provisioned `ORS_API_KEY` — reusing
 * that avoids running two divergent "get me a route" implementations, and ORS is
 * the more reliable of the two in practice. A straight line is the last resort,
 * so the map always has something to draw.
 *
 * Called once per order and cached (utils/routeStore.js) — ORS's own rate limit
 * is 30 requests per 15 minutes per IP, which ties out fast on a per-tick basis.
 */

const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving';
const FETCH_TIMEOUT_MS = 6000;

const withTimeout = async (promiseFactory) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        return await promiseFactory(controller.signal);
    } finally {
        clearTimeout(timer);
    }
};

async function fromOsrm(startLng, startLat, endLng, endLat) {
    const url = `${OSRM_URL}/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson`;
    const res = await withTimeout((signal) => fetch(url, { signal }));
    if (!res.ok) throw new Error(`OSRM responded ${res.status}`);
    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) throw new Error('OSRM returned no route');

    return {
        // GeoJSON is [lng, lat]; Leaflet and everything else here is [lat, lng].
        points: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
        distance: route.distance,
        duration: route.duration,
        source: 'osrm',
    };
}

// Decodes the Google-encoded polyline OpenRouteService returns. Duplicated from
// the frontend's ExploreMap.jsx decoder rather than shared, since this runs on
// the server and that one is bundled into the customer app.
function decodePolyline(encoded) {
    const coords = [];
    let index = 0;
    let lat = 0;
    let lng = 0;

    while (index < encoded.length) {
        let result = 0;
        let shift = 0;
        let byte;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lat += result & 1 ? ~(result >> 1) : result >> 1;

        result = 0;
        shift = 0;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lng += result & 1 ? ~(result >> 1) : result >> 1;

        coords.push([lat / 1e5, lng / 1e5]);
    }
    return coords;
}

async function fromOrs(startLng, startLat, endLng, endLat) {
    if (!process.env.ORS_API_KEY) throw new Error('ORS_API_KEY not configured');

    const directions = new Openrouteservice.Directions({
        api_key: process.env.ORS_API_KEY,
        timeout: FETCH_TIMEOUT_MS,
    });
    const response = await directions.calculate({
        coordinates: [[startLng, startLat], [endLng, endLat]],
        profile: 'driving-car',
        format: 'json',
    });
    const route = response.routes?.[0];
    if (!route) throw new Error('ORS returned no route');

    return {
        points: decodePolyline(route.geometry),
        distance: route.summary.distance,
        duration: route.summary.duration,
        source: 'ors',
    };
}

/** Average city riding speed, for the straight-line fallback's ETA. */
const FALLBACK_SPEED_MPS = 20 * 1000 / 3600; // 20 km/h

export function haversineMetres(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2
        + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function straightLine(startLng, startLat, endLng, endLat) {
    const distance = haversineMetres(startLat, startLng, endLat, endLng);
    return {
        points: [[startLat, startLng], [endLat, endLng]],
        distance,
        duration: distance / FALLBACK_SPEED_MPS,
        source: 'straight',
    };
}

/**
 * Fetch a road-following route, trying OSRM, then ORS, then a straight line.
 *
 * @returns {Promise<{points: [number,number][], distance: number, duration: number, source: string}>}
 *   `distance` in metres, `duration` in seconds, `source` names which tier answered.
 */
export async function fetchRoute(startLng, startLat, endLng, endLat) {
    try {
        return await fromOsrm(startLng, startLat, endLng, endLat);
    } catch (osrmError) {
        try {
            return await fromOrs(startLng, startLat, endLng, endLat);
        } catch (orsError) {
            console.error(`Route lookup failed (OSRM: ${osrmError.message}; ORS: ${orsError.message}) — falling back to a straight line`);
            return straightLine(startLng, startLat, endLng, endLat);
        }
    }
}

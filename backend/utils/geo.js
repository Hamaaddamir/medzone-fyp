import User from '../models/User.js';

/**
 * Where a delivery's two endpoints come from, layered from best to fallback.
 *
 * Nothing in the app carries reliable coordinates: 0 of 7 customers and only 4 of
 * 11 pharmacies have lat/lng, and `Order.deliveryAddress` is free text
 * ("133 main st, grw, grw, 555") that Nominatim usually cannot resolve. So every
 * point returned here carries a `source` — 'stored' | 'geocode' | 'zone' |
 * 'approx' — and callers must not treat a resolved point as necessarily precise.
 */

// Rider position is simulated for the FYP: one fixed point per zone rather than a
// random walk, so a jittering marker never looks like a bug. Moved here from
// rider/RiderHome.jsx because the admin fleet map and the route resolver both need
// it now too.
export const ZONE_CENTRES = {
    DHA: [31.4697, 74.4136],
    Gulberg: [31.5204, 74.3587],
    'Model Town': [31.4805, 74.3239],
    'Johar Town': [31.4697, 74.2728],
    'Bahria Town': [31.3660, 74.1830],
    Cantt: [31.5497, 74.3736],
    'Faisal Town': [31.4818, 74.3050],
    // Batch H2: the rider's zone-fallback list grew; mirrored in
    // medzone-fyp/src/utils/zoneCentres.js. Approximate area centres.
    'Wapda Town': [31.4340, 74.2670],
    'Garden Town': [31.5040, 74.3260],
    Township: [31.4430, 74.3000],
    'Iqbal Town': [31.5130, 74.2900],
};
export const DEFAULT_CENTRE = [31.5204, 74.3587]; // Lahore

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
// Nominatim's usage policy caps unauthenticated use at 1 request/second — a rider
// accepting several orders close together must not burst past that.
const MIN_GEOCODE_INTERVAL_MS = 1100;
let lastGeocodeAt = 0;
// Same address geocodes to the same point forever, so cache rather than re-ask —
// this is what keeps repeated calls from queueing behind the 1 req/s throttle.
//
// Bounded: every distinct free-text address was retained for the life of the
// process, so a caller feeding varied addresses grew this without limit. Map
// preserves insertion order, which makes the oldest entry the first key.
const GEOCODE_CACHE_MAX = 5000;
const geocodeCache = new Map();

const rememberGeocode = (query, value) => {
    if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
        const oldest = geocodeCache.keys().next().value;
        geocodeCache.delete(oldest);
    }
    geocodeCache.set(query, value);
};

/**
 * Resolve a free-text address to a point, or null if it can't be resolved.
 *
 * Mirrors the exact request shape already in routes/auth.js's profile-update
 * geocoder (URL, `+', Pakistan'` suffix, User-Agent) so this isn't a second,
 * divergent implementation of the same call.
 */
export async function geocode(address) {
    const query = String(address || '').trim();
    if (!query) return null;

    if (geocodeCache.has(query)) return geocodeCache.get(query);

    const wait = MIN_GEOCODE_INTERVAL_MS - (Date.now() - lastGeocodeAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastGeocodeAt = Date.now();

    try {
        const res = await fetch(
            `${NOMINATIM_URL}?format=json&q=${encodeURIComponent(query + ', Pakistan')}&limit=1`,
            { headers: { 'User-Agent': 'MedZone/1.0' } }
        );
        const data = await res.json();
        const point = data?.[0]
            ? { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) }
            : null;
        rememberGeocode(query, point);
        return point;
    } catch {
        rememberGeocode(query, null);
        return null;
    }
}

/**
 * A stable point near `origin`, distinct per order but reproducible for it.
 *
 * The last-resort tier when even geocoding fails: a customer point that is at
 * least in the right neighbourhood and never identical to the pharmacy's own
 * point (which a bare fallback to `origin` would otherwise render as a
 * zero-length route). Seeded from the order id so repeated calls for the same
 * order always agree — required for the route cache to be meaningful at all.
 */
function deterministicOffset(origin, seed) {
    // A tiny, fast string hash — cryptographic strength is not the point, only
    // that the same seed always produces the same offset.
    let hash = 0;
    const str = String(seed);
    for (let i = 0; i < str.length; i++) {
        hash = (hash * 31 + str.charCodeAt(i)) | 0;
    }
    const angle = (Math.abs(hash) % 360) * (Math.PI / 180);
    // ~1.5km — far enough to draw a visible route, close enough to stay a
    // plausible delivery radius from the pharmacy.
    const distanceDeg = 0.014;
    return {
        lat: origin[0] + Math.sin(angle) * distanceDeg,
        lng: origin[1] + Math.cos(angle) * distanceDeg,
    };
}

/**
 * The pharmacy's point: stored coords, then geocoding its address (persisted
 * back so the next order for this pharmacy skips the network call entirely —
 * the same persist-on-resolve pattern routes/auth.js already uses), then its
 * zone centroid, then the citywide default.
 */
async function resolvePharmacyPoint(pharmacist) {
    if (Number.isFinite(pharmacist?.latitude) && Number.isFinite(pharmacist?.longitude)) {
        return { point: [pharmacist.latitude, pharmacist.longitude], source: 'stored' };
    }

    if (pharmacist?.address) {
        const found = await geocode(pharmacist.address);
        if (found) {
            // Best-effort: a failed save here just means the next order re-geocodes.
            User.updateOne(
                { _id: pharmacist._id },
                { $set: { latitude: found.lat, longitude: found.lng } }
            ).catch(() => {});
            return { point: [found.lat, found.lng], source: 'geocode' };
        }
    }

    if (pharmacist?.zone && ZONE_CENTRES[pharmacist.zone]) {
        return { point: ZONE_CENTRES[pharmacist.zone], source: 'zone' };
    }

    return { point: DEFAULT_CENTRE, source: 'approx' };
}

/**
 * The customer's point: whatever the order already carries (the browser's own
 * position beats everything, once given), then geocoding the delivery address,
 * then a deterministic offset from the pharmacy.
 *
 * Does NOT write back to the order — callers that resolve this into a durable
 * `deliveryCoords` do so explicitly (routes/order.js), so a read-only "give me
 * the route" call can never race a customer's own POST of their real position.
 */
function resolveCustomerPoint(order, pharmacyPoint) {
    if (order?.deliveryCoords && Number.isFinite(order.deliveryCoords.lat) && Number.isFinite(order.deliveryCoords.lng)) {
        return {
            point: [order.deliveryCoords.lat, order.deliveryCoords.lng],
            source: order.deliveryCoords.source || 'stored',
        };
    }
    return null; // resolved async below when a stored point isn't already there
}

/**
 * Resolve both ends of one order's delivery route.
 *
 * @param {object} order        must have `pharmacistId` populated with at least
 *                               `latitude longitude address zone`, plus
 *                               `deliveryAddress` and optionally `deliveryCoords`
 * @returns {Promise<{from: [lat,lng], to: [lat,lng], fromSource: string, toSource: string}>}
 */
export async function resolveOrderEndpoints(order) {
    const pharmacist = order.pharmacistId?.latitude !== undefined
        ? order.pharmacistId
        : await User.findById(order.pharmacistId).select('latitude longitude address zone');

    const { point: from, source: fromSource } = await resolvePharmacyPoint(pharmacist);

    const stored = resolveCustomerPoint(order, from);
    if (stored) {
        return { from, to: stored.point, fromSource, toSource: stored.source };
    }

    const addressText = [order.deliveryAddress?.street, order.deliveryAddress?.city]
        .filter(Boolean)
        .join(', ');
    const geocoded = addressText ? await geocode(addressText) : null;
    if (geocoded) {
        return {
            from,
            to: [geocoded.lat, geocoded.lng],
            fromSource,
            toSource: 'geocode',
        };
    }

    const approx = deterministicOffset(from, order._id);
    return {
        from,
        to: [approx.lat, approx.lng],
        fromSource,
        toSource: 'approx',
    };
}

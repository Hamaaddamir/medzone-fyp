/**
 * In-memory store of each active delivery's route and the rider's last known
 * position along it.
 *
 * A route is derived data — recomputing it after a restart costs one network
 * call and produces the same answer — so it does not need a database table the
 * way the append-only ledgers do. Keeping it here also means the customer page,
 * the rider app and the admin fleet map are all reading the exact same numbers,
 * rather than three separate progress calculations quietly disagreeing.
 *
 * Bounded by eviction on delivery/return rather than a size cap: a store that
 * only ever grows is the actual memory leak, and every entry has a well-defined
 * end (closeOrderConversations already marks that same moment for chat).
 */

const routes = new Map();

/**
 * Store a freshly fetched route for an order, replacing any previous one.
 * `index` starts at 0 — the rider begins at the route's first point.
 */
export function setRoute(orderId, route) {
    routes.set(String(orderId), {
        points: route.points,
        distance: route.distance,
        duration: route.duration,
        source: route.source,
        index: 0,
        updatedAt: new Date(),
    });
}

export function getRoute(orderId) {
    return routes.get(String(orderId)) || null;
}

/**
 * Advance (or set) how far along its route a rider has travelled.
 *
 * Clamped to the route's own bounds so a stray index from a delayed tick can
 * never point past the end of the array.
 */
export function updatePosition(orderId, index) {
    const entry = routes.get(String(orderId));
    if (!entry) return null;
    entry.index = Math.max(0, Math.min(index, entry.points.length - 1));
    entry.updatedAt = new Date();
    return entry;
}

export function clearRoute(orderId) {
    routes.delete(String(orderId));
}

/**
 * Progress, remaining distance and ETA for an order's current position.
 *
 * All three numbers are derived from the SAME index into the SAME points array,
 * which is what keeps the customer's progress bar, the rider's own screen and
 * the admin map from ever showing three different percentages for one delivery.
 */
export function progressFor(orderId) {
    const entry = routes.get(String(orderId));
    if (!entry || entry.points.length < 2) return null;

    const progress = entry.index / (entry.points.length - 1);
    const metresRemaining = Math.max(0, Math.round(entry.distance * (1 - progress)));
    const etaSeconds = Math.max(0, Math.round(entry.duration * (1 - progress)));

    return {
        progress,
        metresRemaining,
        etaSeconds,
        position: entry.points[entry.index],
        totalPoints: entry.points.length,
        currentIndex: entry.index,
        source: entry.source,
        updatedAt: entry.updatedAt,
    };
}

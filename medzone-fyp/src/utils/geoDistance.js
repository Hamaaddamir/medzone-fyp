// Great-circle distance in kilometres. A port of the backend's haversineMetres
// (backend/utils/osrm.js), which dispatch uses for the 3 km / 5 km radius query,
// so a distance shown on a rider's card agrees with the one the server used to
// decide they were in range.
export function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2
        + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

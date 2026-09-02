import { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap, useMapEvents, Polyline } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Fix broken default marker icon in React
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Green cross icon for pharmacies
const pharmacyIcon = new L.Icon({
    iconUrl: 'https://cdn-icons-png.flaticon.com/512/4320/4320337.png',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32]
});

// The same pin, enlarged, for whichever pharmacy is currently selected.
const pharmacyIconActive = new L.Icon({
    iconUrl: 'https://cdn-icons-png.flaticon.com/512/4320/4320337.png',
    iconSize: [44, 44],
    iconAnchor: [22, 44],
    popupAnchor: [0, -44]
});

// Auto-center map when user location changes.
// Skipped while a radius is set: RadiusFit below computes a tighter view from
// the radius itself, and two components fighting over the viewport would make
// the map jump on load.
function MapCenter({ coords, zoom, enabled }) {
    const map = useMap();
    useEffect(() => {
        if (enabled && coords) map.setView(coords, zoom);
    }, [coords, zoom, enabled, map]);
    return null;
}

// Frame the map on the "nearby" circle rather than on a fixed zoom level, so the
// opening view is the area around the user whatever the size of the container —
// a full-width desktop map and a phone both land on the same real-world extent.
function RadiusFit({ center, radiusKm, nonce }) {
    const map = useMap();
    useEffect(() => {
        if (!center || !radiusKm) return;
        const bounds = L.latLng(center[0], center[1]).toBounds(radiusKm * 2000);
        map.fitBounds(bounds, { padding: [24, 24] });
    }, [center, radiusKm, nonce, map]);
    return null;
}

// With no fix on the viewer there is no "nearby" to frame, so fall back to
// framing every pin rather than sitting on a hardcoded default city. `points`
// must be memoised by the caller — this refits whenever its identity changes,
// which is also what re-frames the map on a search.
function PinsFit({ points }) {
    const map = useMap();
    useEffect(() => {
        if (!points || points.length === 0) return;
        map.fitBounds(points, { padding: [30, 30], maxZoom: 15 });
    }, [points, map]);
    return null;
}

// Pan to one pharmacy when it is picked from the list beside the map. Keyed on
// `nonce` so re-picking the same pharmacy still recentres.
function MapFocus({ target }) {
    const map = useMap();
    const coords = target?.coords;
    const zoom = target?.zoom;
    const nonce = target?.nonce;
    useEffect(() => {
        if (!coords) return;
        map.setView(coords, zoom ?? map.getZoom(), { animate: true });
    }, [coords, zoom, nonce, map]);
    return null;
}

// Clear selection when clicking the map background (not a marker)
function MapClickHandler({ onSelectPharmacy }) {
    useMapEvents({
        click: () => {
            if (onSelectPharmacy) onSelectPharmacy(null);
        },
    });
    return null;
}

// Fit map bounds to show the entire route
function RouteBounds({ coords }) {
    const map = useMap();
    useEffect(() => {
        if (coords && coords.length > 0) {
            map.fitBounds(coords, { padding: [40, 40] });
        }
    }, [coords, map]);
    return null;
}

/**
 * @param {Array}  props.pharmacies      pins to drop
 * @param {Array}  props.userLocation    [lat, lng] of the viewer, if known
 * @param {number} props.userZoom        zoom used when centring on the viewer
 * @param {number} props.radiusKm        draw + frame a "nearby" circle this big
 * @param {number} props.radiusNonce     bump to re-frame on the same radius
 * @param {boolean} props.radiusFit      false = draw the ring but leave the
 *                                       viewport alone (used when the page was
 *                                       opened focused on one pharmacy)
 * @param {Array}  props.fitPoints       [[lat,lng], …] to frame when there is no
 *                                       user location (must be memoised)
 * @param {object} props.focusTarget     { coords, zoom, nonce } — pan to one pin
 * @param {string} props.selectedId      pharmacy _id to render with the big pin
 * @param {string} props.height          CSS height of the map
 *
 * Every prop past `pharmacies`/`userLocation` is optional and defaults to the
 * component's previous behaviour, so the Pharmacy Detail and Rider Home maps are
 * unaffected.
 */
export default function PharmacyMap({
    pharmacies,
    userLocation,
    onSelectPharmacy,
    routeCoords,
    userZoom = 14,
    radiusKm = null,
    radiusNonce = 0,
    radiusFit = true,
    fitPoints = null,
    focusTarget = null,
    selectedId = null,
    height = '400px',
}) {
    // Default: Karachi center
    const defaultCenter = [24.8607, 67.0011];
    // A radius view supersedes the plain centre-on-user behaviour.
    const framingByRadius = !!(radiusKm && userLocation);

    return (
        <MapContainer
            center={userLocation || defaultCenter}
            zoom={userLocation ? userZoom : 12}
            style={{ height, width: '100%' }}
        >
            {/* Clear selection when clicking map background */}
            <MapClickHandler onSelectPharmacy={onSelectPharmacy} />
            <TileLayer
                attribution='&copy; OpenStreetMap contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            {/* Show user location if available */}
            {userLocation && (
                <>
                    <Marker position={userLocation}>
                        <Popup>You are here</Popup>
                    </Marker>
                    <MapCenter coords={userLocation} zoom={userZoom} enabled={!framingByRadius} />
                </>
            )}

            {/* The "nearby" ring, drawn and framed */}
            {framingByRadius && (
                <>
                    <Circle
                        center={userLocation}
                        radius={radiusKm * 1000}
                        pathOptions={{
                            color: '#10b981',
                            weight: 1.5,
                            dashArray: '6 6',
                            fillColor: '#10b981',
                            fillOpacity: 0.06,
                        }}
                    />
                    {radiusFit && (
                        <RadiusFit center={userLocation} radiusKm={radiusKm} nonce={radiusNonce} />
                    )}
                </>
            )}

            {!framingByRadius && fitPoints && fitPoints.length > 0 && <PinsFit points={fitPoints} />}

            {focusTarget && <MapFocus target={focusTarget} />}

            {/* Show route polyline if provided */}
            {routeCoords && routeCoords.length > 0 && (
                <>
                    <Polyline positions={routeCoords} color="#3b82f6" weight={4} />
                    <RouteBounds coords={routeCoords} />
                </>
            )}

            {/* Show pharmacy pins */}
            {pharmacies?.map((pharmacy) => (
                pharmacy?.latitude && pharmacy?.longitude ? (
                    <Marker
                        key={pharmacy._id}
                        position={[pharmacy.latitude, pharmacy.longitude]}
                        icon={String(selectedId) === String(pharmacy._id) ? pharmacyIconActive : pharmacyIcon}
                        eventHandlers={{
                            click: () => {
                                if (onSelectPharmacy) onSelectPharmacy(pharmacy);
                            },
                        }}
                    >
                        <Popup>
                            <strong>{pharmacy.pharmacyName || pharmacy.name}</strong><br />
                            {pharmacy.address}
                        </Popup>
                    </Marker>
                ) : null
            ))}
        </MapContainer>
    );
}

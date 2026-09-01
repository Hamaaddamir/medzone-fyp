import { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import './DeliveryRouteMap.css';

/**
 * One delivery's route, focused rather than a city overview.
 *
 * A NEW component rather than an extension of components/PharmacyMap.jsx: that
 * one has two bounds authorities fighting each other (`MapCenter`'s `setView`
 * and `RouteBounds`' `fitBounds` both fire when a location AND a route are
 * present), a hardcoded 400px height every consumer already has to override with
 * `!important`, and no `divIcon` support — this is the first divIcon in the app,
 * because a rider pin needs to glide, and a Leaflet `L.Icon` cannot be CSS
 * transitioned the way a `divIcon`'s plain DOM element can.
 *
 * @param {[number,number]} props.pharmacyPoint  [lat, lng]
 * @param {[number,number]} props.customerPoint  [lat, lng]
 * @param {[number,number][]} props.routePoints  the road-following polyline
 * @param {[number,number]} [props.riderPoint]   current rider position, if live
 * @param {string} [props.pharmacyLabel]
 * @param {string} [props.customerLabel]
 * @param {boolean} [props.approxNote]  show a small "approximate location" note
 */
export default function DeliveryRouteMap({
  pharmacyPoint,
  customerPoint,
  routePoints,
  riderPoint,
  pharmacyLabel = 'Pharmacy',
  customerLabel = 'Delivery address',
  approxNote = false,
}) {
  const bounds = routePoints?.length >= 2
    ? routePoints
    : [pharmacyPoint, customerPoint].filter(Boolean);

  return (
    <div className="drm-wrap">
      <MapContainer
        center={pharmacyPoint || customerPoint || [31.5204, 74.3587]}
        zoom={14}
        zoomControl={false}
        // OSM's tile usage policy requires attribution; hiding the built-in
        // control and rendering one small credit line below the map (decision 5
        // in the plan) keeps the map itself clean without dropping it.
        attributionControl={false}
        className="drm-map"
      >
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />

        <FitToBounds bounds={bounds} />

        {routePoints?.length >= 2 && (
          <Polyline
            positions={routePoints}
            pathOptions={{ color: '#10b981', weight: 4, dashArray: '8 8' }}
          />
        )}

        {pharmacyPoint && (
          <Marker position={pharmacyPoint} icon={pinIcon('🏪', '#10b981')}>
            <Popup>{pharmacyLabel}</Popup>
          </Marker>
        )}

        {customerPoint && (
          <Marker position={customerPoint} icon={pinIcon('🏠', '#2563eb')}>
            <Popup>{customerLabel}</Popup>
          </Marker>
        )}

        {riderPoint && <GlidingRiderMarker position={riderPoint} />}
      </MapContainer>

      <div className="drm-attribution">
        © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors
        {approxNote && <span className="drm-approx"> · location is approximate</span>}
      </div>
    </div>
  );
}

// Cached so every pin of the same kind shares one icon instance rather than
// building a new divIcon (and a new emoji span) on every render.
const iconCache = new Map();
function pinIcon(emoji, color) {
  const key = `${emoji}-${color}`;
  if (!iconCache.has(key)) {
    iconCache.set(key, L.divIcon({
      className: 'drm-pin',
      html: `<span class="drm-pin-dot" style="background:${color}">${emoji}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      popupAnchor: [0, -15],
    }));
  }
  return iconCache.get(key);
}

const riderIcon = L.divIcon({
  className: 'drm-pin drm-pin-rider',
  html: '<span class="drm-pin-dot drm-pin-rider-dot">🛵</span>',
  iconSize: [34, 34],
  iconAnchor: [17, 17],
});

/** fitBounds once, on mount and whenever the route/points actually change. */
function FitToBounds({ bounds }) {
  const map = useMap();
  useEffect(() => {
    if (!bounds || bounds.length === 0) return;
    if (bounds.length === 1) {
      map.setView(bounds[0], 15);
      return;
    }
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(bounds), map]);
  return null;
}

/**
 * The rider's marker, gliding to each new position rather than jumping.
 *
 * Leaflet markers are positioned via a transform Leaflet itself controls, so a
 * CSS transition on the DOM element does not animate a `setLatLng` — the marker
 * still jumps. Interpolating the lat/lng in JS over a fixed duration and calling
 * `setLatLng` every frame is the actual mechanism a smooth glide needs.
 *
 * The `<Marker>` below is given a FROZEN position — a ref captured once and never
 * updated — quite deliberately. react-leaflet's own Marker diffs `props.position`
 * by reference and calls `marker.setLatLng` itself the instant it changes
 * (@react-leaflet/core), which would jump the marker to the new point before this
 * component's own animation loop got a chance to run, and the glide would then
 * visibly animate backwards from the jumped position. Freezing the prop means
 * react-leaflet never touches the marker's position again after creation, and
 * every subsequent move happens exclusively through the imperative
 * `marker.setLatLng` calls below.
 */
function GlidingRiderMarker({ position }) {
  const map = useMap();
  const markerRef = useRef(null);
  const animRef = useRef(null);
  const fromRef = useRef(position);
  const frozenPositionRef = useRef(position);

  useEffect(() => {
    if (!markerRef.current) return undefined;

    const marker = markerRef.current;
    const from = fromRef.current;
    const to = position;
    const DURATION_MS = 2000;
    const start = performance.now();

    cancelAnimationFrame(animRef.current);

    const step = (now) => {
      const t = Math.min(1, (now - start) / DURATION_MS);
      const lat = from[0] + (to[0] - from[0]) * t;
      const lng = from[1] + (to[1] - from[1]) * t;
      marker.setLatLng([lat, lng]);
      if (t < 1) {
        animRef.current = requestAnimationFrame(step);
      } else {
        fromRef.current = to;
      }
    };
    animRef.current = requestAnimationFrame(step);

    return () => cancelAnimationFrame(animRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position[0], position[1]]);

  // Keep the rider in view without fighting the initial fitBounds: pan only if
  // they've drifted near the edge, rather than re-centring on every tick.
  useEffect(() => {
    if (!map) return;
    const bounds = map.getBounds().pad(-0.15);
    if (!bounds.contains(position)) {
      map.panTo(position, { animate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position[0], position[1]]);

  return (
    <Marker ref={markerRef} position={frozenPositionRef.current} icon={riderIcon} zIndexOffset={1000}>
      <Popup>Your rider</Popup>
    </Marker>
  );
}

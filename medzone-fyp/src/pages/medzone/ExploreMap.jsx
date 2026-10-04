import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import PharmacyMap from "../../components/PharmacyMap";
import pharmacyService from "../../services/pharmacy.service";
import api from "../../services/api";
import { showToast } from "../../utils/toastStore";

// Haversine distance in km
const haversineKm = (lat1, lon1, lat2, lon2) => {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// Decode Google-encoded polyline string to [[lat, lng], ...] array
const decodePolyline = (encoded) => {
  if (!encoded) return [];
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
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    coords.push([lat / 1e5, lng / 1e5]);
  }
  return coords;
};

// How far "nearby" reaches. The map opens framed on the first of these rather
// than on the whole city, which is what made the closest pharmacies hard to pick
// out; zooming out from there still reveals every pin.
const RADIUS_OPTIONS = [1, 3, 5, 10];
const DEFAULT_RADIUS_KM = 3;

// "Hamaad and sons" -> "HS". Same device as the pharmacy cards, so a pharmacy
// looks the same in the list here as it does on the browse page.
const initialsOf = (name) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

function ExploreMap() {
  const navigate = useNavigate();
  const [pharmacies, setPharmacies] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [userLocation, setUserLocation] = useState(null);
  const [selectedPharmacy, setSelectedPharmacy] = useState(null);
  const [routeCoords, setRouteCoords] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [directionsUserLoc, setDirectionsUserLoc] = useState(null);
  const [radiusKm, setRadiusKm] = useState(DEFAULT_RADIUS_KM);
  // Bumped to re-frame the map on the current radius even when the radius value
  // itself has not changed — that is what the Recentre button does.
  const [radiusNonce, setRadiusNonce] = useState(0);
  // { coords, zoom, nonce } — pans the map to a pharmacy picked from the list.
  const [focusTarget, setFocusTarget] = useState(null);

  // "Get directions" on a pharmacy card sends the viewer here with the pharmacy
  // in the query string, so the map opens already pinned on it. Captured into a
  // ref on first render: the effect below only ever runs on mount, and a ref
  // needs no dependency entry to stay lint-clean.
  const [searchParams] = useSearchParams();
  const initialFocusId = useRef(searchParams.get("pharmacy"));

  // Arriving focused on one pharmacy means the viewport is already where it
  // should be, so the radius ring is drawn but not framed — otherwise the
  // geolocation callback, which lands after the pharmacy fetch, would yank the
  // map back to the viewer's own area a beat after it settled on the pin.
  const [radiusFit, setRadiusFit] = useState(!initialFocusId.current);

  // Fetch pharmacies on mount
  useEffect(() => {
    const fetchPharmacies = async () => {
      try {
        setLoading(true);
        const response = await pharmacyService.getPharmacies();
        const data = response.data || [];
        setPharmacies(data);
        setFiltered(data);

        // Select and pan to the deep-linked pharmacy, if there is one.
        const focusId = initialFocusId.current;
        if (focusId) {
          const match = data.find((p) => String(p._id) === String(focusId));
          if (match) {
            setSelectedPharmacy(match);
            if (match.latitude && match.longitude) {
              setFocusTarget({
                coords: [match.latitude, match.longitude],
                zoom: 16,
                nonce: Date.now(),
              });
            }
          }
        }
      } catch (err) {
        console.error(err);
        setError(err.userMessage || "Failed to load pharmacies. Please try again.");
      } finally {
        setLoading(false);
      }
    };
    fetchPharmacies();

    // Get user location
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setUserLocation([pos.coords.latitude, pos.coords.longitude]),
        () => {}
      );
    }
  }, []);

  // Live search filter
  useEffect(() => {
    const q = search.toLowerCase();
    setFiltered(
      pharmacies.filter(
        (p) =>
          p.pharmacyName?.toLowerCase().includes(q) ||
          p.name?.toLowerCase().includes(q) ||
          p.licenseNumber?.toLowerCase().includes(q)
      )
    );
  }, [search, pharmacies]);

  // Distance from user to selected pharmacy
  const distanceKm = useMemo(() => {
    if (!selectedPharmacy || !userLocation) return null;
    if (!selectedPharmacy.latitude || !selectedPharmacy.longitude) return null;
    return haversineKm(
      userLocation[0],
      userLocation[1],
      selectedPharmacy.latitude,
      selectedPharmacy.longitude
    );
  }, [selectedPharmacy, userLocation]);

  // Every mappable pharmacy, tagged with its distance from the viewer and sorted
  // nearest-first. Without a fix on the viewer we cannot rank, so the list falls
  // back to alphabetical.
  const nearby = useMemo(() => {
    const withCoords = filtered.filter((p) => p.latitude && p.longitude);
    if (!userLocation) {
      return withCoords
        .map((p) => ({ ...p, distance: null }))
        .sort((a, b) => (a.pharmacyName || "").localeCompare(b.pharmacyName || ""));
    }
    return withCoords
      .map((p) => ({
        ...p,
        distance: haversineKm(userLocation[0], userLocation[1], p.latitude, p.longitude),
      }))
      .sort((a, b) => a.distance - b.distance);
  }, [filtered, userLocation]);

  // Frame on every visible pin when the viewer's own position is unknown.
  const pinPoints = useMemo(
    () => filtered.filter((p) => p.latitude && p.longitude).map((p) => [p.latitude, p.longitude]),
    [filtered]
  );

  const withinRadius = useMemo(
    () => nearby.filter((p) => p.distance != null && p.distance <= radiusKm),
    [nearby, radiusKm]
  );

  // Frame the map back on the viewer's own area.
  const recenter = () => {
    setSelectedPharmacy(null);
    setRouteCoords(null);
    setRouteInfo(null);
    setFocusTarget(null);
    setRadiusFit(true);
    setRadiusNonce((n) => n + 1);
  };

  // Picking a radius is an explicit "show me my area" — it re-enables framing
  // even when the page opened pinned on a deep-linked pharmacy.
  const chooseRadius = (km) => {
    setRadiusKm(km);
    setRadiusFit(true);
    setRadiusNonce((n) => n + 1);
  };

  // Clear route when closing or selecting a different pharmacy
  const handleSelectPharmacy = (pharmacy) => {
    setSelectedPharmacy(pharmacy);
    setRouteCoords(null);
    setRouteInfo(null);
    // Picking from the list should move the map to the pin, not just change the
    // panel. Clicking a marker already has the pin in view, but re-centring on it
    // is harmless and keeps both entry points behaving the same.
    if (pharmacy?.latitude && pharmacy?.longitude) {
      setFocusTarget({
        coords: [pharmacy.latitude, pharmacy.longitude],
        zoom: 16,
        nonce: Date.now(),
      });
    } else {
      setFocusTarget(null);
    }
  };

  // Get directions (calls backend, draws route on map, keeps alert fallback)
  const getDirections = (pharmacy) => {
    if (!pharmacy?.latitude || !pharmacy?.longitude) {
      showToast({ title: "This pharmacy has not set a valid address yet.", variant: "warning" });
      return;
    }

    const lat = parseFloat(pharmacy.latitude);
    const lon = parseFloat(pharmacy.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lon)) {
      showToast({ title: "Invalid pharmacy coordinates.", variant: "warning" });
      return;
    }

    if (!navigator.geolocation) {
      showToast({ title: "Geolocation is not supported by your browser.", variant: "warning" });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const userLat = position.coords.latitude;
        const userLon = position.coords.longitude;

        if (!userLat || !userLon) {
          showToast({ title: "Could not get your location. Please allow location access and try again.", variant: "warning" });
          return;
        }

        // Store user location for Google Maps button + route drawing
        setDirectionsUserLoc([userLat, userLon]);

        try {
          const res = await api.post("/delivery/route", {
            start: [userLon, userLat],
            end: [lon, lat],
          });
          const data = res.data;

          if (data.error) {
            showToast({ title: "Route error: " + data.error, variant: "warning" });
            return;
          }

          // Try to decode geometry and draw route on map
          try {
            const decoded = decodePolyline(data.geometry);
            if (decoded && decoded.length > 0) {
              setRouteCoords(decoded);
              setRouteInfo({
                distanceKm: (data.distanceMeters / 1000).toFixed(1),
                durationMinutes: data.durationMinutes,
              });
            } else {
              // Nothing to draw — still show toast
              showToast({
                title: `${pharmacy.pharmacyName}`,
                message: `Distance: ${(data.distanceMeters / 1000).toFixed(1)} km · ETA: ${data.durationMinutes} minutes`,
                variant: "success",
              });
            }
          } catch {
            // Decode failed — fallback to toast
            showToast({
              title: `${pharmacy.pharmacyName}`,
              message: `Distance: ${(data.distanceMeters / 1000).toFixed(1)} km · ETA: ${data.durationMinutes} minutes`,
              variant: "success",
            });
          }
        } catch (err) {
          showToast({ title: err.response?.data?.error || err.response?.data?.message || "Failed to get directions. Is backend running?", variant: "warning" });
        }
      },
      () => {
        showToast({ title: "Please allow location access to get directions.", variant: "warning" });
      }
    );
  };

  return (
    <div className="xm-page">
      {/* ─── TOP BAR ─── */}
      <header className="xm-topbar">
        <button className="xm-back" onClick={() => navigate(-1)} aria-label="Go back">
          <i className="bi bi-arrow-left"></i>
        </button>

        <div className="xm-title-wrap">
          <h1 className="xm-title">Explore Pharmacies</h1>
          <p className="xm-subtitle">
            {userLocation
              ? `${withinRadius.length} pharmac${withinRadius.length === 1 ? "y" : "ies"} within ${radiusKm} km of you`
              : "Turn on location to see the pharmacies closest to you"}
          </p>
        </div>

        <div className="xm-search">
          <i className="bi bi-search xm-search-icon"></i>
          <input
            type="text"
            name="explore-map-search"
            autoComplete="off"
            placeholder="Search pharmacy…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="xm-search-input"
          />
          {search && (
            <button className="xm-search-clear" onClick={() => setSearch("")} aria-label="Clear search">
              <i className="bi bi-x-lg"></i>
            </button>
          )}
        </div>
      </header>

      {/* ─── BODY ─── */}
      <div className="xm-body">
        {/* LEFT: MAP CARD */}
        <section className="xm-map-card">
          <div className="xm-map-head">
            <span className="xm-map-head-label">
              <i className="bi bi-broadcast"></i> Search radius
            </span>
            <div className="xm-radius-chips" role="group" aria-label="Search radius">
              {RADIUS_OPTIONS.map((km) => (
                <button
                  key={km}
                  type="button"
                  className={`xm-chip ${radiusKm === km ? "active" : ""}`}
                  onClick={() => chooseRadius(km)}
                >
                  {km} km
                </button>
              ))}
            </div>
            <button
              type="button"
              className="xm-recenter"
              onClick={recenter}
              disabled={!userLocation}
              title={userLocation ? "Recentre on your location" : "Location unavailable"}
            >
              <i className="bi bi-crosshair2"></i> Recentre
            </button>
          </div>

          <div className="xm-map-frame">
            {loading && (
              <div className="xm-map-state">
                <div className="xm-spinner"></div>
                Loading pharmacies…
              </div>
            )}

            {!loading && error && (
              <div className="xm-map-state xm-map-state-error">
                <i className="bi bi-exclamation-triangle-fill"></i>
                {error}
              </div>
            )}

            {!loading && !error && (
              <PharmacyMap
                pharmacies={filtered}
                userLocation={userLocation}
                onSelectPharmacy={handleSelectPharmacy}
                routeCoords={routeCoords}
                radiusKm={userLocation ? radiusKm : null}
                radiusNonce={radiusNonce}
                radiusFit={radiusFit}
                fitPoints={userLocation || initialFocusId.current ? null : pinPoints}
                focusTarget={focusTarget}
                selectedId={selectedPharmacy?._id}
                userZoom={15}
                height="100%"
              />
            )}
          </div>

          {!loading && !error && !userLocation && (
            <p className="xm-locate-note">
              <i className="bi bi-info-circle"></i>
              Location is off, so the map is showing every partner pharmacy. Allow
              location access to narrow it down to your area.
            </p>
          )}
        </section>

        {/* RIGHT: NEARBY LIST / SELECTED DETAIL */}
        <aside className="xm-panel">
          {selectedPharmacy ? (
            <div className="xm-detail">
              <div className="xm-detail-header">
                <span className="xm-detail-avatar">{initialsOf(selectedPharmacy.pharmacyName)}</span>
                <div className="xm-detail-heading">
                  <h2 className="xm-detail-name">{selectedPharmacy.pharmacyName}</h2>
                  {distanceKm != null && (
                    <span className="xm-detail-distance">
                      <i className="bi bi-geo-alt-fill"></i> {distanceKm.toFixed(1)} km away
                    </span>
                  )}
                </div>
                <button
                  className="xm-detail-close"
                  onClick={() => {
                    setSelectedPharmacy(null);
                    setRouteCoords(null);
                    setRouteInfo(null);
                  }}
                  aria-label="Close"
                >
                  <i className="bi bi-x-lg"></i>
                </button>
              </div>

              <div className="xm-detail-info">
                <div className="xm-info-row">
                  <i className="bi bi-geo-alt"></i>
                  <span>{selectedPharmacy.address || "Address not available"}</span>
                </div>
                <div className="xm-info-row">
                  <i className="bi bi-clock"></i>
                  <span>
                    {selectedPharmacy.openingTime || "9:00 AM"} – {selectedPharmacy.closingTime || "11:00 PM"}
                  </span>
                </div>
                <div className="xm-info-row">
                  <i className="bi bi-card-heading"></i>
                  <span>{selectedPharmacy.licenseNumber || "—"}</span>
                </div>
              </div>

              {routeInfo && (
                <div className="xm-route-info">
                  <i className="bi bi-truck"></i> {routeInfo.distanceKm} km · ~{routeInfo.durationMinutes} min drive
                </div>
              )}

              <div className="xm-detail-actions">
                <button
                  className="xm-btn xm-btn-primary"
                  onClick={() => navigate(`/medzone/pharmacies/${selectedPharmacy._id}`)}
                >
                  <i className="bi bi-capsule"></i> View Medicines
                </button>
                <button
                  className="xm-btn"
                  onClick={() => navigate(`/medzone/chats?pharmacyId=${selectedPharmacy._id}`)}
                >
                  <i className="bi bi-chat-dots-fill"></i> Chat with Pharmacist
                </button>
                <button className="xm-btn" onClick={() => getDirections(selectedPharmacy)}>
                  <i className="bi bi-signpost-2-fill"></i> Get Directions
                </button>
                {directionsUserLoc && (
                  <button
                    className="xm-btn xm-btn-ghost"
                    onClick={() =>
                      window.open(
                        `https://www.google.com/maps/dir/?api=1&origin=${directionsUserLoc[0]},${directionsUserLoc[1]}&destination=${selectedPharmacy.latitude},${selectedPharmacy.longitude}&travelmode=driving`,
                        '_blank'
                      )
                    }
                  >
                    <i className="bi bi-box-arrow-up-right"></i> Open in Google Maps
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="xm-list">
              <div className="xm-list-head">
                <h2>{userLocation ? "Nearest to you" : "All pharmacies"}</h2>
                <span className="xm-list-count">{nearby.length}</span>
              </div>

              {loading ? (
                <p className="xm-list-empty">Loading…</p>
              ) : nearby.length === 0 ? (
                <div className="xm-list-empty">
                  <i className="bi bi-shop"></i>
                  <p>
                    {search
                      ? `No pharmacy matches "${search}".`
                      : "No partner pharmacies have published a location yet."}
                  </p>
                </div>
              ) : (
                <ul className="xm-list-items">
                  {nearby.map((p) => (
                    <li key={p._id}>
                      <button
                        type="button"
                        className={`xm-list-item ${p.distance != null && p.distance <= radiusKm ? "in-range" : ""}`}
                        onClick={() => handleSelectPharmacy(p)}
                      >
                        <span className="xm-list-avatar">{initialsOf(p.pharmacyName)}</span>
                        <span className="xm-list-text">
                          <span className="xm-list-name">{p.pharmacyName}</span>
                          <span className="xm-list-address">{p.address || "Address not available"}</span>
                        </span>
                        {p.distance != null && (
                          <span className="xm-list-distance">{p.distance.toFixed(1)} km</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </aside>
      </div>
      {/* ─── EMBEDDED STYLES (kept in this file — no CSS file touched) ─── */}
      <style>{`
        .xm-page {
          display: flex;
          flex-direction: column;
          height: 100vh;
          width: 100%;
          background: #f4f8f6;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          overflow: hidden;
        }

        /* ── TOP BAR ── */
        .xm-topbar {
          display: flex;
          align-items: center;
          gap: 14px;
          padding: 14px 22px;
          background: #fff;
          border-bottom: 1px solid #e3ede9;
          flex-shrink: 0;
          z-index: 10;
        }

        .xm-back {
          background: #f1f5f9;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          width: 38px;
          height: 38px;
          font-size: 1rem;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #334155;
          transition: all 0.18s ease;
          flex-shrink: 0;
        }
        .xm-back:hover { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }

        .xm-title-wrap { min-width: 0; }

        .xm-title {
          font-size: 1.15rem;
          font-weight: 800;
          color: #064e3b;
          margin: 0;
          letter-spacing: -0.3px;
          white-space: nowrap;
        }

        .xm-subtitle {
          font-size: 0.78rem;
          color: #6b7280;
          margin: 2px 0 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .xm-search {
          flex: 1;
          max-width: 380px;
          margin-left: auto;
          position: relative;
          display: flex;
          align-items: center;
        }
        .xm-search-icon {
          position: absolute;
          left: 13px;
          font-size: 0.85rem;
          color: #9ca3af;
          pointer-events: none;
        }
        .xm-search-input {
          width: 100%;
          height: 40px;
          padding: 0 36px 0 36px;
          border: 1px solid #e3ede9;
          border-radius: 10px;
          background: #f8fafc;
          font-size: 0.87rem;
          font-family: inherit;
          color: #334155;
          outline: none;
          transition: all 0.18s ease;
          box-sizing: border-box;
        }
        .xm-search-input:focus {
          background: #fff;
          border-color: #10b981;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
        }
        .xm-search-clear {
          position: absolute;
          right: 10px;
          width: 22px;
          height: 22px;
          border: none;
          border-radius: 50%;
          background: #e5e7eb;
          color: #6b7280;
          font-size: 0.62rem;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .xm-search-clear:hover { background: #d1d5db; color: #111827; }

        /* ── BODY ── */
        .xm-body {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 360px;
          gap: 18px;
          padding: 18px 22px 22px;
          flex: 1;
          min-height: 0;
        }

        /* ── MAP CARD ──
           The map is a contained, rounded panel rather than a full-bleed canvas:
           at full-bleed the viewport covers a whole city and the pins nearest the
           viewer are lost among the rest. */
        .xm-map-card {
          background: #fff;
          border: 1px solid #dbeae4;
          border-radius: 16px;
          box-shadow: 0 1px 3px rgba(6, 78, 59, 0.06);
          display: flex;
          flex-direction: column;
          min-width: 0;
          min-height: 0;
          overflow: hidden;
        }

        .xm-map-head {
          display: flex;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          padding: 12px 16px;
          border-bottom: 1px solid #f1f5f9;
          background: #fcfefd;
          flex-shrink: 0;
        }

        .xm-map-head-label {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          font-size: 0.7rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: #94a3b8;
        }
        .xm-map-head-label i { color: #10b981; font-size: 0.8rem; }

        .xm-radius-chips { display: flex; gap: 6px; flex-wrap: wrap; }

        .xm-chip {
          border: 1px solid #e3ede9;
          background: #fff;
          color: #475569;
          border-radius: 999px;
          padding: 5px 13px;
          font-size: 0.76rem;
          font-weight: 700;
          font-family: inherit;
          cursor: pointer;
          transition: all 0.16s ease;
        }
        .xm-chip:hover { border-color: #a7f3d0; color: #047857; background: #f0fdf4; }
        .xm-chip.active {
          background: #10b981;
          border-color: #10b981;
          color: #fff;
          box-shadow: 0 2px 6px rgba(16, 185, 129, 0.28);
        }

        .xm-recenter {
          margin-left: auto;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          border: 1px solid #e3ede9;
          background: #fff;
          color: #334155;
          border-radius: 10px;
          padding: 7px 13px;
          font-size: 0.78rem;
          font-weight: 700;
          font-family: inherit;
          cursor: pointer;
          transition: all 0.16s ease;
          white-space: nowrap;
        }
        .xm-recenter:hover:not(:disabled) { border-color: #10b981; color: #047857; background: #f0fdf4; }
        .xm-recenter:disabled { opacity: 0.5; cursor: not-allowed; }

        .xm-map-frame {
          position: relative;
          flex: 1;
          min-height: 320px;
        }
        /* Absolute rather than height:100% — the frame's height comes from
           flex:1, and percentage heights against a flex-derived height are not
           reliable enough for Leaflet, which measures its container on mount. */
        .xm-map-frame .leaflet-container {
          position: absolute !important;
          inset: 0;
          height: 100% !important;
          width: 100% !important;
          border-radius: 0;
        }

        .xm-map-state {
          position: absolute;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          background: #f8fafc;
          color: #6b7280;
          font-size: 0.92rem;
          z-index: 500;
        }
        .xm-map-state-error { color: #b91c1c; background: #fef2f2; }
        .xm-map-state-error i { font-size: 1.6rem; }

        .xm-spinner {
          width: 26px;
          height: 26px;
          border: 3px solid #d1fae5;
          border-top-color: #059669;
          border-radius: 50%;
          animation: xm-spin 0.8s linear infinite;
        }
        @keyframes xm-spin { to { transform: rotate(360deg); } }

        .xm-locate-note {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          margin: 0;
          padding: 10px 16px;
          border-top: 1px solid #f1f5f9;
          background: #fffbeb;
          color: #92400e;
          font-size: 0.78rem;
          line-height: 1.5;
        }
        .xm-locate-note i { flex-shrink: 0; margin-top: 2px; }

        /* ── SIDE PANEL ── */
        .xm-panel {
          background: #fff;
          border: 1px solid #dbeae4;
          border-radius: 16px;
          box-shadow: 0 1px 3px rgba(6, 78, 59, 0.06);
          display: flex;
          flex-direction: column;
          min-height: 0;
          overflow: hidden;
        }

        /* ── Nearby list ── */
        .xm-list { display: flex; flex-direction: column; min-height: 0; }

        .xm-list-head {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 14px 16px;
          border-bottom: 1px solid #f1f5f9;
          background: #fcfefd;
          flex-shrink: 0;
        }
        .xm-list-head h2 {
          font-size: 0.92rem;
          font-weight: 800;
          color: #0f172a;
          margin: 0;
        }
        .xm-list-count {
          margin-left: auto;
          font-size: 0.72rem;
          font-weight: 700;
          color: #475569;
          background: #f1f5f9;
          border-radius: 999px;
          padding: 2px 9px;
        }

        .xm-list-items {
          list-style: none;
          margin: 0;
          padding: 6px;
          overflow-y: auto;
          min-height: 0;
        }

        .xm-list-item {
          display: flex;
          align-items: center;
          gap: 11px;
          width: 100%;
          text-align: left;
          background: transparent;
          border: 1px solid transparent;
          border-radius: 11px;
          padding: 10px;
          cursor: pointer;
          font-family: inherit;
          transition: all 0.16s ease;
        }
        .xm-list-item:hover {
          background: #f0fdf4;
          border-color: #a7f3d0;
        }

        .xm-list-avatar {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          background: #f1f5f9;
          color: #475569;
          font-size: 0.76rem;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        /* Inside the chosen radius: the pins the viewer actually came here for. */
        .xm-list-item.in-range .xm-list-avatar {
          background: linear-gradient(135deg, #047857, #10b981);
          color: #fff;
        }

        .xm-list-text { display: flex; flex-direction: column; min-width: 0; flex: 1; }

        .xm-list-name {
          font-size: 0.85rem;
          font-weight: 700;
          color: #0f172a;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .xm-list-address {
          font-size: 0.74rem;
          color: #94a3b8;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .xm-list-distance {
          font-size: 0.72rem;
          font-weight: 800;
          color: #047857;
          background: #ecfdf5;
          border-radius: 999px;
          padding: 3px 9px;
          white-space: nowrap;
          flex-shrink: 0;
        }

        .xm-list-empty {
          text-align: center;
          padding: 40px 20px;
          color: #94a3b8;
          font-size: 0.85rem;
        }
        .xm-list-empty i { font-size: 2rem; display: block; margin-bottom: 10px; opacity: 0.6; }
        .xm-list-empty p { margin: 0; }

        /* ── Selected pharmacy ── */
        .xm-detail {
          display: flex;
          flex-direction: column;
          min-height: 0;
          overflow-y: auto;
        }

        .xm-detail-header {
          display: flex;
          align-items: center;
          gap: 11px;
          padding: 14px 16px;
          border-bottom: 1px solid #f1f5f9;
          background: #fcfefd;
        }

        .xm-detail-avatar {
          width: 42px;
          height: 42px;
          border-radius: 50%;
          background: linear-gradient(135deg, #047857, #10b981);
          color: #fff;
          font-size: 0.85rem;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }

        .xm-detail-heading { min-width: 0; flex: 1; }

        .xm-detail-name {
          font-size: 0.98rem;
          font-weight: 800;
          color: #0f172a;
          margin: 0;
          line-height: 1.3;
          word-break: break-word;
        }

        .xm-detail-distance {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-size: 0.75rem;
          font-weight: 700;
          color: #047857;
          margin-top: 2px;
        }

        .xm-detail-close {
          width: 30px;
          height: 30px;
          border: none;
          border-radius: 8px;
          background: #f1f5f9;
          color: #64748b;
          font-size: 0.7rem;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .xm-detail-close:hover { background: #e5e7eb; color: #111827; }

        .xm-detail-info {
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding: 16px;
          border-bottom: 1px solid #f1f5f9;
        }

        .xm-info-row {
          display: flex;
          align-items: flex-start;
          gap: 9px;
          font-size: 0.82rem;
          color: #4b5563;
          line-height: 1.5;
          word-break: break-word;
        }
        .xm-info-row i { color: #10b981; flex-shrink: 0; margin-top: 2px; }

        .xm-route-info {
          display: flex;
          align-items: center;
          gap: 8px;
          margin: 14px 16px 0;
          padding: 10px 12px;
          background: #eff6ff;
          border: 1px solid #bfdbfe;
          border-radius: 10px;
          color: #1d4ed8;
          font-size: 0.8rem;
          font-weight: 700;
        }

        .xm-detail-actions {
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 16px;
        }

        .xm-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          width: 100%;
          min-height: 42px;
          padding: 0 14px;
          border-radius: 11px;
          border: 1px solid #e3ede9;
          background: #fff;
          color: #334155;
          font-size: 0.85rem;
          font-weight: 700;
          font-family: inherit;
          cursor: pointer;
          transition: all 0.16s ease;
        }
        .xm-btn:hover { border-color: #a7f3d0; background: #f0fdf4; color: #047857; }

        .xm-btn-primary {
          background: linear-gradient(135deg, #059669, #10b981);
          border-color: transparent;
          color: #fff;
          box-shadow: 0 3px 9px rgba(16, 185, 129, 0.26);
        }
        /* The background MUST be restated here. .xm-btn:hover paints a pale
           #f0fdf4, and a hover rule that only changes the text colour leaves the
           primary button as white-on-near-white — it reads as a blank box. */
        .xm-btn-primary:hover {
          background: linear-gradient(135deg, #047857, #059669);
          border-color: transparent;
          color: #fff;
          box-shadow: 0 5px 14px rgba(16, 185, 129, 0.34);
        }

        .xm-btn-ghost { background: #f8fafc; color: #64748b; }

        /* ── RESPONSIVE ── */
        @media (max-width: 1023px) {
          .xm-body {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: minmax(300px, 46vh) minmax(0, 1fr);
            overflow-y: auto;
            padding: 14px;
            gap: 14px;
          }
          .xm-panel { min-height: 260px; }
        }

        @media (max-width: 767px) {
          .xm-page { height: auto; min-height: 100vh; overflow: visible; }

          .xm-topbar {
            flex-wrap: wrap;
            padding: 12px 14px;
            gap: 10px;
          }
          .xm-search { max-width: none; flex-basis: 100%; margin-left: 0; }

          .xm-body {
            grid-template-rows: none;
            grid-template-columns: minmax(0, 1fr);
            overflow: visible;
          }

          .xm-map-card { min-height: 0; }
          .xm-map-frame { height: 44vh; min-height: 260px; flex: none; }

          .xm-map-head { gap: 8px; padding: 10px 12px; }
          .xm-recenter { margin-left: 0; }
          .xm-map-head-label { flex-basis: 100%; }

          .xm-list-items { max-height: none; overflow-y: visible; }
          .xm-detail { overflow-y: visible; }
        }
      `}</style>
    </div>
  );
}

export default ExploreMap;

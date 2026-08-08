import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import PharmacyMap from "../../components/PharmacyMap";
import pharmacyService from "../../services/pharmacy.service";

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

  // Fetch pharmacies on mount
  useEffect(() => {
    const fetchPharmacies = async () => {
      try {
        setLoading(true);
        const response = await pharmacyService.getPharmacies();
        const data = response.data || [];
        setPharmacies(data);
        setFiltered(data);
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

  // Clear route when closing or selecting a different pharmacy
  const handleSelectPharmacy = (pharmacy) => {
    setSelectedPharmacy(pharmacy);
    setRouteCoords(null);
    setRouteInfo(null);
  };

  // Get directions (calls backend, draws route on map, keeps alert fallback)
  const getDirections = (pharmacy) => {
    if (!pharmacy?.latitude || !pharmacy?.longitude) {
      alert("This pharmacy has not set a valid address yet.");
      return;
    }

    const lat = parseFloat(pharmacy.latitude);
    const lon = parseFloat(pharmacy.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lon)) {
      alert("Invalid pharmacy coordinates.");
      return;
    }

    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const userLat = position.coords.latitude;
        const userLon = position.coords.longitude;

        if (!userLat || !userLon) {
          alert("Could not get your location. Please allow location access and try again.");
          return;
        }

        // Store user location for Google Maps button + route drawing
        setDirectionsUserLoc([userLat, userLon]);

        try {
          const res = await fetch("http://localhost:5000/api/delivery/route", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              start: [userLon, userLat],
              end: [lon, lat],
            }),
          });

          const data = await res.json();

          if (data.error) {
            alert("Route error: " + data.error);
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
              // Nothing to draw — still show alert
              alert(
                `📍 ${pharmacy.pharmacyName}\n\n` +
                  `🚗 Distance: ${(data.distanceMeters / 1000).toFixed(1)} km\n` +
                  `⏱️ ETA: ${data.durationMinutes} minutes`
              );
            }
          } catch {
            // Decode failed — fallback to alert
            alert(
              `📍 ${pharmacy.pharmacyName}\n\n` +
                `🚗 Distance: ${(data.distanceMeters / 1000).toFixed(1)} km\n` +
                `⏱️ ETA: ${data.durationMinutes} minutes`
            );
          }
        } catch {
          alert("Failed to get directions. Is backend running?");
        }
      },
      () => {
        alert("Please allow location access to get directions.");
      }
    );
  };

  return (
    <div className="explore-map-page">
      {/* ─── TOP BAR ─── */}
      <div className="explore-map-topbar">
        <button
          className="explore-map-back"
          onClick={() => navigate(-1)}
          aria-label="Go back"
        >
          ←
        </button>
        <h1 className="explore-map-title">Explore Pharmacies</h1>
        <div className="explore-map-search">
          <span className="explore-map-search-icon">🔍</span>
          <input
            type="text"
            placeholder="Search pharmacy…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="explore-map-search-input"
          />
          {search && (
            <button
              className="explore-map-search-clear"
              onClick={() => setSearch("")}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* ─── BODY ─── */}
      <div className="explore-map-body">
        {/* LEFT: MAP (70%) */}
        <div className="explore-map-left">
          {loading && (
            <div className="explore-map-loading">
              <div className="explore-map-spinner"></div>Loading pharmacies…
            </div>
          )}

          {!loading && error && (
            <div className="explore-map-error">{error}</div>
          )}

          {!loading && !error && (
            <PharmacyMap
              pharmacies={filtered}
              userLocation={userLocation}
              onSelectPharmacy={handleSelectPharmacy}
              routeCoords={routeCoords}
            />
          )}
        </div>

        {/* RIGHT: DETAIL PANEL (30%) */}
        <div className="explore-map-right">
          {!selectedPharmacy ? (
            <div className="explore-map-placeholder">
              <div className="explore-map-placeholder-icon">🗺️</div>
              <p>Click a pharmacy on the map to see details</p>
            </div>
          ) : (
            <div className="explore-map-detail">
              <div className="explore-map-detail-header">
                <h2 className="explore-map-detail-name">
                  {selectedPharmacy.pharmacyName}
                </h2>
                <button
                  className="explore-map-detail-close"
                  onClick={() => {
                    setSelectedPharmacy(null);
                    setRouteCoords(null);
                    setRouteInfo(null);
                  }}
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>

              {distanceKm != null && (
                <div className="explore-map-detail-distance">
                  📍 {distanceKm.toFixed(1)} km away
                </div>
              )}

              <div className="explore-map-detail-info">
                <p>
                  <strong>Address:</strong>{" "}
                  {selectedPharmacy.address || "Not available"}
                </p>
                <p>
                  <strong>⏰ Opening Hours:</strong>{" "}
                  {selectedPharmacy.openingTime || "9:00 AM"} -{" "}
                  {selectedPharmacy.closingTime || "11:00 PM"}
                </p>
                <p>
                  <strong>License:</strong>{" "}
                  {selectedPharmacy.licenseNumber || "—"}
                </p>
              </div>

              <div className="explore-map-detail-actions">
                <button
                  className="explore-map-btn explore-map-btn-primary"
                  onClick={() =>
                    navigate(`/medzone/pharmacies/${selectedPharmacy._id}`)
                  }
                >
                  View Medicines
                </button>
                <button
                  className="explore-map-btn explore-map-btn-chat"
                  onClick={() =>
                    navigate(
                      `/medzone/chats?pharmacyId=${selectedPharmacy._id}`
                    )
                  }
                >
                  Chat with Pharmacist
                </button>
                <button
                  className="explore-map-btn explore-map-btn-directions"
                  onClick={() => getDirections(selectedPharmacy)}
                >
                  Get Directions
                </button>
                {directionsUserLoc && (
                  <button
                    className="explore-map-btn explore-map-btn-google"
                    onClick={() =>
                      window.open(
                        `https://www.google.com/maps/dir/?api=1&origin=${directionsUserLoc[0]},${directionsUserLoc[1]}&destination=${selectedPharmacy.latitude},${selectedPharmacy.longitude}&travelmode=driving`,
                        '_blank'
                      )
                    }
                  >
                    📍 Open in Google Maps
                  </button>
                )}
                {routeInfo && (
                  <div className="explore-map-route-info">
                    🚗 {routeInfo.distanceKm} km · ⏱️ ~{routeInfo.durationMinutes} min
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ─── EMBEDDED STYLES (kept in this file — no CSS file touched) ─── */}
      <style>{`
        .explore-map-page {
          display: flex;
          flex-direction: column;
          height: 100vh;
          width: 100%;
          background: #f9fafb;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }

        /* ── TOP BAR ── */
        .explore-map-topbar {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 12px 20px;
          background: #fff;
          border-bottom: 1px solid #e5e7eb;
          z-index: 10;
          flex-shrink: 0;
        }
        .explore-map-back {
          background: #f3f4f6;
          border: none;
          border-radius: 8px;
          width: 36px;
          height: 36px;
          font-size: 1.2rem;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #374151;
          transition: background 0.2s;
        }
        .explore-map-back:hover {
          background: #e5e7eb;
        }
        .explore-map-title {
          font-size: 1.2rem;
          font-weight: 700;
          color: #111827;
          margin: 0;
          white-space: nowrap;
        }
        .explore-map-search {
          flex: 1;
          max-width: 400px;
          margin-left: auto;
          position: relative;
          display: flex;
          align-items: center;
        }
        .explore-map-search-icon {
          position: absolute;
          left: 10px;
          font-size: 0.9rem;
          color: #9ca3af;
        }
        .explore-map-search-input {
          width: 100%;
          padding: 8px 32px 8px 32px;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          font-size: 0.9rem;
          outline: none;
          transition: border-color 0.2s;
        }
        .explore-map-search-input:focus {
          border-color: #10b981;
        }
        .explore-map-search-clear {
          position: absolute;
          right: 8px;
          background: none;
          border: none;
          cursor: pointer;
          color: #9ca3af;
          font-size: 0.9rem;
        }

        /* ── BODY ── */
        .explore-map-body {
          display: flex;
          flex: 1;
          overflow: hidden;
        }

        /* LEFT: MAP */
        .explore-map-left {
          flex: 0 0 70%;
          position: relative;
          min-height: 0;
        }
        .explore-map-left .leaflet-container {
          height: 100% !important;
          width: 100% !important;
          border-radius: 0 !important;
        }
        .explore-map-loading,
        .explore-map-error {
          position: absolute;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          background: #f9fafb;
          color: #6b7280;
          font-size: 1rem;
        }
        .explore-map-spinner {
          width: 32px;
          height: 32px;
          border: 3px solid #e5e7eb;
          border-top-color: #10b981;
          border-radius: 50%;
          animation: explore-map-spin 0.8s linear infinite;
          margin-bottom: 12px;
        }
        @keyframes explore-map-spin {
          to { transform: rotate(360deg); }
        }

        /* RIGHT: DETAIL PANEL */
        .explore-map-right {
          flex: 0 0 30%;
          background: #fff;
          border-left: 1px solid #e5e7eb;
          overflow-y: auto;
          min-height: 0;
        }
        .explore-map-placeholder {
          height: 100%;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          color: #9ca3af;
          text-align: center;
          padding: 20px;
        }
        .explore-map-placeholder-icon {
          font-size: 3rem;
          margin-bottom: 12px;
        }
        .explore-map-placeholder p {
          font-size: 0.95rem;
          margin: 0;
        }

        /* DETAIL PANEL */
        .explore-map-detail {
          padding: 20px;
        }
        .explore-map-detail-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 8px;
        }
        .explore-map-detail-name {
          font-size: 1.3rem;
          font-weight: 700;
          color: #111827;
          margin: 0;
          line-height: 1.3;
        }
        .explore-map-detail-close {
          background: #f3f4f6;
          border: none;
          border-radius: 6px;
          width: 28px;
          height: 28px;
          cursor: pointer;
          color: #6b7280;
          font-size: 0.9rem;
          flex-shrink: 0;
          transition: background 0.2s;
        }
        .explore-map-detail-close:hover {
          background: #e5e7eb;
        }
        .explore-map-detail-distance {
          display: inline-block;
          background: #ecfdf5;
          color: #059669;
          font-weight: 600;
          font-size: 0.85rem;
          padding: 4px 10px;
          border-radius: 999px;
          margin-bottom: 12px;
        }
        .explore-map-detail-info {
          margin-bottom: 16px;
        }
        .explore-map-detail-info p {
          margin: 0 0 8px;
          color: #374151;
          font-size: 0.9rem;
          line-height: 1.5;
        }
        .explore-map-detail-info strong {
          color: #111827;
        }

        /* ACTION BUTTONS */
        .explore-map-detail-actions {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .explore-map-btn {
          padding: 10px 16px;
          border: none;
          border-radius: 8px;
          font-size: 0.9rem;
          font-weight: 600;
          cursor: pointer;
          transition: opacity 0.2s, transform 0.2s;
          text-align: center;
        }
        .explore-map-btn:hover {
          opacity: 0.9;
          transform: translateY(-1px);
        }
        .explore-map-btn-primary {
          background: #10b981;
          color: #fff;
        }
        .explore-map-btn-chat {
          background: #6366f1;
          color: #fff;
        }
        .explore-map-btn-directions {
          background: #3b82f6;
          color: #fff;
        }
        .explore-map-btn-google {
          background: #fff;
          border: 2px solid #10b981;
          color: #059669;
        }
        .explore-map-route-info {
          margin-top: 4px;
          font-size: 0.85rem;
          color: #374151;
          background: #f3f4f6;
          padding: 8px 12px;
          border-radius: 8px;
          text-align: center;
        }

        /* ── MOBILE: bottom sheet ── */
        @media (max-width: 768px) {
          .explore-map-body {
            flex-direction: column;
          }
          .explore-map-left {
            flex: 1;
          }
          .explore-map-right {
            flex: 0 0 auto;
            border-left: none;
            border-top: 1px solid #e5e7eb;
            max-height: 45vh;
            overflow-y: auto;
          }
          .explore-map-topbar {
            flex-wrap: wrap;
          }
          .explore-map-search {
            flex-basis: 100%;
            max-width: none;
            margin-left: 0;
          }
        }
      `}</style>
    </div>
  );
}

export default ExploreMap;
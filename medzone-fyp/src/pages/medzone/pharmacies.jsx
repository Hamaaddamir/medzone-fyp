import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import pharmacyService from "../../services/pharmacy.service";
import PharmacyMap from "../../components/PharmacyMap";
import "./user-pharmacies.css";

// 👇 NEW: Free address-to-GPS converter
const geocodeAddress = async (address) => {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address + ', Pakistan')}&limit=1`,
      { headers: { 'User-Agent': 'MedZone/1.0' } }
    );
    const data = await res.json();
    if (data && data[0]) {
      return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
    }
    return null;
  } catch (e) {
    return null;
  }
};

function Pharmacies() {
  const [pharmacies, setPharmacies] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [mappedPharmacies, setMappedPharmacies] = useState([]); // 👈 NEW: pharmacies with GPS coords
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const navigate = useNavigate();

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
        setError("Failed to load pharmacies. Please try again.");
      } finally {
        setLoading(false);
      }
    };
    fetchPharmacies();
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

  // 👇 NEW: Look up GPS coordinates for every pharmacy address
  useEffect(() => {
    const enrichCoords = async () => {
      if (filtered.length === 0) return;

      const enriched = await Promise.all(
        filtered.map(async (p) => {
          // If backend already has coords, keep them
          if (p.latitude && p.longitude) return p;
          // If no address, skip
          if (!p.address) return p;

          const coords = await geocodeAddress(p.address);
          if (coords) {
            return { ...p, latitude: coords.lat, longitude: coords.lon };
          }
          return p;
        })
      );
      setMappedPharmacies(enriched);
    };

    enrichCoords();
  }, [filtered]);

  const handleChat = (e, pharmacyId) => {
    e.stopPropagation();
    navigate(`/medzone/chats?pharmacyId=${pharmacyId}`);
  };

  // 👇 ADDED: Get driving directions from user to pharmacy
  const getDirections = async (pharmacy) => {
    if (!pharmacy.latitude || !pharmacy.longitude) {
      alert("Pharmacy location not available yet. Try again in a few seconds.");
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

        try {
          const res = await fetch('http://localhost:5000/api/delivery/route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              start: [userLon, userLat],
              end: [pharmacy.longitude, pharmacy.latitude]
            })
          });

          const data = await res.json();

          if (data.error) {
            alert("Route error: " + data.error);
            return;
          }

          alert(
            `📍 ${pharmacy.pharmacyName}\n\n` +
            `🚗 Distance: ${(data.distanceMeters / 1000).toFixed(1)} km\n` +
            `⏱️ ETA: ${data.durationMinutes} minutes`
          );
        } catch (err) {
          alert("Failed to get directions. Is backend running?");
        }
      },
      () => {
        alert("Please allow location access to get directions.");
      }
    );
  };

  return (
    <div className="pharmacies-page">

      {/* ── Page Hero ── */}
      <div className="pharmacies-hero">
        <div className="pharmacies-hero-text">
          <div className="ph-hero-badge">🏥 Verified Pharmacies</div>
          <h1 className="pharmacies-page-title">Our Pharmacies</h1>
          <p className="pharmacies-subtitle">
            Browse licensed partner pharmacies, view their medicine catalogues, and chat directly with pharmacists.
          </p>
        </div>

        {/* Search */}
        <div className="pharmacies-search-wrap">
          <div className="ph-search-box">
            <span className="ph-search-icon">🔍</span>
            <input
              id="pharmacies-search"
              type="text"
              placeholder="Search by pharmacy name, owner or license…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ph-search-input"
            />
            {search && (
              <button className="ph-search-clear" onClick={() => setSearch("")}>✕</button>
            )}
          </div>
          {!loading && (
            <div className="ph-result-count">
              {filtered.length} {filtered.length === 1 ? "pharmacy" : "pharmacies"} found
            </div>
          )}
        </div>
      </div>

      {/* 👇 CHANGED: pass mappedPharmacies (with GPS) instead of filtered */}
      {!loading && !error && mappedPharmacies.length > 0 && (
        <div style={{ margin: "0 24px 24px", borderRadius: "12px", overflow: "hidden" }}>
          <PharmacyMap pharmacies={mappedPharmacies} />
        </div>
      )}

      {/* ── States ── */}
      {loading && (
        <div className="pharmacies-loading">
          <div className="ph-spinner"></div>Loading pharmacies…
        </div>
      )}

      {!loading && error && (
        <div className="ph-error-banner">{error}</div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <div className="pharmacies-empty">
          <div className="empty-icon">🏥</div>
          <h3>No pharmacies found</h3>
          <p>{search ? `No results for "${search}"` : "No pharmacies are registered yet."}</p>
          {search && (
            <button className="ph-clear-search-btn" onClick={() => setSearch("")}>
              Clear Search
            </button>
          )}
        </div>
      )}

      {/* ── Grid ── */}
      {!loading && !error && filtered.length > 0 && (
        <div className="pharmacies-grid">
          {filtered.map((pharmacy) => (
            <div
              className="pharmacy-card"
              key={pharmacy._id}
              id={`pharmacy-card-${pharmacy._id}`}
              onClick={() => navigate(`/medzone/pharmacies/${pharmacy._id}`)}
            >
              {/* Card Header Banner */}
              <div className="pharmacy-card-header">
                <div className="ph-card-pattern"></div>
                <span className="ph-card-header-icon">🏥</span>
              </div>

              <div className="pharmacy-card-body">
                {/* Avatar (floating out of header) */}
                <div className="pharmacy-avatar">🏥</div>

                <div className="pharmacy-card-name">{pharmacy.pharmacyName}</div>
                <div className="pharmacy-card-owner">👤 {pharmacy.name}</div>

                <div className="pharmacy-card-info">
                  <div className="pharmacy-info-item">
                    <span className="ph-info-dot"></span>
                    <span>License: <strong>{pharmacy.licenseNumber}</strong></span>
                  </div>
                  <div className="pharmacy-info-item">
                    <span className="ph-info-dot"></span>
                    <span>Member since <strong>{new Date(pharmacy.createdAt).getFullYear()}</strong></span>
                  </div>
                </div>

                <div className="ph-verified-badge">✅ Verified & Licensed</div>

                <div className="pharmacy-card-actions">
                  <button className="btn-view-pharmacy" id={`btn-view-${pharmacy._id}`}>
                    View Medicines →
                  </button>
                  <button
                    className="btn-chat-pharmacy"
                    id={`btn-chat-${pharmacy._id}`}
                    onClick={(e) => handleChat(e, pharmacy._id)}
                  >
                    💬
                  </button>
                  {/* 👇 ADDED: Directions button */}
                  <button
                    className="btn-directions"
                    onClick={(e) => {
                      e.stopPropagation();
                      getDirections(pharmacy);
                    }}
                    style={{
                      padding: '8px 12px',
                      background: '#3b82f6',
                      color: 'white',
                      border: 'none',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      fontSize: '0.85rem'
                    }}
                  >
                    🚗 Directions
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default Pharmacies;
import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../../services/api";
import PharmacyMap from "../../components/PharmacyMap";
import "./user-pharmacies.css";
import "./user-medicines.css";

const geocodeAddress = async (address) => {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address + ", Pakistan")}&limit=1`,
      { headers: { "User-Agent": "MedZone/1.0" } }
    );
    const data = await res.json();
    if (data && data[0]) {
      return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
    }
    return null;
  } catch {
    return null;
  }
};

function PharmacyDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [pharmacy, setPharmacy] = useState(null);
  const [mappedPharmacy, setMappedPharmacy] = useState(null);
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const getMediaUrl = (url) => {
    if (!url) return "";
    if (url.startsWith("http://") || url.startsWith("https://")) return url;
    return `http://localhost:5000${url}`;
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        setError("");

        // Fetch pharmacy list (to find this pharmacy) and its medicines in parallel
        const [pharmaciesRes, medsRes] = await Promise.all([
          api.get("/pharmacies"),
          api.get(`/pharmacies/${id}/medicines`),
        ]);

        const pharmacies = pharmaciesRes.data?.data || [];
        const found = pharmacies.find((p) => p._id === id);

        if (!found) {
          setError("Pharmacy not found.");
          return;
        }

        setPharmacy(found);
        setMedicines(medsRes.data?.data || []);

        let enriched = { ...found };
        if (!enriched.latitude && !enriched.longitude && enriched.address) {
          const coords = await geocodeAddress(enriched.address);
          if (coords) {
            enriched = { ...enriched, latitude: coords.lat, longitude: coords.lon };
          }
        }
        setMappedPharmacy(enriched);
      } catch {
        setError("Failed to load pharmacy data.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [id]);

  const getDirections = async () => {
    const target = mappedPharmacy || pharmacy;

    if (!target?.latitude || !target?.longitude) {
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
          const res = await fetch("http://localhost:5000/api/delivery/route", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              start: [userLon, userLat],
              end: [target.longitude, target.latitude],
            }),
          });

          const data = await res.json();

          if (data.error) {
            alert("Route error: " + data.error);
            return;
          }

          alert(
            `📍 ${target.pharmacyName}\n\n` +
              `🚗 Distance: ${(data.distanceMeters / 1000).toFixed(1)} km\n` +
              `⏱️ ETA: ${data.durationMinutes} minutes`
          );
        } catch {
          alert("Failed to get directions. Is backend running?");
        }
      },
      () => {
        alert("Please allow location access to get directions.");
      }
    );
  };

  if (loading) {
    return (
      <div className="pharmacy-detail-page">
        <div className="pharmacies-loading">Loading…</div>
      </div>
    );
  }

  if (error || !pharmacy) {
    return (
      <div className="pharmacy-detail-page">
        <button className="back-btn" onClick={() => navigate(-1)}>
          ← Back to Pharmacies
        </button>
        <div style={{ color: "#dc2626", marginTop: "16px" }}>{error || "Pharmacy not found."}</div>
      </div>
    );
  }

  const mapUserLocation =
    mappedPharmacy?.latitude && mappedPharmacy?.longitude
      ? [mappedPharmacy.latitude, mappedPharmacy.longitude]
      : null;

  return (
    <div className="pharmacy-detail-page">
      <div className="pharmacy-detail-header">
        <div className="pharmacy-detail-icon">🏥</div>
        <div className="pharmacy-detail-info">
          <h2>{pharmacy.pharmacyName}</h2>
          <p>
            <strong>Owner:</strong> {pharmacy.name || "—"}
          </p>
          <p>
            <strong>Address:</strong> {pharmacy.address || "Not available"}
          </p>
          <p>
            <strong>License:</strong> {pharmacy.licenseNumber || "—"}
          </p>
          <p>
            <strong>Phone:</strong> {pharmacy.phone || "Not available"}
          </p>
          <p>
            <strong>Hours:</strong> {pharmacy.openingTime || "9:00 AM"} – {pharmacy.closingTime || "11:00 PM"}
          </p>
        </div>
      </div>

      <div style={{ margin: "0 0 24px", borderRadius: "12px", overflow: "hidden" }}>
        <PharmacyMap
          pharmacies={mappedPharmacy ? [mappedPharmacy] : [pharmacy]}
          userLocation={mapUserLocation}
        />
      </div>

      <div className="pharmacy-detail-meds-title">Available Medicines</div>

      {medicines.length === 0 ? (
        <div className="empty-medicines">
          <div className="empty-icon">💊</div>
          <p>No medicines available from this pharmacy yet.</p>
        </div>
      ) : (
        <div className="user-medicines-grid">
          {medicines.map((med) => (
            <div className="user-medicine-card" key={med._id}>
              <div className="med-card-image">
                {med.image ? (
                  <img src={getMediaUrl(med.image)} alt={med.name} />
                ) : (
                  <span className="med-placeholder-icon">💊</span>
                )}
              </div>
              <div className="med-card-body">
                <div className="med-card-name">{med.name}</div>
                <div className="med-card-meta">
                  <span className="med-card-price">Rs. {med.price}</span>
                  <span className="med-card-stock">{med.stockQuantity} in stock</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="pharmacy-card-actions" style={{ marginTop: "24px", flexWrap: "wrap" }}>
        <button className="btn-view-pharmacy" onClick={() => navigate(-1)}>
          ← Back to Pharmacies
        </button>
        <button
          className="btn-chat-pharmacy"
          onClick={() => navigate(`/medzone/chats?pharmacyId=${pharmacy._id}`)}
          style={{
            padding: "8px 12px",
            background: "#10b981",
            color: "white",
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
            fontSize: "0.85rem",
            fontWeight: 600,
          }}
        >
          💬 Chat with Pharmacist
        </button>
        <button
          className="btn-directions"
          onClick={getDirections}
          style={{
            padding: "8px 12px",
            background: "#3b82f6",
            color: "white",
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
            fontSize: "0.85rem",
          }}
        >
          🚗 Get Directions
        </button>
      </div>
    </div>
  );
}

export default PharmacyDetail;

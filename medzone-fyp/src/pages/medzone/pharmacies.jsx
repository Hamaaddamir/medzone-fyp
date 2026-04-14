import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import pharmacyService from "../../services/pharmacy.service";
import "./user-pharmacies.css";

function Pharmacies() {
  const [pharmacies, setPharmacies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    const fetchPharmacies = async () => {
      try {
        setLoading(true);
        const response = await pharmacyService.getPharmacies();
        setPharmacies(response.data || []);
      } catch (err) {
        console.error(err);
        setError("Failed to load pharmacies. Please try again.");
      } finally {
        setLoading(false);
      }
    };
    fetchPharmacies();
  }, []);

  const handleChat = (e, pharmacyId) => {
    e.stopPropagation();
    navigate(`/medzone/chats?pharmacyId=${pharmacyId}`);
  };

  return (
    <div className="pharmacies-page">
      <h2 className="pharmacies-page-title">Our Pharmacies</h2>
      <p className="pharmacies-subtitle">
        Browse registered pharmacies and order medicines directly from them
      </p>

      {loading && <div className="pharmacies-loading">Loading pharmacies…</div>}

      {!loading && error && (
        <div style={{ color: "#dc2626", background: "#fee2e2", padding: "14px 20px", borderRadius: "12px", fontWeight: 500 }}>
          {error}
        </div>
      )}

      {!loading && !error && pharmacies.length === 0 && (
        <div className="pharmacies-empty">
          <div className="empty-icon">🏥</div>
          <p>No pharmacies are registered yet.</p>
        </div>
      )}

      {!loading && !error && pharmacies.length > 0 && (
        <div className="pharmacies-grid">
          {pharmacies.map((pharmacy) => (
            <div
              className="pharmacy-card"
              key={pharmacy._id}
              onClick={() => navigate(`/medzone/pharmacies/${pharmacy._id}`)}
            >
              <div className="pharmacy-card-header">🏥</div>
              <div className="pharmacy-card-body">
                <div className="pharmacy-avatar">🏥</div>
                <div className="pharmacy-card-name">
                  {pharmacy.pharmacyName}
                </div>
                <div className="pharmacy-card-owner">{pharmacy.name}</div>

                <div className="pharmacy-card-info">
                  <div className="pharmacy-info-item">
                    <span className="pharmacy-info-icon">🪪</span>
                    <span>License: {pharmacy.licenseNumber}</span>
                  </div>
                  <div className="pharmacy-info-item">
                    <span className="pharmacy-info-icon">📅</span>
                    <span>
                      Member since{" "}
                      {new Date(pharmacy.createdAt).getFullYear()}
                    </span>
                  </div>
                </div>

                <div className="pharmacy-card-actions">
                  <button className="btn-view-pharmacy">
                    View Medicines →
                  </button>
                  <button
                    className="btn-chat-pharmacy"
                    onClick={(e) => handleChat(e, pharmacy._id)}
                  >
                    💬 Chat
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
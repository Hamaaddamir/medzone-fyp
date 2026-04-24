import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import pharmacyService from "../../services/pharmacy.service";
import "./user-pharmacies.css";

function Pharmacies() {
  const [pharmacies, setPharmacies] = useState([]);
  const [filtered, setFiltered]   = useState([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState("");
  const [search, setSearch]       = useState("");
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

  const handleChat = (e, pharmacyId) => {
    e.stopPropagation();
    navigate(`/medzone/chats?pharmacyId=${pharmacyId}`);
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
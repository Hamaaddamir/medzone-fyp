import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import pharmacyService from "../../services/pharmacy.service";
import "./user-pharmacies.css";
import { showToast } from "../../utils/toastStore";

// "Hamaad and sons" -> "HS", "Gujranwala Medix" -> "GM", single word -> first
// two letters. Used for the card avatar so a pharmacy is recognisable at a
// glance without needing an uploaded logo.
const initialsOf = (name) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

function Pharmacies() {
  const [pharmacies, setPharmacies] = useState([]);
  const [filtered, setFiltered] = useState([]);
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
        setError(err.userMessage || "Failed to load pharmacies. Please try again.");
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

  // Directions open on the map rather than in a browser alert. The alert could
  // only ever state a distance and an ETA; the map opens pinned and zoomed on the
  // pharmacy, where the route can actually be drawn and handed off to Google Maps.
  const showOnMap = (e, pharmacy) => {
    e.stopPropagation();
    if (!pharmacy.latitude || !pharmacy.longitude) {
      showToast({ title: "This pharmacy has not set a location on the map yet.", variant: "warning" });
      return;
    }
    navigate(`/medzone/explore-map?pharmacy=${pharmacy._id}`);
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

        {/* Search + View on Map */}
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
          <div className="ph-hero-meta">
            {!loading && (
              <div className="ph-result-count">
                {filtered.length} {filtered.length === 1 ? "pharmacy" : "pharmacies"} found
              </div>
            )}
            <button
              className="ph-view-map-btn"
              onClick={() => navigate('/medzone/explore-map')}
            >
              🗺️ View on Map
            </button>
          </div>
        </div>
      </div>

      {/* ── States ── */}
      {loading && (
        <div className="ph-skeleton-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div className="skeleton-card ph-skeleton-card" key={i}>
              <div className="ph-skeleton-top">
                <div className="skeleton-avatar"></div>
                <div className="skeleton-text">
                  <div className="skeleton-line medium"></div>
                  <div className="skeleton-line short"></div>
                </div>
              </div>
              <div className="skeleton-line ph-skeleton-badge"></div>
              <div className="skeleton-line short ph-skeleton-rating"></div>
              <div className="skeleton-line long"></div>
              <div className="skeleton-line medium"></div>
              <div className="skeleton-line short"></div>
            </div>
          ))}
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
          {filtered.map((pharmacy) => {
            const rating = Number(pharmacy.averageRating) || 0;
            const rounded = Math.round(rating);
            return (
              <article
                className="pharmacy-card"
                key={pharmacy._id}
                id={`pharmacy-card-${pharmacy._id}`}
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/medzone/pharmacies/${pharmacy._id}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    navigate(`/medzone/pharmacies/${pharmacy._id}`);
                  }
                }}
              >
                {/* Identity: initials, name, owner, verification */}
                <div className="ph-card-top">
                  <span className="ph-card-avatar" aria-hidden="true">
                    {initialsOf(pharmacy.pharmacyName)}
                  </span>
                  <div className="ph-card-identity">
                    <h3 className="ph-card-name" title={pharmacy.pharmacyName}>
                      {pharmacy.pharmacyName}
                    </h3>
                    <p className="ph-card-owner">
                      <i className="bi bi-person"></i> {pharmacy.name}
                    </p>
                  </div>
                </div>

                <span className="ph-card-verified">
                  <i className="bi bi-patch-check-fill"></i> Verified
                </span>

                {/* Rating */}
                <div className="ph-card-rating">
                  <span className="stars" aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((num) => (
                      <span key={num} className={`star-icon ${num <= rounded ? "filled" : "empty"}`}>
                        ★
                      </span>
                    ))}
                  </span>
                  {pharmacy.reviewCount > 0 ? (
                    <span className="rating-text">
                      <strong>{rating.toFixed(1)}</strong>
                      <span className="rating-count">
                        {pharmacy.reviewCount} review{pharmacy.reviewCount === 1 ? "" : "s"}
                      </span>
                    </span>
                  ) : (
                    <span className="rating-text rating-text-empty">No reviews yet</span>
                  )}
                </div>

                {/* Details. The address is clamped to exactly two lines and the
                    block holds a fixed height, so a long address never makes one
                    card taller than the rest of the row. */}
                <div className="ph-card-details">
                  <div className="ph-detail ph-detail-address" title={pharmacy.address || "Address not available"}>
                    <i className="bi bi-geo-alt-fill"></i>
                    <span className="ph-detail-text">{pharmacy.address || "Address not available"}</span>
                  </div>
                  <div className="ph-detail">
                    <i className="bi bi-card-heading"></i>
                    <span className="ph-detail-text ph-detail-nowrap">{pharmacy.licenseNumber}</span>
                  </div>
                  <div className="ph-detail">
                    <i className="bi bi-telephone-fill"></i>
                    <span className="ph-detail-text ph-detail-nowrap">
                      {pharmacy.phone || "Not available"}
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="pharmacy-card-actions">
                  <button className="btn-view-pharmacy" id={`btn-view-${pharmacy._id}`}>
                    View Medicines <i className="bi bi-arrow-right"></i>
                  </button>
                  <button
                    className="btn-icon-action btn-chat-pharmacy"
                    id={`btn-chat-${pharmacy._id}`}
                    title="Chat with this pharmacy"
                    aria-label="Chat with this pharmacy"
                    onClick={(e) => handleChat(e, pharmacy._id)}
                  >
                    <i className="bi bi-chat-dots-fill"></i>
                  </button>
                  <button
                    className="btn-icon-action btn-directions"
                    title="Show on map & get directions"
                    aria-label="Show on map and get directions"
                    onClick={(e) => showOnMap(e, pharmacy)}
                  >
                    <i className="bi bi-signpost-2-fill"></i>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default Pharmacies;



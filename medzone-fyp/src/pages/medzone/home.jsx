import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../services/api";
import MedicineImage from "../../components/MedicineImage";
import { getMedicineImage } from "../../utils/getMedicineImage";
import medicineService from "../../services/medicine.service";
import pharmacyService from "../../services/pharmacy.service";
import heroImg from "../../assets/hero_illustration.png";
import { formatExpiry, expiryTone } from "../../utils/expiry";
import "./home.css";

function Home() {
  const navigate = useNavigate();
  const [medicines, setMedicines] = useState([]);
  const [pharmacies, setPharmacies] = useState([]);
  const [topPharmacies, setTopPharmacies] = useState([]);
  const [topLoading, setTopLoading] = useState(true);
  const [medsLoading, setMedsLoading] = useState(true);
  const [pharmsLoading, setPharmsLoading] = useState(true);

  // Resolve backend-relative image paths to full URLs

  useEffect(() => {
    // Fetch a preview of medicines
    const fetchMeds = async () => {
      try {
        const res = await medicineService.searchMedicines("");
        setMedicines((res.data || []).slice(0, 6));
      } catch (e) {
        console.error(e);
      } finally {
        setMedsLoading(false);
      }
    };

    // Fetch a preview of pharmacies
    const fetchPharms = async () => {
      try {
        const res = await pharmacyService.getPharmacies();
        const data = res.data || [];
        setPharmacies(data.slice(0, 4));
      } catch (e) {
        console.error(e);
      } finally {
        setPharmsLoading(false);
      }
    };

    // Fetch top rated pharmacies this month
    const fetchTopPharmacies = async () => {
      try {
        const res = await api.get("/reviews/top-pharmacies");
        const data = res.data?.data || [];
        setTopPharmacies(data.slice(0, 5));
      } catch (e) {
        console.error(e);
        setTopPharmacies([]);
      } finally {
        setTopLoading(false);
      }
    };

    fetchMeds();
    fetchPharms();
    fetchTopPharmacies();
  }, []);

  const rankMedals = ["🥇", "🥈", "🥉"];

  const handleChat = (pharmacyId) => {
    navigate(`/medzone/chats?pharmacyId=${pharmacyId}`);
  };

  const features = [
    {
      icon: "💊",
      title: "Wide Medicine Range",
      desc: "Access thousands of medicines from verified pharmacies across the country.",
    },
    {
      icon: "🤖",
      title: "AI Recommendations",
      desc: "Get smart symptom-based medicine suggestions powered by our AI engine.",
    },
    {
      icon: "🏥",
      title: "Trusted Pharmacies",
      desc: "All pharmacies are licensed, verified, and reviewed for your safety.",
    },
    {
      icon: "🚀",
      title: "Fast Delivery",
      desc: "Order medicines online and get them delivered right to your doorstep.",
    },
    {
      icon: "💬",
      title: "Direct Chat",
      desc: "Chat directly with pharmacists for advice on your prescriptions.",
    },
    {
      icon: "📦",
      title: "Order Tracking",
      desc: "Track every order in real-time from confirmation to delivery.",
    },
  ];

  const stats = [
    { label: "Medicines Listed", value: "500+", icon: "💊" },
    { label: "Partner Pharmacies", value: "50+", icon: "🏥" },
    { label: "Happy Customers", value: "2K+", icon: "😊" },
    { label: "Cities Covered", value: "20+", icon: "🗺️" },
  ];

  return (
    <div className="home-page">
      {/* ─── HERO ─── */}
      <section className="home-hero">
        <div className="hero-content">
          <div className="hero-badge">🌟 Pakistan's Trusted Online Pharmacy</div>
          <h1 className="hero-title">
            Your Health,<br />
            <span className="hero-accent">Delivered Fast.</span>
          </h1>
          <p className="hero-subtitle">
            Discover medicines, chat with pharmacists, and get doorstep delivery — all from one smart platform.
          </p>
          <div className="hero-actions">
            <button
              id="hero-browse-medicines"
              className="btn-hero-primary"
              onClick={() => navigate("/medzone/medicines")}
            >
              Browse Medicines
            </button>
            <button
              id="hero-find-pharmacy"
              className="btn-hero-secondary"
              onClick={() => navigate("/medzone/pharmacies")}
            >
              Find a Pharmacy →
            </button>
          </div>
          <div className="hero-trust">
            <span className="trust-dot"></span>
            <span>Licensed & verified pharmacies only</span>
          </div>
        </div>
        <div className="hero-image-wrap">
          <div className="hero-image-blob">
            <img src={heroImg} alt="MeDZone pharmacy platform" className="hero-img" />
          </div>
          <div className="hero-floating hero-floating-1">💊 Fast Delivery</div>
          <div className="hero-floating hero-floating-2">🤖 AI Assisted</div>
          <div className="hero-floating hero-floating-3">✅ Verified</div>
        </div>
      </section>

      {/* ─── TOP RATED PHARMACIES ─── */}
      <section className="home-section home-leaderboard-section">
        <div className="section-header">
          <div>
            <h2 className="section-title">🏆 Top Rated Pharmacies This Month</h2>
            <p className="section-sub">Trusted by our community based on real reviews</p>
          </div>
        </div>

        {topLoading && (
          <div className="skeleton-grid">
            {[1, 2, 3, 4, 5].map((i) => (
              <div className="skeleton-card" key={i}>
                <div className="skeleton-title"></div>
                <div className="skeleton-line short"></div>
                <div className="skeleton-line medium"></div>
              </div>
            ))}
          </div>
        )}

        {!topLoading && topPharmacies.length === 0 && (
          <div className="home-empty">
            <span>🏆</span>
            <p>Be the first to review pharmacies and help others!</p>
          </div>
        )}

        {!topLoading && topPharmacies.length > 0 && (
          <div className="home-leaderboard-cards">
            {topPharmacies.map((ph, idx) => (
              <div
                className="home-leaderboard-card"
                key={ph.pharmacyId || idx}
                onClick={() => navigate(`/medzone/pharmacies/${ph.pharmacyId}`)}
              >
                <div className="leaderboard-rank">
                  {rankMedals[idx] || idx + 1}
                </div>
                <div className="leaderboard-name">{ph.pharmacyName}</div>
                <div className="leaderboard-rating">
                  <span className="leaderboard-stars">⭐</span>
                  <span className="leaderboard-avg">{Number(ph.averageRating).toFixed(1)}</span>
                  <span className="leaderboard-count">({ph.reviewCount} review{ph.reviewCount === 1 ? "" : "s"})</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ─── STATS ─── */}
      <section className="home-stats">
        {stats.map((s, i) => (
          <div className="stat-card" key={i}>
            <div className="stat-icon">{s.icon}</div>
            <div className="stat-value">{s.value}</div>
            <div className="stat-label">{s.label}</div>
          </div>
        ))}
      </section>

      {/* ─── MEDICINES PREVIEW ─── */}
      <section className="home-section">
        <div className="section-header">
          <div>
            <h2 className="section-title">💊 Featured Medicines</h2>
            <p className="section-sub">Top medicines from our pharmacy partners</p>
          </div>
        </div>

        {medsLoading && (
          <div className="skeleton-grid">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div className="skeleton-card" key={i}>
                <div className="skeleton-image"></div>
                <div className="skeleton-title"></div>
                <div className="skeleton-line short"></div>
                <div className="skeleton-line medium"></div>
              </div>
            ))}
          </div>
        )}

        {!medsLoading && medicines.length === 0 && (
          <div className="home-empty">
            <span>💊</span>
            <p>No medicines available yet. Check back soon!</p>
          </div>
        )}

        {!medsLoading && medicines.length > 0 && (
          <div className="home-medicines-grid">
            {medicines.map((med) => (
              <div
                className="home-med-card"
                key={med._id}
                id={`home-med-card-${med._id}`}
              >
                <div className="home-med-img-wrap">
                  <MedicineImage
                    src={getMedicineImage(med)}
                    alt={med.name}
                    placeholderClassName="home-med-placeholder"
                  />
                  {med.prescriptionRequired && (
                    <span className="home-badge-rx">Rx</span>
                  )}
                </div>
                <div className="home-med-body">
                  <div className="home-med-category">{med.category}</div>
                  <div className="home-med-name">{med.name}</div>
                  <div className="home-med-pharmacy">
                    🏥 {med.pharmacistId?.pharmacyName || "Pharmacy"}
                  </div>
                  {expiryTone(med.expiryDate) && (
                    <div className={`med-card-expiry ${expiryTone(med.expiryDate)}`}>
                      {formatExpiry(med.expiryDate)}
                    </div>
                  )}
                  <div className="home-med-footer">
                    <span className="home-med-price">Rs. {med.price}</span>
                    <button
                      className="btn-med-order"
                      onClick={() => navigate("/medzone/medicines")}
                    >
                      Order
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="section-cta-row">
          <button
            className="btn-section-cta"
            onClick={() => navigate("/medzone/medicines")}
          >
            See All Medicines
          </button>
        </div>
      </section>

      {/* ─── PHARMACIES PREVIEW ─── */}
      <section className="home-section home-section-alt">
        <div className="section-header">
          <div>
            <h2 className="section-title">🏥 Our Pharmacies</h2>
            <p className="section-sub">Explore trusted partner pharmacies near you</p>
          </div>
          <button
            id="home-view-all-pharmacies"
            className="btn-view-all"
            onClick={() => navigate("/medzone/pharmacies")}
          >
            View All →
          </button>
        </div>

        {pharmsLoading && (
          <div className="skeleton-grid">
            {[1, 2, 3, 4].map((i) => (
              <div className="skeleton-card" key={i}>
                <div className="skeleton-title"></div>
                <div className="skeleton-line short"></div>
                <div className="skeleton-line medium"></div>
                <div className="skeleton-line long"></div>
              </div>
            ))}
          </div>
        )}

        {!pharmsLoading && pharmacies.length === 0 && (
          <div className="home-empty">
            <span>🏥</span>
            <p>No pharmacies registered yet.</p>
          </div>
        )}

        {!pharmsLoading && pharmacies.length > 0 && (
          <div className="home-pharmacies-grid">
            {pharmacies.map((ph) => (
              <div
                className="home-pharmacy-card"
                key={ph._id}
                id={`home-pharmacy-card-${ph._id}`}
                onClick={() => navigate(`/medzone/pharmacies/${ph._id}`)}
              >
                <div className="home-pharmacy-avatar">🏥</div>
                <div className="home-pharmacy-info">
                  <div className="home-pharmacy-name">{ph.pharmacyName}</div>
                  <div className="home-pharmacy-owner">{ph.name}</div>
                  <div className="home-pharmacy-meta">
                    <span>📅 Since {new Date(ph.createdAt).getFullYear()}</span>
                    <span>🪪 {ph.licenseNumber}</span>
                  </div>
                </div>
                <div className="home-pharmacy-actions">
                  <button className="btn-ph-view">View →</button>
                  <button
                    className="btn-ph-chat"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleChat(ph._id);
                    }}
                  >
                    💬
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="section-cta-row">
          <button
            className="btn-section-cta btn-section-cta-outline"
            onClick={() => navigate("/medzone/pharmacies")}
          >
            Explore All Pharmacies
          </button>
        </div>
      </section>

      {/* ─── FEATURES ─── */}
      <section className="home-section home-features-section">
        <div className="section-header center">
          <h2 className="section-title">Why Choose MeDZone?</h2>
          <p className="section-sub">Everything you need for a seamless pharmacy experience</p>
        </div>
        <div className="home-features-grid">
          {features.map((f, i) => (
            <div className="feature-card" key={i}>
              <div className="feature-icon">{f.icon}</div>
              <h3 className="feature-title">{f.title}</h3>
              <p className="feature-desc">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─── CTA BANNER ─── */}
      <section className="home-cta-banner">
        <div className="cta-banner-content">
          <h2>Ready to get started?</h2>
          <p>Join thousands of users who trust MeDZone for their health needs.</p>
          <div className="cta-banner-actions">
            <button
              id="home-cta-medicines"
              className="btn-cta-banner"
              onClick={() => navigate("/medzone/medicines")}
            >
              Browse Medicines
            </button>
          </div>
        </div>
      </section>

      {/* ─── FOOTER ─── */}
      <footer className="home-footer">
        <div className="footer-logo">MeDZone</div>
        <p>Your trusted online pharmacy platform.</p>
        <div className="footer-links">
          <button onClick={() => navigate("/medzone/about")}>About Us</button>
          <button onClick={() => navigate("/medzone/medicines")}>Medicines</button>
          <button onClick={() => navigate("/medzone/pharmacies")}>Pharmacies</button>
          <button onClick={() => navigate("/medzone/emergency")}>Emergency</button>
        </div>
        <p className="footer-copy">© {new Date().getFullYear()} MeDZone. All rights reserved.</p>
      </footer>

      {/* ─── FLOATING EXPLORE MAP BUTTON ─── */}
      <button
        className="explore-map-fab"
        onClick={() => navigate("/medzone/explore-map")}
        style={{
          position: "fixed",
          bottom: "20px",
          left: "20px",
          background: "#10b981",
          color: "#fff",
          border: "none",
          borderRadius: "999px",
          padding: "12px 20px",
          fontSize: "1rem",
          fontWeight: 600,
          cursor: "pointer",
          boxShadow: "0 4px 16px rgba(16,185,129,0.4)",
          zIndex: 1000,
          display: "flex",
          alignItems: "center",
          gap: "6px",
          transition: "transform 0.2s ease",
        }}
        onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.05)")}
        onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
      >
        🗺️ Explore Map
      </button>
    </div>
  );
}

export default Home;
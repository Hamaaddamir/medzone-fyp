import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import medicineService from "../../services/medicine.service";
import pharmacyService from "../../services/pharmacy.service";
import PharmacyMap from "../../components/PharmacyMap";
import heroImg from "../../assets/hero_illustration.png";
import Header from "../../components/medzone/header";
import UserNav from "../../components/medzone/UserNav";
import "./home.css";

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

function Home() {
  const navigate = useNavigate();
  const [medicines, setMedicines] = useState([]);
  const [pharmacies, setPharmacies] = useState([]);
  const [allPharmacies, setAllPharmacies] = useState([]);
  const [userLocation, setUserLocation] = useState(null);
  const [selectedPharmacy, setSelectedPharmacy] = useState(null);
  const [medsLoading, setMedsLoading] = useState(true);
  const [pharmsLoading, setPharmsLoading] = useState(true);

  // Resolve backend-relative image paths to full URLs
  const getMediaUrl = (url) => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `http://localhost:5000${url}`;
  };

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
        setAllPharmacies(data);
        setPharmacies(data.slice(0, 4));
      } catch (e) {
        console.error(e);
      } finally {
        setPharmsLoading(false);
      }
    };

    fetchMeds();
    fetchPharms();

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setUserLocation([pos.coords.latitude, pos.coords.longitude]),
        () => {}
      );
    }
  }, []);

  const nearestPharmacies = useMemo(() => {
    const withDistance = allPharmacies.map((pharmacy) => {
      if (
        userLocation &&
        pharmacy.latitude &&
        pharmacy.longitude
      ) {
        return {
          ...pharmacy,
          distance: haversineKm(
            userLocation[0],
            userLocation[1],
            pharmacy.latitude,
            pharmacy.longitude
          ),
        };
      }
      return { ...pharmacy, distance: null };
    });

    return withDistance
      .sort((a, b) => {
        if (a.distance == null && b.distance == null) return 0;
        if (a.distance == null) return 1;
        if (b.distance == null) return -1;
        return a.distance - b.distance;
      })
      .slice(0, 3);
  }, [allPharmacies, userLocation]);

  const getDirections = (pharmacy) => {
    if (!pharmacy?.latitude || !pharmacy?.longitude) {
      alert("This pharmacy has not set a valid address yet.");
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
              end: [pharmacy.longitude, pharmacy.latitude],
            }),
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
        } catch {
          alert("Failed to get directions. Is backend running?");
        }
      },
      () => {
        alert("Please allow location access to get directions.");
      }
    );
  };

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
      <Header />
      <UserNav />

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
            <span>Licensed &amp; verified pharmacies only</span>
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

      {/* ─── PHARMACIES MAP ─── */}
      <section className="home-section">
        <div className="section-header center">
          <h2 className="section-title">Pharmacies Near You</h2>
        </div>

        {!pharmsLoading && allPharmacies.length > 0 && (
          <div style={{ maxWidth: "1100px", margin: "0 auto", padding: "0 20px" }}>
            <div
              style={{
                height: "380px",
                borderRadius: "16px",
                overflow: "hidden",
                boxShadow: "0 4px 20px rgba(0,0,0,0.08)",
              }}
            >
              <PharmacyMap pharmacies={allPharmacies} userLocation={userLocation} />
            </div>

            {nearestPharmacies.length > 0 && (
              <div style={{ marginTop: "24px" }}>
                <h3 style={{ fontSize: "1.1rem", fontWeight: 600, marginBottom: "12px" }}>
                  Nearest Pharmacies
                </h3>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                    gap: "16px",
                  }}
                >
                  {nearestPharmacies.map((pharmacy) => (
                    <div
                      key={pharmacy._id}
                      onClick={() => setSelectedPharmacy(pharmacy)}
                      style={{
                        background: selectedPharmacy?._id === pharmacy._id ? "#ecfdf5" : "#fff",
                        border: selectedPharmacy?._id === pharmacy._id ? "2px solid #10b981" : "1px solid #e5e7eb",
                        borderRadius: "12px",
                        padding: "16px",
                        cursor: "pointer",
                        boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: "6px" }}>{pharmacy.pharmacyName}</div>
                      {pharmacy.distance != null && (
                        <div style={{ color: "#059669", fontWeight: 600, marginBottom: "6px" }}>
                          {pharmacy.distance.toFixed(1)} km away
                        </div>
                      )}
                      <div style={{ color: "#6b7280", fontSize: "0.85rem", marginBottom: "12px" }}>
                        {pharmacy.address
                          ? pharmacy.address.length > 60
                            ? `${pharmacy.address.slice(0, 60)}…`
                            : pharmacy.address
                          : "Address not available"}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/medzone/pharmacies/${pharmacy._id}`);
                        }}
                        style={{
                          padding: "6px 12px",
                          background: "#10b981",
                          color: "#fff",
                          border: "none",
                          borderRadius: "6px",
                          cursor: "pointer",
                          fontSize: "0.85rem",
                        }}
                      >
                        View Details
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div
              style={{
                marginTop: "24px",
                padding: "20px",
                background: "#f9fafb",
                borderRadius: "12px",
                border: "1px solid #e5e7eb",
              }}
            >
              {selectedPharmacy ? (
                <>
                  <h3 style={{ fontSize: "1.2rem", fontWeight: 700, marginBottom: "8px" }}>
                    {selectedPharmacy.pharmacyName}
                  </h3>
                  <p style={{ marginBottom: "6px", color: "#374151" }}>
                    <strong>Address:</strong> {selectedPharmacy.address || "Not available"}
                  </p>
                  <p style={{ marginBottom: "16px", color: "#374151" }}>
                    <strong>License:</strong> {selectedPharmacy.licenseNumber || "—"}
                  </p>
                  <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => navigate(`/medzone/pharmacies/${selectedPharmacy._id}`)}
                      style={{
                        padding: "8px 14px",
                        background: "#10b981",
                        color: "#fff",
                        border: "none",
                        borderRadius: "6px",
                        cursor: "pointer",
                      }}
                    >
                      View All Medicines
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChat(selectedPharmacy._id)}
                      style={{
                        padding: "8px 14px",
                        background: "#6366f1",
                        color: "#fff",
                        border: "none",
                        borderRadius: "6px",
                        cursor: "pointer",
                      }}
                    >
                      Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => getDirections(selectedPharmacy)}
                      style={{
                        padding: "8px 14px",
                        background: "#3b82f6",
                        color: "#fff",
                        border: "none",
                        borderRadius: "6px",
                        cursor: "pointer",
                      }}
                    >
                      Directions
                    </button>
                  </div>
                </>
              ) : (
                <p style={{ color: "#6b7280", margin: 0, textAlign: "center" }}>
                  Click a pharmacy on the map to see details.
                </p>
              )}
            </div>
          </div>
        )}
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
          <div className="home-loading">
            <div className="home-spinner"></div>Loading medicines…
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
                  {med.image ? (
                    <img src={getMediaUrl(med.image)} alt={med.name} />
                  ) : (
                    <span className="home-med-placeholder">💊</span>
                  )}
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
          <div className="home-loading">
            <div className="home-spinner"></div>Loading pharmacies…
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
        <p>Pakistan's trusted online pharmacy platform.</p>
        <div className="footer-links">
          <button onClick={() => navigate("/medzone/about")}>About Us</button>
          <button onClick={() => navigate("/medzone/medicines")}>Medicines</button>
          <button onClick={() => navigate("/medzone/pharmacies")}>Pharmacies</button>
          <button onClick={() => navigate("/medzone/emergency")}>Emergency</button>
        </div>
        <p className="footer-copy">© {new Date().getFullYear()} MeDZone. All rights reserved.</p>
      </footer>
    </div>
  );
}

export default Home;

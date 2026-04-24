import { useNavigate } from "react-router-dom";
import aboutImg from "../../assets/about_team.png";
import "./about.css";

function About() {
  const navigate = useNavigate();

  const team = [
    {
      name: "Hammad Amir",
      role: "Full-Stack Developer & Project Lead",
      emoji: "👨‍💻",
      bio: "Architected the end-to-end MeDZone platform with a focus on real-time communication and AI-assisted health features.",
    },
    {
      name: "Backend Team",
      role: "API & Database Engineering",
      emoji: "⚙️",
      bio: "Designed the robust Node.js/Express REST API with MongoDB, secure JWT auth, and Socket.io real-time services.",
    },
    {
      name: "Frontend Team",
      role: "UI/UX & React Development",
      emoji: "🎨",
      bio: "Built the responsive, mobile-first interface for users, pharmacists, and administrators using React and modern CSS.",
    },
  ];

  const timeline = [
    {
      year: "2024",
      event: "Project Inception",
      desc: "MeDZone was conceived as a Final Year Project to bridge the gap between patients and pharmacies.",
    },
    {
      year: "2025",
      event: "Core Platform Built",
      desc: "Launched core modules — user ordering, pharmacist management, admin dashboard, and AI recommendations.",
    },
    {
      year: "2026",
      event: "Real-time Features",
      desc: "Added Socket.io-powered chat, notification system, and live order tracking for a seamless experience.",
    },
  ];

  const values = [
    { icon: "🔒", title: "Safety First", desc: "Only licensed, verified pharmacies are allowed on the platform." },
    { icon: "🤖", title: "AI-Driven", desc: "Symptom-based AI recommendations help users find the right medicine." },
    { icon: "💊", title: "Accessibility", desc: "Making quality healthcare accessible to everyone, anywhere in Pakistan." },
    { icon: "⚡", title: "Speed", desc: "Fast, reliable delivery with real-time order tracking." },
    { icon: "💬", title: "Communication", desc: "Direct pharmacist-patient chat to ensure safe and informed ordering." },
    { icon: "🌱", title: "Growth", desc: "Continuously improving with user feedback and new technologies." },
  ];

  return (
    <div className="about-page">

      {/* ─── HERO ─── */}
      <section className="about-hero">
        <div className="about-hero-content">
          <div className="about-badge">🏥 Our Story</div>
          <h1 className="about-hero-title">
            Redefining Healthcare
            <span className="about-hero-accent"> in Pakistan.</span>
          </h1>
          <p className="about-hero-subtitle">
            MeDZone is an AI-powered online pharmacy platform connecting patients with
            verified pharmacies for a seamless, safe, and speedy medicine delivery experience.
          </p>
          <div className="about-hero-actions">
            <button
              id="about-browse-medicines"
              className="btn-about-primary"
              onClick={() => navigate("/medzone/medicines")}
            >
              Browse Medicines
            </button>
            <button
              id="about-view-pharmacies"
              className="btn-about-secondary"
              onClick={() => navigate("/medzone/pharmacies")}
            >
              Our Pharmacies →
            </button>
          </div>
        </div>
        <div className="about-hero-image">
          <div className="about-img-frame">
            <img src={aboutImg} alt="MeDZone team" />
          </div>
          <div className="about-hero-badge-1">🤖 AI Powered</div>
          <div className="about-hero-badge-2">✅ 50+ Pharmacies</div>
        </div>
      </section>

      {/* ─── MISSION ─── */}
      <section className="about-mission">
        <div className="mission-card">
          <div className="mission-icon">🎯</div>
          <h2>Our Mission</h2>
          <p>
            To empower every Pakistani citizen with affordable, accessible, and trustworthy
            healthcare — delivered through technology, verified pharmacies, and AI-driven insights.
          </p>
        </div>
        <div className="mission-card">
          <div className="mission-icon">👁️</div>
          <h2>Our Vision</h2>
          <p>
            A future where ordering the right medicine is as simple as a tap — where AI, pharmacists,
            and technology work together for better health outcomes across Pakistan.
          </p>
        </div>
      </section>

      {/* ─── VALUES ─── */}
      <section className="about-section">
        <div className="about-section-header center">
          <h2 className="about-section-title">What We Stand For</h2>
          <p className="about-section-sub">The principles that guide everything we build</p>
        </div>
        <div className="about-values-grid">
          {values.map((v, i) => (
            <div className="about-value-card" key={i}>
              <div className="value-icon">{v.icon}</div>
              <h3 className="value-title">{v.title}</h3>
              <p className="value-desc">{v.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─── HOW IT WORKS ─── */}
      <section className="about-section about-section-alt">
        <div className="about-section-header center">
          <h2 className="about-section-title">How MeDZone Works</h2>
          <p className="about-section-sub">Simple steps from search to delivery</p>
        </div>
        <div className="about-steps">
          <div className="about-step">
            <div className="step-number">1</div>
            <div className="step-content">
              <h3>Search or Get AI Suggestions</h3>
              <p>Use our search bar to find medicines, or describe your symptoms and get AI-powered recommendations instantly.</p>
            </div>
          </div>
          <div className="about-step-arrow">→</div>
          <div className="about-step">
            <div className="step-number">2</div>
            <div className="step-content">
              <h3>Browse Pharmacies</h3>
              <p>Explore verified partner pharmacies, view their catalogues, and chat directly with pharmacists if needed.</p>
            </div>
          </div>
          <div className="about-step-arrow">→</div>
          <div className="about-step">
            <div className="step-number">3</div>
            <div className="step-content">
              <h3>Place Your Order</h3>
              <p>Add medicines to your cart, choose COD or online payment, and place your order in seconds.</p>
            </div>
          </div>
          <div className="about-step-arrow">→</div>
          <div className="about-step">
            <div className="step-number">4</div>
            <div className="step-content">
              <h3>Track &amp; Receive</h3>
              <p>Track your order in real-time from the pharmacist's confirmation to your doorstep delivery.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ─── TECH STACK ─── */}
      <section className="about-tech-section">
        <div className="about-section-header center">
          <h2 className="about-section-title" style={{ color: "white" }}>Built With Modern Tech</h2>
          <p className="about-section-sub" style={{ color: "rgba(255,255,255,0.7)" }}>A cutting-edge stack for a seamless experience</p>
        </div>
        <div className="about-tech-grid">
          {[
            { name: "React.js", desc: "Frontend UI", icon: "⚛️" },
            { name: "Node.js", desc: "Backend API", icon: "🟢" },
            { name: "Express.js", desc: "REST Framework", icon: "🚂" },
            { name: "MongoDB", desc: "Database", icon: "🍃" },
            { name: "Socket.io", desc: "Real-time Chat", icon: "⚡" },
            { name: "JWT Auth", desc: "Security", icon: "🔑" },
          ].map((tech, i) => (
            <div className="tech-card" key={i}>
              <div className="tech-icon">{tech.icon}</div>
              <div className="tech-name">{tech.name}</div>
              <div className="tech-desc">{tech.desc}</div>
            </div>
          ))}
        </div>
      </section>

      {/* ─── CTA ─── */}
      <section className="about-cta">
        <h2>Ready to experience MeDZone?</h2>
        <p>Join thousands of users who trust us for their healthcare needs.</p>
        <div className="about-cta-buttons">
          <button
            id="about-cta-start"
            className="btn-about-cta-primary"
            onClick={() => navigate("/medzone/medicines")}
          >
            Get Started
          </button>
          <button
            id="about-cta-ai"
            className="btn-about-cta-outline"
            onClick={() => navigate("/medzone/recommendations")}
          >
            🤖 Try AI Recommendations
          </button>
        </div>
      </section>

      {/* ─── FOOTER ─── */}
      <footer className="about-footer">
        <div className="footer-logo-about">MeDZone</div>
        <p>Pakistan's trusted online pharmacy platform.</p>
        <div className="about-footer-links">
          <button onClick={() => navigate("/medzone")}>Home</button>
          <button onClick={() => navigate("/medzone/medicines")}>Medicines</button>
          <button onClick={() => navigate("/medzone/pharmacies")}>Pharmacies</button>
          <button onClick={() => navigate("/medzone/emergency")}>Emergency</button>
        </div>
        <p className="about-footer-copy">© {new Date().getFullYear()} MeDZone. All rights reserved.</p>
      </footer>
    </div>
  );
}

export default About;
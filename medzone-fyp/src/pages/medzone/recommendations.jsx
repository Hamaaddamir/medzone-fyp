import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "./recommendations.css";

/* 
  Static AI recommendation data based on common symptoms.
  In production this can be replaced by a real AI/backend call.
*/
const SYMPTOM_MAP = {
  headache: [
    { salt: "Paracetamol", brand: "Panadol / Calpol", dose: "500mg – 1000mg", freq: "Every 4–6 hrs", warning: "Do not exceed 4g/day.", icon: "💊" },
    { salt: "Ibuprofen", brand: "Brufen / Advil", dose: "200mg – 400mg", freq: "Every 6–8 hrs", warning: "Take with food. Avoid in ulcers.", icon: "💊" },
  ],
  fever: [
    { salt: "Paracetamol", brand: "Panadol / Calpol", dose: "500mg – 1000mg", freq: "Every 4–6 hrs", warning: "Do not exceed 4g/day.", icon: "🌡️" },
    { salt: "Aspirin", brand: "Disprin", dose: "300mg – 900mg", freq: "Every 4–6 hrs", warning: "Avoid under 16. Not for ulcers.", icon: "💊" },
  ],
  cough: [
    { salt: "Dextromethorphan", brand: "Benadryl / Robitussin", dose: "15–30mg", freq: "Every 6–8 hrs", warning: "Avoid with MAOIs.", icon: "🤧" },
    { salt: "Salbutamol", brand: "Ventolin", dose: "2–4mg", freq: "3 times a day", warning: "Prescription required for inhaler.", icon: "💨" },
  ],
  pain: [
    { salt: "Paracetamol", brand: "Panadol", dose: "500mg – 1000mg", freq: "Every 4–6 hrs", warning: "Max 4g/day.", icon: "💊" },
    { salt: "Diclofenac", brand: "Voltaren / Cataflam", dose: "50mg", freq: "2–3 times a day", warning: "Take with food. Kidney caution.", icon: "💊" },
    { salt: "Ibuprofen", brand: "Brufen", dose: "200–400mg", freq: "Every 6–8 hrs", warning: "Avoid on empty stomach.", icon: "💊" },
  ],
  allergy: [
    { salt: "Cetirizine", brand: "Zyrtec / Zyncet", dose: "10mg", freq: "Once daily", warning: "May cause drowsiness.", icon: "🤧" },
    { salt: "Loratadine", brand: "Claritine", dose: "10mg", freq: "Once daily", warning: "Non-drowsy. Avoid in liver issues.", icon: "🌿" },
  ],
  cold: [
    { salt: "Pseudoephedrine", brand: "Sinutab / Sudafed", dose: "60mg", freq: "Every 6 hrs", warning: "Avoid in hypertension.", icon: "🤧" },
    { salt: "Cetirizine", brand: "Zyrtec", dose: "10mg", freq: "Once daily", warning: "May cause drowsiness.", icon: "💊" },
  ],
  stomach: [
    { salt: "Pantoprazole", brand: "Protium / Pantoloc", dose: "40mg", freq: "Once daily before meal", warning: "Long-term use needs monitoring.", icon: "🏥" },
    { salt: "Metoclopramide", brand: "Maxolon / Perinorm", dose: "10mg", freq: "3 times a day", warning: "Avoid prolonged use.", icon: "💊" },
  ],
  diarrhea: [
    { salt: "Oral Rehydration Salts", brand: "ORS / Pedialyte", dose: "1 sachet in 1L water", freq: "After each loose stool", warning: "Key for hydration. See doctor if prolonged.", icon: "💧" },
    { salt: "Loperamide", brand: "Imodium", dose: "4mg initial, then 2mg", freq: "After each loose stool", warning: "Max 16mg/day. Not for children <2.", icon: "💊" },
  ],
  acidity: [
    { salt: "Omeprazole", brand: "Losec / Prilosec", dose: "20mg", freq: "Once daily before meal", warning: "Consult doctor if symptoms persist.", icon: "🏥" },
    { salt: "Antacid", brand: "Gaviscon / Mylanta", dose: "10–20ml", freq: "After meals & at bedtime", warning: "Avoid excess use.", icon: "💊" },
  ],
};

function getRecommendations(symptom) {
  if (!symptom) return null;
  const s = symptom.toLowerCase().trim();
  for (const [key, recs] of Object.entries(SYMPTOM_MAP)) {
    if (s.includes(key)) return { key, recs };
  }
  return { key: null, recs: [] };
}

function Recommendations() {
  const location  = useLocation();
  const navigate  = useNavigate();
  const initSymptom = location.state?.symptom || "";

  const [symptom, setSymptom] = useState(initSymptom);
  const [submitted, setSubmitted] = useState(!!initSymptom);
  const [input, setInput] = useState(initSymptom);

  const handleSearch = (e) => {
    e.preventDefault();
    if (!input.trim()) return;
    setSymptom(input.trim());
    setSubmitted(true);
  };

  const result = submitted ? getRecommendations(symptom) : null;

  const popularSymptoms = ["Headache", "Fever", "Cough", "Pain", "Allergy", "Cold", "Stomach", "Acidity", "Diarrhea"];

  return (
    <div className="rec-page">

      {/* ─── Hero ─── */}
      <div className="rec-hero">
        <div className="rec-hero-badge">🤖 AI Recommendations</div>
        <h1 className="rec-hero-title">Smart Symptom Checker</h1>
        <p className="rec-hero-sub">
          Describe your symptom and get AI-powered medicine suggestions. Always consult a doctor for serious conditions.
        </p>

        {/* Search Form */}
        <form className="rec-search-form" onSubmit={handleSearch} id="rec-symptom-form">
          <div className="rec-search-box">
            <span className="rec-search-icon">🔎</span>
            <input
              id="rec-symptom-input"
              type="text"
              placeholder="e.g. headache, fever, cough, stomach pain…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="rec-search-input"
              autoComplete="off"
            />
            {input && (
              <button type="button" className="rec-search-clear" onClick={() => { setInput(""); setSymptom(""); setSubmitted(false); }}>✕</button>
            )}
          </div>
          <button type="submit" id="rec-submit-btn" className="btn-rec-search">Get Recommendations</button>
        </form>

        {/* Quick Tags */}
        <div className="rec-quick-tags">
          <span className="rec-tags-label">Quick search:</span>
          {popularSymptoms.map((s) => (
            <button
              key={s}
              className="rec-tag"
              id={`rec-tag-${s.toLowerCase()}`}
              onClick={() => { setInput(s); setSymptom(s); setSubmitted(true); }}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* ─── Disclaimer ─── */}
      <div className="rec-disclaimer">
        ⚠️ <strong>Medical Disclaimer:</strong> These are general suggestions only. Always consult a qualified doctor or pharmacist before taking any medicine.
      </div>

      {/* ─── Results ─── */}
      {submitted && (
        <div className="rec-results-section">
          <div className="rec-results-header">
            <h2 className="rec-results-title">
              {result?.recs?.length > 0
                ? `Recommendations for "${symptom}"`
                : `No results for "${symptom}"`}
            </h2>
            {result?.recs?.length > 0 && (
              <span className="rec-count">{result.recs.length} suggestions</span>
            )}
          </div>

          {/* No results */}
          {result?.recs?.length === 0 && (
            <div className="rec-no-results">
              <div className="rec-no-icon">🤔</div>
              <h3>No specific recommendations found</h3>
              <p>Try searching for common symptoms like <em>headache, fever, cough, pain, allergy, cold, stomach, acidity</em>, or <em>diarrhea</em>.</p>
              <div className="rec-no-actions">
                <button className="btn-rec-consult" onClick={() => navigate("/medzone/pharmacies")}>
                  💬 Chat with a Pharmacist
                </button>
                <button className="btn-rec-browse" onClick={() => navigate("/medzone/medicines")}>
                  💊 Browse All Medicines
                </button>
              </div>
            </div>
          )}

          {/* Cards */}
          {result?.recs?.length > 0 && (
            <div className="rec-grid">
              {result.recs.map((rec, i) => (
                <div className="rec-card" key={i} id={`rec-card-${i}`}>
                  <div className="rec-card-icon">{rec.icon}</div>
                  <div className="rec-card-body">
                    <div className="rec-salt-name">{rec.salt}</div>
                    <div className="rec-brand">Brand: <strong>{rec.brand}</strong></div>
                    <div className="rec-info-row">
                      <span className="rec-info-pill rec-dose">💉 {rec.dose}</span>
                      <span className="rec-info-pill rec-freq">⏰ {rec.freq}</span>
                    </div>
                    <div className="rec-warning">
                      ⚠️ {rec.warning}
                    </div>
                    <button
                      className="btn-rec-find"
                      onClick={() => navigate("/medzone/medicines")}
                    >
                      Find in Medicines →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Bottom CTA */}
          {result?.recs?.length > 0 && (
            <div className="rec-bottom-cta">
              <p>Need more help? Chat directly with a verified pharmacist.</p>
              <button className="btn-rec-chat" onClick={() => navigate("/medzone/pharmacies")}>
                💬 Find a Pharmacist
              </button>
            </div>
          )}
        </div>
      )}

      {/* ─── How It Works ─── (shown before search) */}
      {!submitted && (
        <div className="rec-how-section">
          <h2 className="rec-how-title">How It Works</h2>
          <div className="rec-how-grid">
            <div className="rec-how-card">
              <div className="rec-how-num">1</div>
              <h3>Describe Symptom</h3>
              <p>Type your symptom in the search box above or tap a quick-search tag.</p>
            </div>
            <div className="rec-how-card">
              <div className="rec-how-num">2</div>
              <h3>Get AI Suggestions</h3>
              <p>Our AI instantly recommends relevant medicines with dosage guidance.</p>
            </div>
            <div className="rec-how-card">
              <div className="rec-how-num">3</div>
              <h3>Order or Chat</h3>
              <p>Order medicines directly or chat with a pharmacist for expert advice.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Recommendations;

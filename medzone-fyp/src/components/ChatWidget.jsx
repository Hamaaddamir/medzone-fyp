import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import './ChatWidget.css';

const AI_BACKEND_URL = (import.meta.env.VITE_AI_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

// One id per chat session, so the backend can follow a multi-step flow
// (salt -> brand -> pharmacy). It used to be 'session-' + Date.now() on EVERY
// message, which made each message a brand-new conversation. Kept in
// sessionStorage so a page change inside the app does not lose the thread;
// storage can be unavailable (private mode), in which case it lives for this
// mount only.
const SESSION_KEY = 'pharmabot_session_id';
const makeSessionId = () => {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
  } catch { /* storage unavailable */ }
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  try { sessionStorage.setItem(SESSION_KEY, id); } catch { /* ignore */ }
  return id;
};

// Button and card labels, in the language the customer is writing in. The
// intro lines themselves come from the backend.
const LABELS = {
  en: {
    order: 'Order',
    away: 'km away',
    noDistance: 'Distance unavailable',
    rx: 'Prescription required',
    notInStock: 'not in stock nearby',
    locationHint: 'Turn on location to see distances.',
  },
  ur: {
    order: 'Order karein',
    away: 'km door',
    noDistance: 'Faasla maloom nahi',
    rx: 'Nuskha zaroori hai',
    notInStock: 'qareeb dastiyab nahi',
    locationHint: 'Faasla dekhne ke liye location on karein.',
  },
};
const labelsFor = (lang) => LABELS[lang] || LABELS.en;

const ChatWidget = () => {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([
    { 
      role: 'assistant', 
      content: "Hi! I'm PharmaBot, your AI health assistant. Describe your symptoms for OTC advice, or upload a prescription image for analysis." 
    }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef(null);
  const lastMessageRef = useRef(null);
  const fileInputRef = useRef(null);
  const sessionIdRef = useRef(null);
  if (sessionIdRef.current === null) sessionIdRef.current = makeSessionId();
  // undefined = not asked yet, null = unavailable or declined, else {lat, lon}.
  // Asked once per session rather than on every message: each browser lookup
  // can take seconds, and a customer who said no should not be asked again.
  const coordsRef = useRef(undefined);

  // A reply that carries buttons or cards is scrolled to its START, not the
  // bottom: with a long brand list, jumping to the end landed the customer on
  // the out-of-stock brands with the question and the in-stock ones scrolled
  // out of sight above — and on the pharmacy cards it hid the cheapest one.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last && (last.options || last.pharmacies) && lastMessageRef.current) {
      lastMessageRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages]);

  const getCoords = () => {
    if (coordsRef.current !== undefined) return Promise.resolve(coordsRef.current);
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        coordsRef.current = null;
        return resolve(null);
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          coordsRef.current = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          resolve(coordsRef.current);
        },
        () => {
          coordsRef.current = null;
          resolve(null);
        },
        { timeout: 5000, maximumAge: 10 * 60 * 1000 }
      );
    });
  };

  // `text` is passed when a brand button is tapped: it is sent exactly as if
  // the customer had typed it, so the flow continues on the backend.
  const sendMessage = async (text) => {
    const userMessage = (typeof text === 'string' ? text : input).trim();
    if (!userMessage || loading) return;

    if (typeof text !== 'string') setInput('');
    setMessages(prev => [...prev, { role: 'user', content: userMessage }]);
    setLoading(true);

    // Every message goes to the backend, which decides whether it is an
    // emergency, a medicine to find, a question, or one for the AI. This used
    // to be decided here by keyword ("where", "buy", ...), which meant the same
    // request got a different answer depending on how it was worded.
    const coords = await getCoords();

    try {
      const response = await fetch(`${AI_BACKEND_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMessage,
          session_id: sessionIdRef.current,
          user_id: 'user-123',
          context: coords ? { coords } : null,
        })
      });

      if (!response.ok) throw new Error(`Server error: ${response.status}`);

      const data = await response.json();
      let bubbleClass = '';
      if (data.type === 'CRITICAL_REFERRAL') bubbleClass = 'critical';
      if (data.type === 'PRESCRIPTION_REQUIRED') bubbleClass = 'prescription';

      setMessages(prev => [...prev, {
        role: 'assistant',
        content: data.reply,
        type: data.type,
        bubbleClass: bubbleClass,
        language: data.language || 'en',
        options: Array.isArray(data.options) ? data.options : null,
        pharmacies: Array.isArray(data.pharmacies) ? data.pharmacies : null,
        hasLocation: data.hasLocation !== false,
      }]);

    } catch {
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: 'Sorry, I\'m having trouble connecting. Please check that the backend is running.',
        type: 'ERROR'
      }]);
    } finally {
      setLoading(false);
    }
  };

  // A brand tapped from a list: remember which one on that message, then send
  // it as the next message.
  const chooseBrand = (messageIndex, value) => {
    setMessages(prev => prev.map((m, i) => (i === messageIndex ? { ...m, chosen: value } : m)));
    sendMessage(value);
  };

  // The same place ordering happens everywhere else in the app: this
  // pharmacy's listing of this medicine, with its own Add to cart. The widget
  // closes so the page is not hidden behind it; the conversation is kept.
  const openPharmacy = (p) => {
    setIsOpen(false);
    navigate(p.medicineId ? `/medzone/medicines/${p.medicineId}` : `/medzone/pharmacies/${p.pharmacyId}`);
  };

  const handlePrescriptionUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    setMessages(prev => [...prev, { 
      role: 'user', 
      content: '📎 Prescription uploaded' 
    }]);
    setLoading(true);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await fetch(`${AI_BACKEND_URL}/api/prescription-scan`, {
        method: 'POST',
        body: formData,
      });

      const data = await response.json();
      let botMessage = '';

      if (data.type === 'ERROR') {
        botMessage = `❌ ${data.summary}`;
        if (data.warnings?.length) botMessage += '\n\n' + data.warnings.join('\n');
      } else {
        botMessage = '📋 Prescription Analysis\n\n';
        if (data.medicines?.length) {
          botMessage += 'Medicines Found:\n' + data.medicines.map(m => `• ${m}`).join('\n') + '\n\n';
        }
        botMessage += `Summary: ${data.summary}`;
        if (data.warnings?.length) {
          botMessage += '\n\nWarnings:\n' + data.warnings.map(w => `• ${w}`).join('\n');
        }
      }

      setMessages(prev => [...prev, { 
        role: 'assistant', 
        content: botMessage,
        type: data.type 
      }]);

    } catch {
      setMessages(prev => [...prev, { 
        role: 'assistant', 
        content: '❌ Failed to analyze prescription. Please try again.' 
      }]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="chat-widget-container">
      {!isOpen && (
        <button className="chat-toggle-btn" onClick={() => setIsOpen(true)}>
          <div className="toggle-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
          </div>
          <span>AI Assistant</span>
        </button>
      )}

      {isOpen && (
        <div className="chat-window">
          {/* Header */}
          <div className="chat-header">
            <div className="header-profile">
              <div className="profile-avatar">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                  <circle cx="12" cy="7" r="4"></circle>
                </svg>
              </div>
              <div className="profile-info">
                <h3>PharmaBot</h3>
                <p>
                  <span className="status-indicator"></span>
                  Online
                </p>
              </div>
            </div>
            <button className="header-close" onClick={() => setIsOpen(false)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>

          {/* Messages */}
          <div className="chat-body">
            {messages.map((msg, idx) => (
              <div
                key={idx}
                ref={idx === messages.length - 1 ? lastMessageRef : undefined}
                className={`chat-message ${msg.role}`}
              >
                {msg.role === 'assistant' && (
                  <div className="message-avatar assistant">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                      <circle cx="12" cy="7" r="4"></circle>
                    </svg>
                  </div>
                )}
                <div className={`message-content ${msg.bubbleClass || ''} ${msg.type || ''}`}>
                  {msg.content.split('\n').map((line, i) => (
                    <p key={i} className={msg.options || msg.pharmacies ? 'deals-heading' : undefined}>{line}</p>
                  ))}

                  {/* Brands: real buttons, not text. A tap sends the brand as
                      the next message, which moves the flow on. */}
                  {msg.options && msg.options.length > 0 && (
                    <div className="chat-options" role="group" aria-label="Choose a brand">
                      {msg.options.map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          className={`pharmacy-btn chat-option${o.available === false ? ' is-muted' : ''}${msg.chosen === o.value ? ' is-selected' : ''}`}
                          disabled={loading}
                          onClick={() => chooseBrand(idx, o.value)}
                          title={o.available === false ? labelsFor(msg.language).notInStock : undefined}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Pharmacies: one card each, the whole card is the action. */}
                  {msg.pharmacies && msg.pharmacies.length > 0 && (
                    <div className="chat-pharmacy-list">
                      {msg.pharmacies.map((p) => {
                        const t = labelsFor(msg.language);
                        return (
                          <button
                            key={`${p.pharmacyId}-${p.medicineId}`}
                            type="button"
                            className="pharmacy-card pharmacy-card-btn"
                            onClick={() => openPharmacy(p)}
                          >
                            <div className="pharmacy-card-name">
                              <strong>{p.pharmacyName}</strong>
                            </div>
                            <div className="pharmacy-card-price is-highlight">Rs {p.price}</div>
                            <div className="pharmacy-card-distance">
                              {p.distanceKm === null || p.distanceKm === undefined
                                ? t.noDistance
                                : `📍 ${p.distanceKm} ${t.away}`}
                            </div>
                            {p.prescriptionRequired && (
                              <div className="pharmacy-card-distance">💊 {t.rx}</div>
                            )}
                            <div className="pharmacy-card-actions">
                              <span className="pharmacy-btn">{t.order} →</span>
                            </div>
                          </button>
                        );
                      })}
                      {!msg.hasLocation && (
                        <p className="pharmacy-card-distance chat-location-hint">
                          {labelsFor(msg.language).locationHint}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="chat-message assistant">
                <div className="message-avatar assistant">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                    <circle cx="12" cy="7" r="4"></circle>
                  </svg>
                </div>
                <div className="typing-dots">
                  <span></span>
                  <span></span>
                  <span></span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="chat-footer">
            <input
              type="file"
              accept="image/*"
              ref={fileInputRef}
              onChange={handlePrescriptionUpload}
              style={{ display: 'none' }}
            />
            
            <div className="input-bar">
              <button 
                className="btn-attach"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading}
                title="Upload prescription"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                </svg>
              </button>

              <input
                type="text"
                className="input-field"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyPress={handleKeyPress}
                placeholder="Type your symptoms..."
                disabled={loading}
              />

              <button 
                className="btn-send"
                onClick={sendMessage}
                disabled={loading || !input.trim()}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13"></line>
                  <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ChatWidget;

import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import './ChatWidget.css';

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
  const fileInputRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = async () => {
    if (!input.trim()) return;

    const userMessage = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: userMessage }]);
    setLoading(true);

    // ── Detect medicine query ──────────────────────────────────────────
    const MEDICINE_KEYWORDS = ['where', 'get', 'buy', 'find', 'price', 'cost'];
    const isMedicineQuery = MEDICINE_KEYWORDS.some(k => userMessage.toLowerCase().includes(k));

    let context = null;

    if (isMedicineQuery) {
      // Extract medicine name: word after get/buy/find/price of, or fallback to full message
      const match = userMessage.match(/(?:get|buy|find|price of|cost of)\s+([a-zA-Z\s]+?)(?:\?|$)/i);
      let medicineName = match ? match[1].trim() : userMessage.replace(/[?.,!]/g, '').trim();

      // Strip common filler words from the extracted name
      const fillerWords = ['from', 'where', 'can', 'i', 'get', 'buy', 'find', 'price', 'cost', 'of', 'me', 'some', 'a', 'the'];
      medicineName = medicineName
        .split(/\s+/)
        .filter(word => !fillerWords.includes(word.toLowerCase()))
        .join(' ')
        .trim();

      // Ensure fallback always provides a valid string
      if (!medicineName) {
        medicineName = userMessage.replace(/[?.,!]/g, '').trim();
      }

      console.log('Medicine query extracted:', medicineName);

      // Get user GPS
      const getPosition = () => new Promise((resolve) => {
        if (!navigator.geolocation) return resolve(null);
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
          () => resolve(null)
        );
      });

      try {
        const coords = await getPosition();
        if (coords) {
          const res = await api.get('/medicines/best-deals', {
            params: { q: medicineName, lat: coords.lat, lon: coords.lon }
          });
          context = {
            type: 'medicine_deals',
            medicine: medicineName,
            rankedPharmacies: res.data.results || []
          };
        }
      } catch {
        // API error → fallback to normal chat
        context = null;
      }
    }
    // ── End medicine query detection ───────────────────────────────────

    // ── SPEED FIX: Format medicine deals locally — no AI backend call ──
    if (context && context.type === 'medicine_deals') {
      const { medicine, rankedPharmacies } = context;
      let botMessage;

      // A) Filter out bad data
      const validDeals = (rankedPharmacies || []).filter(p =>
        p.distanceKm <= 50 &&
        p.address && p.address !== 'undefined' &&
        p.price > 0
      );

      // B) Show only top 3
      const topDeals = validDeals.slice(0, 3);

      let deals = null;

      if (topDeals.length > 0) {
        const medals = ['🥇', '🥈', '🥉'];
        const count = topDeals.length;
        const heading = count === 1
          ? `💊 ${medicine} — Best Option:`
          : `💊 ${medicine} — Best Near You:`;

        const lines = [heading];
        topDeals.forEach((p, i) => {
          const tag = i === 0 ? ' ⭐' : '';
          lines.push(`${medals[i]} ${p.pharmacyName}${tag}`);
          lines.push(`Rs ${p.price} | ${p.distanceKm} km | ~${p.timeMinutes} min`);
          lines.push(`📍 ${p.address}`);
        });

        const footer = count === 1
          ? `💡 Click 'Chat' on the pharmacy card to talk to the pharmacist!`
          : `💡 Click 'Chat' on any pharmacy card to talk to the pharmacist!`;
        lines.push(footer);

        botMessage = lines.join('\n');
        deals = topDeals.map(d => ({
          pharmacyId: d.pharmacyId,
          pharmacyName: d.pharmacyName,
          price: d.price,
          distanceKm: d.distanceKm,
          timeMinutes: d.timeMinutes,
          address: d.address,
        }));
      } else {
        botMessage = `Sorry, no pharmacies with ${medicine} found nearby. Try the medicines page or ask a pharmacist to order it.`;
      }

      setMessages(prev => [...prev, {
        role: 'assistant',
        content: botMessage,
        type: 'MEDICINE_DEALS',
        deals
      }]);
      setLoading(false);
      return; // ← RETURN EARLY — skip AI backend entirely
    }
    // ── End speed fix ──────────────────────────────────────────────────

    try {
      const response = await fetch('http://127.0.0.1:8000/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMessage,
          session_id: 'session-' + Date.now(),
          user_id: 'user-123',
          context: context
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
        bubbleClass: bubbleClass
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
      const response = await fetch('http://127.0.0.1:8000/api/prescription-scan', {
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
              <div key={idx} className={`chat-message ${msg.role}`}>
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
                    <p key={i}>{line}</p>
                  ))}
                  {msg.deals && msg.deals.length > 0 && (
                    <>
                      {msg.deals.map((d) => (
                        <div key={d.pharmacyId} style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                          {d.pharmacyId && (
                            <>
                              <button
                                onClick={() => navigate(`/medzone/pharmacies/${d.pharmacyId}`)}
                                style={{ background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, padding: '4px 12px', fontSize: '0.8rem', cursor: 'pointer' }}
                              >
                                View Medicines
                              </button>
                              <button
                                onClick={() => navigate(`/medzone/chats?pharmacyId=${d.pharmacyId}`)}
                                style={{ background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, padding: '4px 12px', fontSize: '0.8rem', cursor: 'pointer' }}
                              >
                                Chat Now
                              </button>
                            </>
                          )}
                        </div>
                      ))}
                      <div style={{ marginTop: 8 }}>
                        <button
                          onClick={() => navigate('/medzone/explore-map')}
                          style={{ background: 'none', border: 'none', color: '#059669', fontSize: '0.8rem', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}
                        >
                          🗺️ View all pharmacies on map →
                        </button>
                      </div>
                    </>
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

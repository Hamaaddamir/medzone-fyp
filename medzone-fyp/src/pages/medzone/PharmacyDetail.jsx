import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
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

const StarRating = ({ value = 0, interactive = false, onSelect = () => {} }) => {
  return (
    <span className="review-stars" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((num) => (
        <span
          key={num}
          className={`star-icon ${num <= value ? "filled" : "empty"} ${interactive ? "interactive" : ""}`}
          onClick={interactive ? () => onSelect(num) : undefined}
          role={interactive ? "button" : undefined}
          aria-label={interactive ? `Rate ${num} star${num > 1 ? "s" : ""}` : undefined}
        >
          ★
        </span>
      ))}
    </span>
  );
};

function PharmacyDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [pharmacy, setPharmacy] = useState(null);
  const [mappedPharmacy, setMappedPharmacy] = useState(null);
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Review state
  const [reviews, setReviews] = useState([]);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);
  const [selectedRating, setSelectedRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitMsg, setSubmitMsg] = useState(null); // { type: 'success' | 'error', text }

  // Order state
  const [selectedMedicine, setSelectedMedicine] = useState(null);
  const [orderQuantity, setOrderQuantity] = useState(1);
  const [orderAddress, setOrderAddress] = useState("");
  const [orderContact, setOrderContact] = useState("");
  const [orderPaymentMethod, setOrderPaymentMethod] = useState("cod");
  const [placingOrder, setPlacingOrder] = useState(false);

  const getMediaUrl = (url) => {
    if (!url) return "";
    if (url.startsWith("http://") || url.startsWith("https://")) return url;
    return `http://localhost:5000${url}`;
  };

  const fetchReviews = async () => {
    try {
      setReviewsLoading(true);
      const res = await api.get(`/reviews/pharmacy/${id}`);
      const data = res.data?.data || [];
      setReviews(data);
      // If logged-in customer already reviewed this pharmacy, hide the form
      if (user?.role === "user" && data.some((r) => r.customerId?._id === user._id)) {
        setAlreadyReviewed(true);
      }
    } catch {
      setReviews([]);
    } finally {
      setReviewsLoading(false);
    }
  };

  const fetchData = async () => {
    try {
      setLoading(true);
      setError("");

      // Fetch pharmacy list (to find this pharmacy), its medicines and reviews in parallel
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

  useEffect(() => {
    fetchData();
    fetchReviews();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Reset review form when pharmacy changes
  useEffect(() => {
    setSelectedRating(0);
    setHoverRating(0);
    setComment("");
    setSubmitMsg(null);
    setAlreadyReviewed(false);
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

  const handleSubmitReview = async (e) => {
    e.preventDefault();

    if (!selectedRating) {
      setSubmitMsg({ type: "error", text: "Please select a star rating." });
      return;
    }
    if (!comment.trim()) {
      setSubmitMsg({ type: "error", text: "Please write a review comment." });
      return;
    }

    setSubmitting(true);
    setSubmitMsg(null);
    try {
      await api.post("/reviews", {
        pharmacyId: id,
        rating: selectedRating,
        comment: comment.trim(),
      });
      setSubmitMsg({ type: "success", text: "Review submitted!" });
      setSelectedRating(0);
      setComment("");
      setAlreadyReviewed(true);
      await fetchReviews();
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to submit review. Please try again.";
      if (msg === "You have already reviewed this pharmacy") {
        setAlreadyReviewed(true);
        setSubmitMsg({ type: "info", text: msg });
      } else {
        setSubmitMsg({ type: "error", text: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!selectedMedicine) return;

    const qty = Number(orderQuantity);
    if (!qty || qty < 1) {
      alert("Please enter a valid quantity (at least 1).");
      return;
    }
    if (!orderAddress.trim()) {
      alert("Please enter your delivery address.");
      return;
    }
    if (!orderContact.trim()) {
      alert("Please enter your contact number.");
      return;
    }

    const total = selectedMedicine.price * qty;

    if (orderPaymentMethod === "online" && total < 150) {
      alert("Minimum Rs 150 required for online payment");
      return;
    }

    const payload = {
      pharmacistId: pharmacy._id,
      medicines: [
        {
          medicineId: selectedMedicine._id,
          name: selectedMedicine.name,
          quantity: qty,
          price: selectedMedicine.price,
        },
      ],
      totalAmount: total,
      paymentMethod: orderPaymentMethod,
      deliveryAddress: orderAddress.trim(),
      contactNumber: orderContact.trim(),
    };

    setPlacingOrder(true);
    try {
      await api.post("/orders/user", payload);
      alert("Order placed!");
      setSelectedMedicine(null);
      navigate("/medzone/track-order");
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to place order. Please try again.";
      alert(msg);
    } finally {
      setPlacingOrder(false);
    }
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

  // Compute average rating from fetched reviews, fall back to pharmacy data
  const avgRating =
    reviews.length > 0
      ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10
      : pharmacy.averageRating || 0;
  const reviewCount = reviews.length > 0 ? reviews.length : pharmacy.reviewCount || 0;

  return (
    <div className="pharmacy-detail-page">
      <div className="pharmacy-detail-header">
        <div className="pharmacy-detail-icon">🏥</div>
        <div className="pharmacy-detail-info">
          <h2>{pharmacy.pharmacyName}</h2>
          <div className="pharmacy-detail-rating">
            <StarRating value={Math.round(avgRating)} />
            <span className="pharmacy-rating-text">
              {Number.isFinite(avgRating) && avgRating > 0 ? `${avgRating} (${reviewCount} review${reviewCount === 1 ? "" : "s"})` : "No reviews yet"}
            </span>
          </div>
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
              {user?.role === "user" && (
                <button
                  className="btn-add-to-order"
                  style={{ margin: "0 16px 16px" }}
                  onClick={() => {
                    setOrderQuantity(1);
                    setOrderAddress("");
                    setOrderContact("");
                    setOrderPaymentMethod("cod");
                    setSelectedMedicine(med);
                  }}
                >
                  Order Now
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ─── Inline Order Form (Modal) ─── */}
      {selectedMedicine && (
        <div className="order-modal-overlay" onClick={() => setSelectedMedicine(null)}>
          <div className="order-modal" onClick={(e) => e.stopPropagation()}>
            <div className="order-modal-header">
              <h3>Place Order</h3>
              <button className="modal-close-btn" onClick={() => setSelectedMedicine(null)}>
                ✕
              </button>
            </div>

            <div className="order-modal-body">
              {/* Order Summary */}
              <div className="order-summary-section">
                <h4>Order Summary</h4>
                <div className="order-summary-item">
                  <span>{selectedMedicine.name}</span>
                  <span>x{orderQuantity}</span>
                </div>
                <div className="order-summary-item">
                  <span>Unit Price</span>
                  <span>Rs. {selectedMedicine.price}</span>
                </div>
                <div className="order-total-row">
                  <span>Total</span>
                  <span>Rs. {selectedMedicine.price * orderQuantity}</span>
                </div>
              </div>

              {/* Quantity */}
              <div className="modal-form-group">
                <label>Quantity</label>
                <input
                  type="number"
                  min="1"
                  value={orderQuantity}
                  onChange={(e) => setOrderQuantity(e.target.value)}
                />
              </div>

              {/* Delivery Address */}
              <div className="modal-form-group">
                <label>Delivery Address *</label>
                <textarea
                  rows={3}
                  placeholder="Enter your full delivery address"
                  value={orderAddress}
                  onChange={(e) => setOrderAddress(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    border: "2px solid #e5e7eb",
                    borderRadius: "10px",
                    fontSize: "0.88rem",
                    color: "#111827",
                    background: "#f9fafb",
                    transition: "all 0.2s",
                    boxSizing: "border-box",
                    fontFamily: "inherit",
                    resize: "vertical",
                  }}
                />
              </div>

              {/* Contact Number */}
              <div className="modal-form-group">
                <label>Contact Number *</label>
                <input
                  type="tel"
                  placeholder="03XX-XXXXXXX"
                  value={orderContact}
                  onChange={(e) => setOrderContact(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    border: "2px solid #e5e7eb",
                    borderRadius: "10px",
                    fontSize: "0.88rem",
                    color: "#111827",
                    background: "#f9fafb",
                    transition: "all 0.2s",
                    boxSizing: "border-box",
                    fontFamily: "inherit",
                  }}
                />
              </div>

              {/* Payment Method Pills */}
              <div className="modal-form-group">
                <label>Payment Method</label>
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    type="button"
                    onClick={() => setOrderPaymentMethod("cod")}
                    style={{
                      flex: 1,
                      padding: "12px 10px",
                      borderRadius: "10px",
                      cursor: "pointer",
                      fontSize: "0.82rem",
                      fontWeight: 600,
                      fontFamily: "inherit",
                      border:
                        orderPaymentMethod === "cod"
                          ? "2px solid #10b981"
                          : "2px solid #e5e7eb",
                      background:
                        orderPaymentMethod === "cod" ? "#ecfdf5" : "#f9fafb",
                      color: orderPaymentMethod === "cod" ? "#059669" : "#6b7280",
                    }}
                  >
                    💵 Cash on Delivery
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrderPaymentMethod("online")}
                    style={{
                      flex: 1,
                      padding: "12px 10px",
                      borderRadius: "10px",
                      cursor: "pointer",
                      fontSize: "0.82rem",
                      fontWeight: 600,
                      fontFamily: "inherit",
                      border:
                        orderPaymentMethod === "online"
                          ? "2px solid #10b981"
                          : "2px solid #e5e7eb",
                      background:
                        orderPaymentMethod === "online" ? "#ecfdf5" : "#f9fafb",
                      color: orderPaymentMethod === "online" ? "#059669" : "#6b7280",
                    }}
                  >
                    💳 Pay Online
                  </button>
                </div>
                {orderPaymentMethod === "online" &&
                  selectedMedicine.price * orderQuantity < 150 && (
                    <p
                      style={{
                        color: "#dc2626",
                        fontSize: "13px",
                        marginTop: "8px",
                        marginBottom: 0,
                      }}
                    >
                      Minimum Rs 150 required for online payment
                    </p>
                  )}
              </div>

              {/* Place Order / Cancel */}
              <button
                className="btn-place-order"
                onClick={handlePlaceOrder}
                disabled={placingOrder}
              >
                {placingOrder ? "Placing Order…" : `Place Order — Rs. ${selectedMedicine.price * orderQuantity}`}
              </button>
              <button
                type="button"
                onClick={() => setSelectedMedicine(null)}
                style={{
                  width: "100%",
                  background: "#f3f4f6",
                  color: "#374151",
                  border: "1px solid #e5e7eb",
                  padding: "10px",
                  borderRadius: "10px",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  marginTop: "8px",
                  fontFamily: "inherit",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Reviews Section ─── */}
      <div className="reviews-section">
        <div className="reviews-section-header">
          <h3>⭐ Customer Reviews</h3>
          {reviewCount > 0 && (
            <span className="reviews-avg-badge">
              <StarRating value={Math.round(avgRating)} /> {avgRating} ({reviewCount} review{reviewCount === 1 ? "" : "s"})
            </span>
          )}
        </div>

        {submitMsg && (
          <div className={`review-toast ${submitMsg.type === "success" ? "toast-success" : submitMsg.type === "error" ? "toast-error" : "toast-info"}`}>
            {submitMsg.type === "success" ? "✅ " : submitMsg.type === "error" ? "⚠️ " : "ℹ️ "}
            {submitMsg.text}
          </div>
        )}

        {/* Add Review Form — only for logged-in customers who haven't reviewed */}
        {user?.role === "user" && !alreadyReviewed && (
          <form className="add-review-form" onSubmit={handleSubmitReview}>
            <h4>Write a Review</h4>

            <div className="review-rating-picker">
              <span className="review-picker-label">Your rating:</span>
              <span
                className="review-stars-picker"
                onMouseLeave={() => setHoverRating(0)}
              >
                {[1, 2, 3, 4, 5].map((num) => (
                  <span
                    key={num}
                    className={`star-icon ${num <= (hoverRating || selectedRating) ? "filled" : "empty"} interactive large`}
                    onClick={() => setSelectedRating(num)}
                    onMouseEnter={() => setHoverRating(num)}
                    role="button"
                    aria-label={`Rate ${num} star${num > 1 ? "s" : ""}`}
                  >
                    ★
                  </span>
                ))}
              </span>
              {selectedRating > 0 && <span className="review-picker-value">{selectedRating}/5</span>}
            </div>

            <textarea
              className="review-textarea"
              placeholder="Share your experience with this pharmacy…"
              value={comment}
              maxLength={500}
              onChange={(e) => setComment(e.target.value)}
              rows={4}
            />
            <div className="review-char-count">{comment.length}/500</div>

            <button
              type="submit"
              className="btn-submit-review"
              disabled={submitting}
            >
              {submitting ? "Submitting…" : "Submit Review"}
            </button>
          </form>
        )}

        {user?.role === "user" && alreadyReviewed && (
          <div className="already-reviewed-note">
            ✅ You have already reviewed this pharmacy
          </div>
        )}

        {/* Review List */}
        {reviewsLoading ? (
          <div className="reviews-loading">Loading reviews…</div>
        ) : reviews.length === 0 ? (
          <div className="reviews-empty">
            <div className="empty-icon">📝</div>
            <p>No reviews yet. Be the first!</p>
          </div>
        ) : (
          <div className="reviews-list">
            {reviews.map((review) => (
              <div className="review-card" key={review._id}>
                <div className="review-card-header">
                  <div className="reviewer-avatar">
                    {(review.customerId?.name || "U").charAt(0).toUpperCase()}
                  </div>
                  <div className="reviewer-info">
                    <div className="reviewer-name">{review.customerId?.name || "Anonymous"}</div>
                    <div className="reviewer-date">
                      {new Date(review.createdAt || review._id?.getTimestamp?.()).toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </div>
                  </div>
                  <div className="review-card-rating">
                    <StarRating value={review.rating} />
                  </div>
                </div>
                <p className="review-comment">{review.comment}</p>
              </div>
            ))}
          </div>
        )}
      </div>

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
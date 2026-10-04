import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api, { mediaUrl } from "../../services/api";
import MedicineImage from "../../components/MedicineImage";
import { getMedicineImage } from "../../utils/getMedicineImage";
import { useAuth } from "../../context/AuthContext";
import { useCart } from "../../context/CartContext";
import PharmacyMap from "../../components/PharmacyMap";
import PrescriptionUpload from "../../components/medzone/PrescriptionUpload";
// Promoted to a shared component in Batch 3 — the rider review popup, the rider
// profile and the admin rider modal all need the same stars.
import StarRating from "../../components/StarRating";
import { formatExpiry, expiryTone } from "../../utils/expiry";
import "./user-pharmacies.css";
import "./user-medicines.css";
import UnitQty from "../../components/UnitQty";
import { unitsFor, priceFor, defaultQty } from "../../utils/unitSelection";
import { showToast } from "../../utils/toastStore";
import { MIN_ORDER_MESSAGE, belowDeliveryMinimum } from "../../utils/orderMinimum";
import ControlledDrugNotice from "../../components/ControlledDrugNotice";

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

function PharmacyDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { addToCart } = useCart();
  const [cardQuantities, setCardQuantities] = useState({});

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
  // A { unitName, quantity } pair, like every other buy point.
  const [orderQuantity, setOrderQuantity] = useState(defaultQty());
  const [orderAddress, setOrderAddress] = useState({ street: "", city: "", state: "", zipCode: "" });
  const [orderContact, setOrderContact] = useState("");
  const [orderPaymentMethod, setOrderPaymentMethod] = useState("cod");
  const [placingOrder, setPlacingOrder] = useState(false);
  const [prescriptionUrl, setPrescriptionUrl] = useState("");

  const handleOrderAddressChange = (field, value) => {
    setOrderAddress((prev) => ({ ...prev, [field]: value }));
  };


  // `ignoreRef`, when passed, lets a stale in-flight request (e.g. from a
  // pharmacy detail page the user has already navigated away from) skip
  // applying its result — otherwise a slow response for pharmacy A can
  // resolve after a faster one for pharmacy B and overwrite its data.
  const fetchReviews = async (ignoreRef) => {
    try {
      setReviewsLoading(true);
      const res = await api.get(`/reviews/pharmacy/${id}`);
      if (ignoreRef?.current) return;
      const data = res.data?.data || [];
      setReviews(data);
      // If logged-in customer already reviewed this pharmacy, hide the form
      if (user?.role === "user" && data.some((r) => r.customerId?._id === user._id)) {
        setAlreadyReviewed(true);
      }
    } catch {
      if (!ignoreRef?.current) setReviews([]);
    } finally {
      if (!ignoreRef?.current) setReviewsLoading(false);
    }
  };

  const fetchData = async (ignoreRef) => {
    try {
      setLoading(true);
      setError("");

      // Fetch pharmacy list (to find this pharmacy), its medicines and reviews in parallel
      const [pharmaciesRes, medsRes] = await Promise.all([
        api.get("/pharmacies"),
        api.get(`/pharmacies/${id}/medicines`),
      ]);
      if (ignoreRef?.current) return;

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
        if (ignoreRef?.current) return;
        if (coords) {
          enriched = { ...enriched, latitude: coords.lat, longitude: coords.lon };
        }
      }
      setMappedPharmacy(enriched);
    } catch {
      if (!ignoreRef?.current) setError("Failed to load pharmacy data.");
    } finally {
      if (!ignoreRef?.current) setLoading(false);
    }
  };

  useEffect(() => {
    const ignoreRef = { current: false };
    fetchData(ignoreRef);
    fetchReviews(ignoreRef);
    return () => {
      ignoreRef.current = true;
    };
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
      showToast({ title: "Pharmacy location not available yet. Try again in a few seconds.", variant: "warning" });
      return;
    }

    if (!navigator.geolocation) {
      showToast({ title: "Geolocation is not supported by your browser.", variant: "warning" });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const userLat = position.coords.latitude;
        const userLon = position.coords.longitude;

        try {
          const res = await api.post("/delivery/route", {
            start: [userLon, userLat],
            end: [target.longitude, target.latitude],
          });
          const data = res.data;

          if (data.error) {
            showToast({ title: "Route error: " + data.error, variant: "warning" });
            return;
          }

          showToast({
            title: `${target.pharmacyName}`,
            message: `Distance: ${(data.distanceMeters / 1000).toFixed(1)} km · ETA: ${data.durationMinutes} minutes`,
            variant: "success",
          });
        } catch (err) {
          showToast({ title: err.response?.data?.error || err.response?.data?.message || "Failed to get directions. Is backend running?", variant: "warning" });
        }
      },
      () => {
        showToast({ title: "Please allow location access to get directions.", variant: "warning" });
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

    const qty = orderQuantity;
    const unitCount = unitsFor(selectedMedicine, qty);
    if (!qty || !(qty.quantity > 0)) {
      showToast({ title: "Please enter a valid quantity (at least 1).", variant: "warning" });
      return;
    }
    if (unitCount > (selectedMedicine.stockInBase ?? selectedMedicine.stockQuantity ?? Infinity)) {
      showToast({ title: `Only ${selectedMedicine.stockQuantity} in stock.`, variant: "warning" });
      return;
    }
    if (!orderAddress.street.trim()) {
      showToast({ title: "Please enter your delivery address.", variant: "warning" });
      return;
    }
    if (!orderContact.trim()) {
      showToast({ title: "Please enter your contact number.", variant: "warning" });
      return;
    }
    if (selectedMedicine.prescriptionRequired && !prescriptionUrl) {
      showToast({ title: "Please upload a prescription for this medicine.", variant: "warning" });
      return;
    }

    const total = priceFor(selectedMedicine, qty);
    const deliveryAddress = {
      street: orderAddress.street.trim(),
      city: orderAddress.city.trim(),
      state: orderAddress.state.trim(),
      zipCode: orderAddress.zipCode.trim(),
    };

    setPlacingOrder(true);
    try {
      // Delivery minimum — on the medicine subtotal only, whatever the payment method.
      if (belowDeliveryMinimum(total)) {
        showToast({ title: MIN_ORDER_MESSAGE, variant: "warning" });
        setPlacingOrder(false);
        return;
      }
      if (orderPaymentMethod === "online") {

        const res = await api.post("/payments/create-checkout-session", {
          items: [
            {
              medicineId: selectedMedicine._id,
              name: selectedMedicine.name,
              units: [{ unitName: qty.unitName, quantity: qty.quantity }],
              unitPrice: unitCount > 0 ? Math.round((total / unitCount) * 100) / 100 : 0,
              totalPrice: total,
            },
          ],
          totalAmount: total,
          pharmacyId: pharmacy._id,
          successUrl: `${window.location.origin}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${window.location.origin}/payment-cancelled`,
          deliveryAddress,
          contactNumber: orderContact.trim(),
          prescriptionUrl,
        });

        window.location.href = res.data.url;
        return;
      }

      const payload = {
        medicines: [
          {
            medicineId: selectedMedicine._id,
            units: [{ unitName: qty.unitName, quantity: qty.quantity }],
          },
        ],
        deliveryAddress,
        contactNumber: orderContact.trim(),
        paymentMethod: "COD",
        prescriptionUrl,
      };

      await api.post("/orders/user", payload);
      showToast({ title: "Order placed!", variant: "success" });
      setSelectedMedicine(null);
      navigate("/medzone/track-order");
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to place order. Please try again.";
      showToast({ title: msg, variant: "warning" });
    } finally {
      setPlacingOrder(false);
    }
  };

  if (loading) {
    return (
      <div className="pharmacy-detail-page">
        <div className="pharmacy-detail-card">
          <div className="skeleton pd-skeleton-cover"></div>
          <div className="pharmacy-profile-body">
            <div className="pharmacy-avatar-wrap">
              <div className="skeleton-avatar pd-skeleton-avatar"></div>
            </div>
            <div className="pharmacy-detail-info">
              <div className="skeleton-title pd-skeleton-name"></div>
              <div className="skeleton-line short pd-skeleton-rating"></div>
              <div className="ph-meta-row">
                <div className="skeleton-line medium"></div>
                <div className="skeleton-line long"></div>
                <div className="skeleton-line medium"></div>
                <div className="skeleton-line short"></div>
              </div>
            </div>
          </div>
        </div>

        <div className="pharmacy-detail-meds-title">Available Medicines</div>
        <div className="user-medicines-grid">
          {[1, 2, 3, 4].map((i) => (
            <div className="user-medicine-card pd-skeleton-med-card" key={i}>
              <div className="skeleton pd-skeleton-med-image"></div>
              <div className="med-card-body">
                <div className="skeleton-line medium"></div>
                <div className="skeleton-line short"></div>
              </div>
            </div>
          ))}
        </div>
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
      <div className="pharmacy-detail-card">
        {/* Cover Photo */}
        <div className="pharmacy-cover-banner">
          {pharmacy.coverPhoto ? (
            <img src={mediaUrl(pharmacy.coverPhoto)} alt={`${pharmacy.pharmacyName} cover`} />
          ) : (
            <div className="pharmacy-cover-placeholder">
              <i className="bi bi-hospital"></i>
            </div>
          )}
        </div>

        {/* Profile Avatar & Info */}
        <div className="pharmacy-profile-body">
          <div className="pharmacy-avatar-wrap">
            <div className="pharmacy-profile-avatar">
              {pharmacy.profilePhoto ? (
                <img src={mediaUrl(pharmacy.profilePhoto)} alt={pharmacy.pharmacyName} />
              ) : (
                <div className="avatar-fallback">
                  {pharmacy.pharmacyName?.charAt(0).toUpperCase() || "🏥"}
                </div>
              )}
            </div>

            <div className="d-flex gap-2">
              <button
                className="btn-icon-action btn-chat-pharmacy"
                title="Chat with this pharmacy"
                onClick={() => navigate(`/medzone/chats?pharmacyId=${id}`)}
              >
                <i className="bi bi-chat-dots-fill"></i>
              </button>
              <button
                className="btn-icon-action btn-directions"
                title="Get Directions"
                onClick={getDirections}
              >
                <i className="bi bi-signpost-2-fill"></i>
              </button>
            </div>
          </div>

          <div className="pharmacy-detail-info">
            <h2>{pharmacy.pharmacyName}</h2>
            <div className="pharmacy-detail-rating">
              <StarRating value={Math.round(avgRating)} />
              <span className="pharmacy-rating-text">
                {Number.isFinite(avgRating) && avgRating > 0 ? `${avgRating} (${reviewCount} review${reviewCount === 1 ? "" : "s"})` : "No reviews yet"}
              </span>
            </div>

            <div className="ph-meta-row">
              <div className="ph-meta-item">
                <i className="bi bi-person-fill"></i>
                <span><strong>Owner:</strong> {pharmacy.name || "—"}</span>
              </div>
              <div className="ph-meta-item">
                <i className="bi bi-geo-alt-fill"></i>
                <span><strong>Address:</strong> {pharmacy.address || "Not available"}</span>
              </div>
              <div className="ph-meta-item">
                <i className="bi bi-card-heading"></i>
                <span><strong>License:</strong> {pharmacy.licenseNumber || "—"}</span>
              </div>
              <div className="ph-meta-item">
                <i className="bi bi-telephone-fill"></i>
                <span><strong>Phone:</strong> {pharmacy.phone || "Not available"}</span>
              </div>
              <div className="ph-meta-item">
                <i className="bi bi-clock-fill"></i>
                <span><strong>Hours:</strong> {pharmacy.openingTime || "9:00 AM"} – {pharmacy.closingTime || "11:00 PM"}</span>
              </div>
            </div>
          </div>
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
          {medicines.map((med) => {
            const outOfStock = (med.stockQuantity ?? 0) === 0;
            const qty = cardQuantities[med._id] || defaultQty(med);
            return (
              <div className="user-medicine-card" key={med._id}>
                <div className="med-card-image">
                  <MedicineImage src={getMedicineImage(med)} alt={med.name} />
                </div>
                <div className="med-card-body">
                  <div className="med-card-name">{med.name}</div>
                  <div className="med-card-meta">
                    <span className="med-card-price">Rs. {med.price}</span>
                    <span className="med-card-stock">{med.stockQuantity} in stock</span>
                  </div>
                  {med.prescriptionRequired && (
                    <span className="badge-prescription" style={{ display: "inline-block", marginTop: "6px" }}>Rx Required</span>
                  )}
                  {expiryTone(med.expiryDate) && (
                    <div className={`med-card-expiry ${expiryTone(med.expiryDate)}`}>
                      {formatExpiry(med.expiryDate)}
                    </div>
                  )}
                </div>
                {/* Controlled substances are in-person only: the notice replaces every
                    purchase action. The server refuses these orders independently. */}
                {med.isControlledDrug && (
                  <div style={{ margin: "0 16px 16px" }}>
                    <ControlledDrugNotice compact />
                  </div>
                )}
                {!med.isControlledDrug && user?.role === "user" && (
                  <div style={{ margin: "0 16px 16px" }}>
                    <div style={{ marginBottom: "8px" }}>
                      <UnitQty
                        medicine={med}
                        value={qty}
                        onChange={(next) => setCardQuantities((prev) => ({ ...prev, [med._id]: next }))}
                        disabled={outOfStock}
                        compact
                      />
                    </div>
                    <button
                      className="btn-add-to-order"
                      disabled={outOfStock}
                      onClick={() => {
                        addToCart(pharmacy._id, pharmacy.pharmacyName, med, qty);
                      }}
                    >
                      {outOfStock ? "Out of Stock" : "Add to Cart"}
                    </button>
                    {!outOfStock && (
                      <button
                        type="button"
                        onClick={() => {
                          setOrderQuantity(qty);
                          setOrderAddress({ street: "", city: "", state: "", zipCode: "" });
                          setOrderContact("");
                          setOrderPaymentMethod("cod");
                          setPrescriptionUrl("");
                          setSelectedMedicine(med);
                        }}
                        style={{ display: "block", width: "100%", textAlign: "center", background: "none", border: "none", color: "#059669", fontSize: "0.82rem", fontWeight: 600, marginTop: "6px", cursor: "pointer" }}
                      >
                        Buy Now
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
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
                  <span>{orderQuantity.quantity} {orderQuantity.unitName}{orderQuantity.quantity === 1 ? '' : 's'}</span>
                </div>
                <div className="order-summary-item">
                  <span>Unit Price</span>
                  <span>Rs. {selectedMedicine.price}</span>
                </div>
                <div className="order-total-row">
                  <span>Total</span>
                  <span>Rs. {priceFor(selectedMedicine, orderQuantity)}</span>
                </div>
              </div>

              {/* Quantity */}
              <div className="modal-form-group">
                <label>Quantity</label>
                <UnitQty
                  medicine={selectedMedicine}
                  value={orderQuantity}
                  onChange={setOrderQuantity}
                />
              </div>

              {/* Delivery Address */}
              {(() => {
                const addressInputStyle = {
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
                };
                return (
                  <div className="modal-form-group">
                    <label>Delivery Address *</label>
                    <input
                      placeholder="Street address"
                      value={orderAddress.street}
                      onChange={(e) => handleOrderAddressChange("street", e.target.value)}
                      style={{ ...addressInputStyle, marginBottom: "8px" }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                      <input
                        placeholder="City"
                        value={orderAddress.city}
                        onChange={(e) => handleOrderAddressChange("city", e.target.value)}
                        style={addressInputStyle}
                      />
                      <input
                        placeholder="State/Province"
                        value={orderAddress.state}
                        onChange={(e) => handleOrderAddressChange("state", e.target.value)}
                        style={addressInputStyle}
                      />
                    </div>
                    <input
                      placeholder="Zip/Postal code"
                      value={orderAddress.zipCode}
                      onChange={(e) => handleOrderAddressChange("zipCode", e.target.value)}
                      style={{ ...addressInputStyle, marginTop: "8px" }}
                    />
                  </div>
                );
              })()}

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
                {belowDeliveryMinimum(priceFor(selectedMedicine, orderQuantity)) && (
                    <p
                      style={{
                        color: "#dc2626",
                        fontSize: "13px",
                        marginTop: "8px",
                        marginBottom: 0,
                      }}
                    >
                      {MIN_ORDER_MESSAGE}
                    </p>
                  )}
              </div>

              {/* Prescription Upload (only if required) */}
              {selectedMedicine.prescriptionRequired && (
                <PrescriptionUpload prescriptionUrl={prescriptionUrl} onChange={setPrescriptionUrl} />
              )}

              {/* Place Order / Cancel */}
              <button
                className="btn-place-order"
                onClick={handlePlaceOrder}
                disabled={placingOrder || (selectedMedicine.prescriptionRequired && !prescriptionUrl)}
              >
                {placingOrder ? "Placing Order…" : `Place Order — Rs. ${priceFor(selectedMedicine, orderQuantity)}`}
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
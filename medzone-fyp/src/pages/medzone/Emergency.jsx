import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import api from "../../services/api";
import MedicineImage from "../../components/MedicineImage";
import { getMedicineImage } from "../../utils/getMedicineImage";
import medicineService from "../../services/medicine.service";
import orderService from "../../services/order.service";
import PrescriptionUpload from "../../components/medzone/PrescriptionUpload";
import { formatExpiry, expiryTone } from "../../utils/expiry";
import "./user-emergency.css";
import "./user-medicines.css";
import { MIN_ORDER_MESSAGE, belowDeliveryMinimum } from "../../utils/orderMinimum";
import ControlledDrugNotice from "../../components/ControlledDrugNotice";
import "./auth-guard.css";
import UnitQty from "../../components/UnitQty";
import { unitsFor, priceFor, defaultQty } from "../../utils/unitSelection";

function Emergency() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [medicines, setMedicines] = useState([]);
  const [quantities, setQuantities] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Order modal
  const [showModal, setShowModal] = useState(false);
  const [selectedMed, setSelectedMed] = useState(null);
  const [orderForm, setOrderForm] = useState({
    street: "", city: "", state: "", zipCode: "", contactNumber: "", paymentMethod: "COD",
  });
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState("");
  const [orderError, setOrderError] = useState("");
  const [prescriptionUrl, setPrescriptionUrl] = useState("");

  // Guest auth guard
  const [showAuthGuard, setShowAuthGuard] = useState(false);

  useEffect(() => {
    const fetchEmergencyMedicines = async () => {
      try {
        setLoading(true);
        const response = await medicineService.getEmergencyMedicines();
        const meds = response.data || [];
        setMedicines(meds);
        const qMap = {};
        meds.forEach((m) => (qMap[m._id] = defaultQty(m)));
        setQuantities(qMap);
      } catch (err) {
        setError(err?.userMessage || "Failed to load emergency medicines.");
      } finally {
        setLoading(false);
      }
    };
    fetchEmergencyMedicines();
  }, []);

  // Each entry is a { unitName, quantity } pair now — an emergency is exactly
  // when someone needs two tablets rather than a whole box.
  const setQty = (id, next) => setQuantities((prev) => ({ ...prev, [id]: next }));
  const qtyOf = (id) => quantities[id] || defaultQty(medicines.find((m) => m._id === id));

  const openOrderModal = (med) => {
    if (!isAuthenticated) {
      setShowAuthGuard(true);
      return;
    }
    setSelectedMed(med);
    setOrderSuccess("");
    setOrderError("");
    setPrescriptionUrl("");
    setShowModal(true);
  };

  const handleFormChange = (e) => {
    setOrderForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handlePlaceOrder = async (e) => {
    e.preventDefault();
    if (selectedMed.prescriptionRequired && !prescriptionUrl) {
      setOrderError("Please upload a prescription for this medicine.");
      return;
    }
    setOrderLoading(true);
    setOrderError("");
    setOrderSuccess("");
    try {
      const qty = qtyOf(selectedMed._id);
      // Same strip/loose rules the server charges from.
      const total = priceFor(selectedMed, qty);
      const pharmacyId = selectedMed.pharmacistId?._id || selectedMed.pharmacistId;
      const deliveryAddress = { street: orderForm.street, city: orderForm.city, state: orderForm.state, zipCode: orderForm.zipCode };

      // Delivery minimum — on the medicine subtotal only, whatever the payment method.
      if (belowDeliveryMinimum(total)) {
        setOrderError(MIN_ORDER_MESSAGE);
        setOrderLoading(false);
        return;
      }

      // Pay Online → create Stripe Checkout Session (order saved as pending, confirmed after payment)
      if (orderForm.paymentMethod === "Online") {

        const res = await api.post("/payments/create-checkout-session", {
          items: [
            {
              medicineId: selectedMed._id,
              name: selectedMed.name,
              units: [{ unitName: qty.unitName, quantity: qty.quantity }],
              unitPrice: unitsFor(selectedMed, qty) > 0
                ? Math.round((total / unitsFor(selectedMed, qty)) * 100) / 100
                : 0,
              totalPrice: total,
            },
          ],
          totalAmount: total,
          pharmacyId,
          successUrl: `${window.location.origin}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${window.location.origin}/payment-cancelled`,
          deliveryAddress,
          contactNumber: orderForm.contactNumber,
          prescriptionUrl,
        });

        // Redirect to Stripe Checkout
        window.location.href = res.data.url;
        return;
      }

      // Cash on Delivery → save order directly
      await orderService.placeOrder({
        medicines: [{ medicineId: selectedMed._id, units: [{ unitName: qty.unitName, quantity: qty.quantity }] }],
        deliveryAddress,
        contactNumber: orderForm.contactNumber,
        paymentMethod: "COD",
        prescriptionUrl,
      });
      setOrderSuccess("🎉 Emergency order placed! Priority delivery activated.");
      const response = await medicineService.getEmergencyMedicines();
      const meds = response.data || [];
      setMedicines(meds);
      const qMap = {};
      meds.forEach((m) => (qMap[m._id] = defaultQty(m)));
      setQuantities(qMap);
    } catch (err) {
      setOrderError(err.userMessage || err.response?.data?.message || err.message || "Failed to place order. Please log in first.");
    } finally {
      setOrderLoading(false);
    }
  };

  const orderTotal = selectedMed
    ? priceFor(selectedMed, qtyOf(selectedMed._id)).toFixed(2)
    : "0";

  return (
    <div className="emergency-page">

      {/* ── Auth Guard Modal (guests) ── */}
      {showAuthGuard && (
        <div className="auth-guard-overlay" onClick={() => setShowAuthGuard(false)}>
          <div className="auth-guard-modal" onClick={(e) => e.stopPropagation()}>
            <div className="auth-guard-icon">🔐</div>
            <h3 className="auth-guard-title">Login Required</h3>
            <p className="auth-guard-desc">
              You need to be logged in to place an emergency order. Sign in to
              your account or create a new one — it only takes a minute!
            </p>
            <div className="auth-guard-actions">
              <button
                className="auth-guard-btn-primary"
                onClick={() => navigate("/login")}
              >
                Login
              </button>
              <button
                className="auth-guard-btn-secondary"
                onClick={() => navigate("/signup")}
              >
                Sign Up
              </button>
            </div>
            <button className="auth-guard-close" onClick={() => setShowAuthGuard(false)}>✕</button>
          </div>
        </div>
      )}

      {/* Emergency Header */}
      <div className="emergency-header">
        <div className="emergency-header-icon">🚨</div>
        <div className="emergency-header-info">
          <h2>Emergency Medicines</h2>
          <p>Priority delivery — these medicines are marked for urgent needs</p>
        </div>
      </div>

      <div className="emergency-subtitle">
        Available now for fast delivery
        {!loading && <span className="emergency-count">{medicines.length} medicines</span>}
      </div>

      {loading && <div className="loading-spinner">Loading emergency medicines…</div>}
      {!loading && error && <div className="error-banner">{error}</div>}

      {!loading && !error && medicines.length === 0 && (
        <div className="emergency-empty">
          <div className="empty-icon">🚑</div>
          <p>No emergency medicines available right now.</p>
        </div>
      )}

      {!loading && !error && medicines.length > 0 && (
        <div className="user-medicines-grid">
          {medicines.map((med) => {
            const isLowStock = med.stockQuantity <= 2;
            const outOfStock = med.stockQuantity === 0;
            return (
              <div className="user-medicine-card emergency-card" key={med._id}>
                <span className="emergency-badge-priority">🚨 Priority</span>
                <div className="med-card-image">
                  <MedicineImage src={getMedicineImage(med)} alt={med.name} />
                  <div className="med-badges">
                    {isLowStock && !outOfStock && <span className="badge-low-stock">Low Stock</span>}
                    {med.prescriptionRequired && <span className="badge-prescription">Rx Required</span>}
                    {expiryTone(med.expiryDate) && (
                      <span className={`badge-expiry-${expiryTone(med.expiryDate) === "ok" ? "ok" : "soon"}`}>
                        {formatExpiry(med.expiryDate)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="med-card-body">
                  <div className="med-card-name">{med.name}</div>
                  <div className="med-card-category">{med.category}</div>
                  {med.description && <div className="med-card-description">{med.description}</div>}
                  <div className="med-card-pharmacy">{med.pharmacistId?.pharmacyName || "Unknown Pharmacy"}</div>
                  <div className="med-card-meta">
                    <span className="med-card-price">Rs. {med.price}</span>
                    <span className={`med-card-stock${isLowStock ? " low" : ""}`}>
                      {outOfStock ? "Out of stock" : `${med.stockQuantity} in stock`}
                    </span>
                  </div>
                  {/* Controlled substances are in-person only — even in an emergency.
                      The notice replaces the order action; the server refuses these
                      orders independently. */}
                  {med.isControlledDrug ? (
                    <ControlledDrugNotice compact />
                  ) : (
                    <div className="med-card-order-row">
                      <UnitQty
                        medicine={med}
                        value={qtyOf(med._id)}
                        onChange={(next) => setQty(med._id, next)}
                        disabled={outOfStock}
                        compact
                      />
                      <button className="btn-add-to-order" disabled={outOfStock} onClick={() => openOrderModal(med)}>
                        {outOfStock ? "Out of Stock" : "🚨 Order Now"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Order Modal */}
      {showModal && selectedMed && (
        <div className="order-modal-overlay" onClick={() => setShowModal(false)}>
          <div className="order-modal" onClick={(e) => e.stopPropagation()}>
            <div className="order-modal-header">
              <h3>🚨 Emergency Order</h3>
              <button className="modal-close-btn" onClick={() => setShowModal(false)}>✕</button>
            </div>
            <div className="order-modal-body">
              {orderSuccess && <div className="order-success-msg">{orderSuccess}</div>}
              {orderError && <div className="order-error-msg">{orderError}</div>}
              <div className="order-summary-section" style={{ background: "#fef2f2", borderColor: "#fecaca" }}>
                <h4>Order Summary</h4>
                <div className="order-summary-item"><span>{selectedMed.name}</span><span>{qtyOf(selectedMed._id).strip > 0 && `${qtyOf(selectedMed._id).strip} strip${qtyOf(selectedMed._id).strip === 1 ? '' : 's'}`}{qtyOf(selectedMed._id).strip > 0 && qtyOf(selectedMed._id).loose > 0 && ' + '}{qtyOf(selectedMed._id).loose > 0 && `${qtyOf(selectedMed._id).loose} loose`}</span></div>
                <div className="order-summary-item"><span>Unit Price</span><span>Rs. {selectedMed.price}</span></div>
                <div className="order-total-row" style={{ color: "#dc2626", borderColor: "#fecaca" }}><span>Total</span><span>Rs. {orderTotal}</span></div>
              </div>
              <form onSubmit={handlePlaceOrder}>
                <div className="modal-form-group">
                  <label>Street Address *</label>
                  <input name="street" required placeholder="e.g. 123 Main Street" value={orderForm.street} onChange={handleFormChange} />
                </div>
                <div className="form-row-2">
                  <div className="modal-form-group">
                    <label>City *</label>
                    <input name="city" required placeholder="City" value={orderForm.city} onChange={handleFormChange} />
                  </div>
                  <div className="modal-form-group">
                    <label>State</label>
                    <input name="state" placeholder="State" value={orderForm.state} onChange={handleFormChange} />
                  </div>
                </div>
                <div className="form-row-2">
                  <div className="modal-form-group">
                    <label>ZIP Code</label>
                    <input name="zipCode" placeholder="ZIP" value={orderForm.zipCode} onChange={handleFormChange} />
                  </div>
                  <div className="modal-form-group">
                    <label>Contact Number *</label>
                    <input name="contactNumber" required placeholder="03XX-XXXXXXX" value={orderForm.contactNumber} onChange={handleFormChange} />
                  </div>
                </div>
                <div className="modal-form-group">
                  <label>Payment Method</label>
                  <div className="payment-options">
                    <div className="payment-option">
                      <input type="radio" id="emg-cod" name="paymentMethod" value="COD" checked={orderForm.paymentMethod === "COD"} onChange={handleFormChange} />
                      <label htmlFor="emg-cod"><span className="pay-icon">💵</span>Cash on Delivery</label>
                    </div>
                    <div className="payment-option">
                      <input type="radio" id="emg-online" name="paymentMethod" value="Online" checked={orderForm.paymentMethod === "Online"} onChange={handleFormChange} />
                      <label htmlFor="emg-online"><span className="pay-icon">💳</span>Pay Online</label>
                    </div>
                  </div>
                  {belowDeliveryMinimum(orderTotal) && (
                    <p style={{ color: "#dc2626", fontSize: "13px", marginTop: "8px", marginBottom: 0 }}>
                      {MIN_ORDER_MESSAGE}
                    </p>
                  )}
                </div>
                {selectedMed.prescriptionRequired && (
                  <PrescriptionUpload prescriptionUrl={prescriptionUrl} onChange={setPrescriptionUrl} />
                )}

                <button type="submit" className="btn-place-order" disabled={orderLoading || !!orderSuccess || (selectedMed.prescriptionRequired && !prescriptionUrl)} style={{ background: orderLoading || orderSuccess ? undefined : "linear-gradient(135deg, #dc2626, #ef4444)", boxShadow: "0 6px 20px rgba(220,38,38,0.3)" }}>
                  {orderLoading
                    ? (orderForm.paymentMethod === "Online" ? "Redirecting to Stripe…" : "Placing Order…")
                    : `🚨 Confirm Emergency Order — Rs. ${orderTotal}`}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Emergency;

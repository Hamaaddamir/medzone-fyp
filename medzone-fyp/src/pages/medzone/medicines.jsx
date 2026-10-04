import { useState, useEffect } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useCart } from "../../context/CartContext";
import api from "../../services/api";
import MedicineImage from "../../components/MedicineImage";
import { getMedicineImage } from "../../utils/getMedicineImage";
import medicineService from "../../services/medicine.service";
import orderService from "../../services/order.service";
import PrescriptionUpload from "../../components/medzone/PrescriptionUpload";
import { formatExpiry, expiryTone } from "../../utils/expiry";
import { firstSentence } from "../../utils/firstSentence";
import UnitQty from "../../components/UnitQty";
import { unitsFor, priceFor, defaultQty } from "../../utils/unitSelection";
import { expandQuery, matchesExpandedTerms } from "../../utils/romanUrduSearch";
import { MIN_ORDER_MESSAGE, belowDeliveryMinimum } from "../../utils/orderMinimum";
import ControlledDrugNotice from "../../components/ControlledDrugNotice";
import "./user-medicines.css";
import "./auth-guard.css";

// "Cardiac" -> "Heart": Medicine.category (backend/models/Medicine.js) has
// never had a "Cardiac" value, only "Heart" — this tab's client-side filter
// (`m.category === activeCategory`, below) could never match anything,
// silently. "Skin Care" is now real too (utils/categoryMap.js's keyword
// categoriser + a schema enum addition); "Other" added per explicit request
// so niche/herbal items (Qarshi, Hamdard, Hakeem, ...) are still findable.
// No "Emergency" tab here on purpose — Medicine's separate `isEmergency`
// flag and its own dedicated storefront page (/medzone/emergency) already
// cover that, and a same-named category tab here only ever returned zero
// results (Medicine.category has never had an "Emergency" value).
const CATEGORIES = ["All", "Pain Relief", "Antibiotics", "Vitamins", "Diabetes", "Heart", "Respiratory", "Digestive", "Skin Care", "Other"];

function Medicines() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const { addToCart } = useCart();
  const initialQuery = location.state?.query || "";

  // Resolve backend-relative image paths to full URLs

  const [medicines, setMedicines]   = useState([]);
  const [filtered, setFiltered]     = useState([]);
  const [quantities, setQuantities] = useState({});
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState("");
  const [search, setSearch]         = useState(initialQuery);
  const [activeCategory, setActiveCategory] = useState("All");

  // Order modal state
  const [showModal, setShowModal]     = useState(false);
  const [selectedMed, setSelectedMed] = useState(null);
  const [orderForm, setOrderForm]     = useState({
    street: "", city: "", state: "", zipCode: "", contactNumber: "", paymentMethod: "COD",
  });
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState("");
  const [orderError, setOrderError]     = useState("");
  const [prescriptionUrl, setPrescriptionUrl] = useState("");

  // Guest auth-guard modal
  const [showAuthGuard, setShowAuthGuard] = useState(false);

  // Fetch all medicines once
  useEffect(() => {
    const fetchMedicines = async () => {
      try {
        setLoading(true);
        const response = await medicineService.searchMedicines("");
        const meds = response.data || [];
        setMedicines(meds);
        const qMap = {};
        meds.forEach((m) => (qMap[m._id] = defaultQty(m)));
        setQuantities(qMap);
      } catch (err) {
        console.error(err);
        setError(err.userMessage || "Failed to load medicines. Please check your connection and try again.");
      } finally {
        setLoading(false);
      }
    };
    fetchMedicines();
  }, []);

  // Client-side filter
  useEffect(() => {
    const q = search.toLowerCase();
    let result = medicines;
    // "bukhar ki dawa" also matches fever/paracetamol medicines. Only kicks in
    // for Roman Urdu; an English query is filtered exactly as it always was,
    // and expansion can only add matches, never drop one.
    const { expanded, terms } = expandQuery(search);
    if (q) result = result.filter((m) =>
      m.name?.toLowerCase().includes(q) ||
      m.category?.toLowerCase().includes(q) ||
      m.description?.toLowerCase().includes(q) ||
      m.pharmacistId?.pharmacyName?.toLowerCase().includes(q) ||
      (expanded && matchesExpandedTerms(m, terms))
    );
    if (activeCategory !== "All")
      result = result.filter((m) => m.category?.toLowerCase() === activeCategory.toLowerCase());
    setFiltered(result);
  }, [search, activeCategory, medicines]);


  // Each entry is now { unitName, quantity } off the medicine's own sellable
  // packLevels, rather than a single number — every medicine offers its own
  // consistent set of units, the same way the POS cart does.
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

  const closeModal = () => {
    setShowModal(false);
    setSelectedMed(null);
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
      // Priced from the same strip/loose rules the server charges from, so the
      // Stripe amount and the order total can never disagree.
      const total = priceFor(selectedMed, qty);
      const unitCount = unitsFor(selectedMed, qty);
      const pharmacyId = selectedMed.pharmacistId?._id || selectedMed.pharmacistId;
      const deliveryAddress = {
        street: orderForm.street,
        city: orderForm.city,
        state: orderForm.state,
        zipCode: orderForm.zipCode,
      };

      // Delivery minimum — on the medicine subtotal only, whatever the payment method.
      if (belowDeliveryMinimum(total)) {
        setOrderError(MIN_ORDER_MESSAGE);
        setOrderLoading(false);
        return;
      }

      // Pay Online → create Stripe Checkout Session (order is saved as pending on backend,
      // confirmed only after payment via webhook)
      if (orderForm.paymentMethod === "Online") {

        const res = await api.post("/payments/create-checkout-session", {
          items: [
            {
              medicineId: selectedMed._id,
              name: selectedMed.name,
              units: [{ unitName: qty.unitName, quantity: qty.quantity }],
              unitPrice: unitCount > 0 ? Math.round((total / unitCount) * 100) / 100 : 0,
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
      const payload = {
        medicines: [
          {
            medicineId: selectedMed._id,
            units: [{ unitName: qty.unitName, quantity: qty.quantity }],
          },
        ],
        deliveryAddress,
        contactNumber: orderForm.contactNumber,
        paymentMethod: "COD",
        prescriptionUrl,
      };

      await orderService.placeOrder(payload);
      setOrderSuccess("🎉 Order placed successfully! You can track it in Track Order.");
      // Refresh medicines to update stock
      const response = await medicineService.searchMedicines("");
      const meds = response.data || [];
      setMedicines(meds);
      const qMap = {};
      meds.forEach((m) => (qMap[m._id] = defaultQty(m)));
      setQuantities(qMap);
    } catch (err) {
      setOrderError(err.userMessage || err.response?.data?.message || err.message || "Failed to place order. Please make sure you are logged in.");
    } finally {
      setOrderLoading(false);
    }
  };

  const orderTotal =
    selectedMed
      ? priceFor(selectedMed, qtyOf(selectedMed._id)).toFixed(2)
      : "0";

  return (
    <div className="medicines-page">

      {/* ── Auth Guard Modal (guests) ── */}
      {showAuthGuard && (
        <div className="auth-guard-overlay" onClick={() => setShowAuthGuard(false)}>
          <div className="auth-guard-modal" onClick={(e) => e.stopPropagation()}>
            <div className="auth-guard-icon">🔐</div>
            <h3 className="auth-guard-title">Login Required</h3>
            <p className="auth-guard-desc">
              You need to be logged in to place an order. Sign in to your account
              or create a new one — it only takes a minute!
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

      {/* ── Page Hero ── */}
      <div className="medicines-hero">
        <div className="meds-hero-text">
          <div className="meds-hero-badge">💊 All Medicines</div>
          <h1 className="medicines-page-title">
            {search ? `Results for "${search}"` : "Browse Medicines"}
          </h1>
          <p className="medicines-subtitle">
            Discover and order from thousands of medicines listed by verified pharmacies.
          </p>
        </div>

        {/* Search Bar */}
        <div className="meds-search-wrap">
          <div className="meds-search-box">
            <span className="meds-search-icon">🔍</span>
            <input
              id="medicines-search"
              type="text"
              placeholder="Search medicines, categories, pharmacies…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="meds-search-input"
            />
            {search && (
              <button className="meds-search-clear" onClick={() => setSearch("")}>
                ✕
              </button>
            )}
          </div>
          {!loading && (
            <div className="meds-result-count">
              {filtered.length} {filtered.length === 1 ? "medicine" : "medicines"}
            </div>
          )}
        </div>

        {/* Category Filter */}
        <div className="meds-category-pills">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              className={`meds-cat-pill${activeCategory === cat ? " active" : ""}`}
              onClick={() => setActiveCategory(cat)}
              id={`cat-pill-${cat.toLowerCase().replace(" ", "-")}`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="skeleton-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div className="skeleton-card" key={i}>
              <div className="skeleton-image"></div>
              <div className="skeleton-title"></div>
              <div className="skeleton-line short"></div>
              <div className="skeleton-line medium"></div>
              <div className="skeleton-line long"></div>
            </div>
          ))}
        </div>
      )}
      {!loading && error && <div className="error-banner">{error}</div>}

      {!loading && !error && filtered.length === 0 && (
        <div className="empty-medicines">
          <div className="empty-icon">💊</div>
          <h3>No medicines found</h3>
          <p>{search ? `No results for "${search}"` : "No medicines available yet."}</p>
          {(search || activeCategory !== "All") && (
            <button className="meds-reset-btn" onClick={() => { setSearch(""); setActiveCategory("All"); }}>
              Clear Filters
            </button>
          )}
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="user-medicines-grid">
          {filtered.map((med) => {
            const isLowStock = med.stockQuantity <= 2;
            const outOfStock = med.stockQuantity === 0;
            return (
              <div className="user-medicine-card" key={med._id}>
                {/* Image, name and description open the medicine's page; the
                    quantity and buttons below stay outside this link. */}
                <Link to={`/medzone/medicines/${med._id}`} className="med-card-link">
                <div className="med-card-image">
                  <MedicineImage src={getMedicineImage(med)} alt={med.name} />
                  {/* Badges */}
                  <div className="med-badges">
                    {isLowStock && !outOfStock && (
                      <span className="badge-low-stock">Low Stock</span>
                    )}
                    {outOfStock && (
                      <span className="badge-low-stock">Out of Stock</span>
                    )}
                    {med.prescriptionRequired && (
                      <span className="badge-prescription">Rx Required</span>
                    )}
                    {expiryTone(med.expiryDate) && (
                      <span className={`badge-expiry-${expiryTone(med.expiryDate) === "ok" ? "ok" : "soon"}`}>
                        {formatExpiry(med.expiryDate)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="med-card-body med-card-body-top">
                  <div className="med-card-name">
                    {med.name}
                  </div>
                  <div className="med-card-category">{med.category}</div>
                  {/* Just the first sentence — the full text and the patient
                      information live on the medicine's own page. */}
                  {med.description && (
                    <div className="med-card-description">{firstSentence(med.description)}</div>
                  )}
                </div>
                </Link>

                <div className="med-card-body med-card-body-rest">
                  <div className="med-card-pharmacy">
                    {med.pharmacistId?.pharmacyName || "Unknown Pharmacy"}
                  </div>

                  <div className="med-card-meta">
                    <span className="med-card-price">Rs. {med.price}</span>
                    <span className={`med-card-stock${isLowStock ? " low" : ""}`}>
                      {outOfStock
                        ? "Out of stock"
                        : `${med.stockQuantity} in stock`}
                    </span>
                  </div>

                  {/* Controlled substances are in-person only: the notice REPLACES
                      every purchase action. The server refuses these orders too. */}
                  {med.isControlledDrug ? (
                    <ControlledDrugNotice compact />
                  ) : (
                    <>
                  {/* Quantity + Order */}
                  <div className="med-card-order-row">
                    <UnitQty
                        medicine={med}
                        value={qtyOf(med._id)}
                        onChange={(next) => setQty(med._id, next)}
                        compact
                      />
                    <button
                      className="btn-add-to-order"
                      disabled={outOfStock}
                      onClick={() => {
                        if (!isAuthenticated) {
                          setShowAuthGuard(true);
                          return;
                        }
                        addToCart(med.pharmacistId?._id || med.pharmacistId, med.pharmacistId?.pharmacyName || "Pharmacy", med, qtyOf(med._id));
                      }}
                    >
                      {outOfStock ? "Out of Stock" : "Add to Cart"}
                    </button>
                  </div>
                  {!outOfStock && (
                    <button
                      type="button"
                      onClick={() => openOrderModal(med)}
                      style={{ display: "block", width: "100%", textAlign: "center", background: "none", border: "none", color: "#059669", fontSize: "0.82rem", fontWeight: 600, marginTop: "6px", cursor: "pointer" }}
                    >
                      Buy Now
                    </button>
                  )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── ORDER MODAL ────────────────────────────────────────────────── */}
      {showModal && selectedMed && (
        <div className="order-modal-overlay" onClick={closeModal}>
          <div className="order-modal" onClick={(e) => e.stopPropagation()}>
            <div className="order-modal-header">
              <h3>Place Order</h3>
              <button className="modal-close-btn" onClick={closeModal}>✕</button>
            </div>

            <div className="order-modal-body">
              {/* Success / Error */}
              {orderSuccess && (
                <div className="order-success-msg">{orderSuccess}</div>
              )}
              {orderError && (
                <div className="order-error-msg">{orderError}</div>
              )}

              {/* Order Summary */}
              <div className="order-summary-section">
                <h4>Order Summary</h4>
                <div className="order-summary-item">
                  <span>{selectedMed.name}</span>
                  <span>
                    {qtyOf(selectedMed._id).strip > 0 && `${qtyOf(selectedMed._id).strip} strip${qtyOf(selectedMed._id).strip === 1 ? "" : "s"}`}
                    {qtyOf(selectedMed._id).strip > 0 && qtyOf(selectedMed._id).loose > 0 && " + "}
                    {qtyOf(selectedMed._id).loose > 0 && `${qtyOf(selectedMed._id).loose} loose`}
                  </span>
                </div>
                <div className="order-summary-item">
                  <span>Unit Price</span>
                  <span>Rs. {selectedMed.price}</span>
                </div>
                <div className="order-total-row">
                  <span>Total</span>
                  <span>Rs. {orderTotal}</span>
                </div>
              </div>

              <form onSubmit={handlePlaceOrder}>
                {/* Address */}
                <div className="modal-form-group">
                  <label>Street Address *</label>
                  <input
                    name="street"
                    required
                    placeholder="e.g. 123 Main Street"
                    value={orderForm.street}
                    onChange={handleFormChange}
                  />
                </div>

                <div className="form-row-2">
                  <div className="modal-form-group">
                    <label>City *</label>
                    <input
                      name="city"
                      required
                      placeholder="City"
                      value={orderForm.city}
                      onChange={handleFormChange}
                    />
                  </div>
                  <div className="modal-form-group">
                    <label>State</label>
                    <input
                      name="state"
                      placeholder="State"
                      value={orderForm.state}
                      onChange={handleFormChange}
                    />
                  </div>
                </div>

                <div className="form-row-2">
                  <div className="modal-form-group">
                    <label>ZIP Code</label>
                    <input
                      name="zipCode"
                      placeholder="ZIP"
                      value={orderForm.zipCode}
                      onChange={handleFormChange}
                    />
                  </div>
                  <div className="modal-form-group">
                    <label>Contact Number *</label>
                    <input
                      name="contactNumber"
                      required
                      placeholder="03XX-XXXXXXX"
                      value={orderForm.contactNumber}
                      onChange={handleFormChange}
                    />
                  </div>
                </div>

                {/* Payment */}
                <div className="modal-form-group">
                  <label>Payment Method</label>
                  <div className="payment-options">
                    <div className="payment-option">
                      <input
                        type="radio"
                        id="cod"
                        name="paymentMethod"
                        value="COD"
                        checked={orderForm.paymentMethod === "COD"}
                        onChange={handleFormChange}
                      />
                      <label htmlFor="cod">
                        <span className="pay-icon">💵</span>
                        Cash on Delivery
                      </label>
                    </div>
                    <div className="payment-option">
                      <input
                        type="radio"
                        id="online"
                        name="paymentMethod"
                        value="Online"
                        checked={orderForm.paymentMethod === "Online"}
                        onChange={handleFormChange}
                      />
                      <label htmlFor="online">
                        <span className="pay-icon">💳</span>
                        Pay Online
                      </label>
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

                <button
                  type="submit"
                  className="btn-place-order"
                  disabled={orderLoading || !!orderSuccess || (selectedMed.prescriptionRequired && !prescriptionUrl)}
                >
                  {orderLoading
                    ? (orderForm.paymentMethod === "Online" ? "Redirecting to Stripe…" : "Placing Order…")
                    : `Confirm Order — Rs. ${orderTotal}`}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Medicines;

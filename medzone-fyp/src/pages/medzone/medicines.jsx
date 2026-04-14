import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import medicineService from "../../services/medicine.service";
import orderService from "../../services/order.service";
import "./user-medicines.css";

function Medicines() {
  const location = useLocation();
  const query = location.state?.query || "";

  const [medicines, setMedicines] = useState([]);
  const [quantities, setQuantities] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Order modal state
  const [showModal, setShowModal] = useState(false);
  const [selectedMed, setSelectedMed] = useState(null);
  const [orderForm, setOrderForm] = useState({
    street: "",
    city: "",
    state: "",
    zipCode: "",
    contactNumber: "",
    paymentMethod: "COD",
  });
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState("");
  const [orderError, setOrderError] = useState("");

  useEffect(() => {
    const fetchMedicines = async () => {
      try {
        setLoading(true);
        const response = await medicineService.searchMedicines(query);
        const meds = response.data || [];
        setMedicines(meds);
        // Init quantities
        const qMap = {};
        meds.forEach((m) => (qMap[m._id] = 1));
        setQuantities(qMap);
      } catch (err) {
        console.error(err);
        setError("Failed to load medicines. Please try again.");
      } finally {
        setLoading(false);
      }
    };
    fetchMedicines();
  }, [query]);

  const changeQty = (id, delta) => {
    setQuantities((prev) => {
      const med = medicines.find((m) => m._id === id);
      const max = med?.stockQuantity || 1;
      const newQty = Math.max(1, Math.min(max, (prev[id] || 1) + delta));
      return { ...prev, [id]: newQty };
    });
  };

  const openOrderModal = (med) => {
    setSelectedMed(med);
    setOrderSuccess("");
    setOrderError("");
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
    setOrderLoading(true);
    setOrderError("");
    setOrderSuccess("");

    try {
      const payload = {
        medicines: [
          {
            medicineId: selectedMed._id,
            quantity: quantities[selectedMed._id] || 1,
          },
        ],
        deliveryAddress: {
          street: orderForm.street,
          city: orderForm.city,
          state: orderForm.state,
          zipCode: orderForm.zipCode,
        },
        contactNumber: orderForm.contactNumber,
        paymentMethod: orderForm.paymentMethod,
      };

      await orderService.placeOrder(payload);
      setOrderSuccess("🎉 Order placed successfully! You can track it in Track Order.");
      // Refresh medicines to update stock
      const response = await medicineService.searchMedicines(query);
      const meds = response.data || [];
      setMedicines(meds);
      const qMap = {};
      meds.forEach((m) => (qMap[m._id] = 1));
      setQuantities(qMap);
    } catch (err) {
      setOrderError(err.message || "Failed to place order. Please make sure you are logged in.");
    } finally {
      setOrderLoading(false);
    }
  };

  const orderTotal =
    selectedMed
      ? (selectedMed.price * (quantities[selectedMed?._id] || 1)).toFixed(2)
      : "0";

  return (
    <div className="medicines-page">
      <h2 className="medicines-page-title">
        {query ? `Results for "${query}"` : "All Medicines"}
      </h2>
      <p className="medicines-subtitle">
        Browse and order medicines from registered pharmacies
      </p>

      {loading && <div className="loading-spinner">Loading medicines…</div>}
      {!loading && error && <div className="error-banner">{error}</div>}

      {!loading && !error && medicines.length === 0 && (
        <div className="empty-medicines">
          <div className="empty-icon">💊</div>
          <p>No medicines found{query ? ` for "${query}"` : ""}.</p>
        </div>
      )}

      {!loading && !error && medicines.length > 0 && (
        <div className="user-medicines-grid">
          {medicines.map((med) => {
            const isLowStock = med.stockQuantity <= 2;
            const outOfStock = med.stockQuantity === 0;
            return (
              <div className="user-medicine-card" key={med._id}>
                {/* Image */}
                <div className="med-card-image">
                  {med.image ? (
                    <img src={med.image} alt={med.name} />
                  ) : (
                    <span className="med-placeholder-icon">💊</span>
                  )}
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
                  </div>
                </div>

                {/* Body */}
                <div className="med-card-body">
                  <div className="med-card-name">{med.name}</div>
                  <div className="med-card-category">{med.category}</div>
                  {med.description && (
                    <div className="med-card-description">{med.description}</div>
                  )}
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

                  {/* Quantity + Order */}
                  <div className="med-card-order-row">
                    <div className="qty-controls">
                      <button
                        className="qty-btn"
                        onClick={() => changeQty(med._id, -1)}
                        disabled={outOfStock}
                      >
                        −
                      </button>
                      <span className="qty-display">{quantities[med._id] || 1}</span>
                      <button
                        className="qty-btn"
                        onClick={() => changeQty(med._id, 1)}
                        disabled={outOfStock}
                      >
                        +
                      </button>
                    </div>
                    <button
                      className="btn-add-to-order"
                      disabled={outOfStock}
                      onClick={() => openOrderModal(med)}
                    >
                      {outOfStock ? "Out of Stock" : "Order Now"}
                    </button>
                  </div>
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
                  <span>x{quantities[selectedMed._id] || 1}</span>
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
                </div>

                <button
                  type="submit"
                  className="btn-place-order"
                  disabled={orderLoading || !!orderSuccess}
                >
                  {orderLoading ? "Placing Order…" : `Confirm Order — Rs. ${orderTotal}`}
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

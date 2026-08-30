import { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useCart } from "../../context/CartContext";
import api from "../../services/api";
import medicineService from "../../services/medicine.service";
import PrescriptionUpload from "../../components/medzone/PrescriptionUpload";
import "./user-medicines.css";

const inputStyle = {
  width: "100%",
  padding: "9px 12px",
  border: "2px solid #e5e7eb",
  borderRadius: "10px",
  fontSize: "0.88rem",
  color: "#111827",
  background: "#f9fafb",
  boxSizing: "border-box",
  fontFamily: "inherit",
};

function CheckoutPage() {
  const { pharmacyId } = useParams();
  const navigate = useNavigate();
  const { carts, updateQuantity, clearCart } = useCart();
  const cart = carts[pharmacyId];

  const [address, setAddress] = useState({ street: "", city: "", state: "", zipCode: "" });
  const [contactNumber, setContactNumber] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("COD");
  const [prescriptionUrl, setPrescriptionUrl] = useState("");
  const [placingOrder, setPlacingOrder] = useState(false);
  const [stockWarning, setStockWarning] = useState("");
  const [checkingStock, setCheckingStock] = useState(true);

  // Re-verify stock on mount — a cart can sit in localStorage for a while,
  // so the server's current stock may have changed since items were added.
  useEffect(() => {
    let ignore = false;
    const verifyStock = async () => {
      if (!cart) {
        setCheckingStock(false);
        return;
      }
      setCheckingStock(true);
      try {
        const results = await Promise.all(
          cart.items.map((item) => medicineService.getMedicineById(item.medicineId).catch(() => null))
        );
        if (ignore) return;
        const warnings = [];
        results.forEach((res, idx) => {
          const fresh = res?.data;
          const item = cart.items[idx];
          if (fresh && fresh.stockQuantity < item.quantity) {
            warnings.push(`${item.name}: only ${fresh.stockQuantity} left, quantity adjusted.`);
            updateQuantity(pharmacyId, item.medicineId, Math.max(1, fresh.stockQuantity));
          }
        });
        if (warnings.length > 0) setStockWarning(warnings.join(" "));
      } finally {
        if (!ignore) setCheckingStock(false);
      }
    };
    verifyStock();
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pharmacyId]);

  if (!cart || cart.items.length === 0) {
    return (
      <div className="medicines-page">
        <div className="empty-medicines">
          <div className="empty-icon">🛒</div>
          <p>Your cart is empty.</p>
          <Link to="/medzone/pharmacies" className="meds-reset-btn">Browse Pharmacies</Link>
        </div>
      </div>
    );
  }

  const total = cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const needsPrescription = cart.items.some((i) => i.prescriptionRequired);

  const handleAddressChange = (field, value) => setAddress((prev) => ({ ...prev, [field]: value }));

  const handlePlaceOrder = async () => {
    if (!address.street.trim()) {
      alert("Please enter your delivery address.");
      return;
    }
    if (!contactNumber.trim()) {
      alert("Please enter your contact number.");
      return;
    }
    if (needsPrescription && !prescriptionUrl) {
      alert("Please upload a prescription — one or more items require it.");
      return;
    }

    const deliveryAddress = {
      street: address.street.trim(),
      city: address.city.trim(),
      state: address.state.trim(),
      zipCode: address.zipCode.trim(),
    };
    const items = cart.items.map((i) => ({ medicineId: i.medicineId, quantity: i.quantity }));

    setPlacingOrder(true);
    try {
      if (paymentMethod === "Online") {
        if (total < 150) {
          alert("Minimum Rs 150 required for online payment");
          setPlacingOrder(false);
          return;
        }
        const res = await api.post("/payments/create-checkout-session", {
          items: cart.items.map((i) => ({
            medicineId: i.medicineId,
            name: i.name,
            quantity: i.quantity,
            unitPrice: i.price,
            totalPrice: i.price * i.quantity,
          })),
          totalAmount: total,
          pharmacyId,
          successUrl: `${window.location.origin}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${window.location.origin}/payment-cancelled`,
          deliveryAddress,
          contactNumber: contactNumber.trim(),
          prescriptionUrl,
        });
        clearCart(pharmacyId);
        window.location.href = res.data.url;
        return;
      }

      await api.post("/orders/user", {
        items,
        deliveryAddress,
        contactNumber: contactNumber.trim(),
        paymentMethod: "COD",
        prescriptionUrl,
      });
      alert("Order placed!");
      clearCart(pharmacyId);
      navigate("/medzone/track-order");
    } catch (err) {
      alert(err.response?.data?.message || "Failed to place order. Please try again.");
    } finally {
      setPlacingOrder(false);
    }
  };

  return (
    <div className="medicines-page">
      <div style={{ maxWidth: "720px", margin: "24px auto", padding: "0 16px" }}>
        <Link to={`/medzone/pharmacies/${pharmacyId}`} style={{ color: "#059669", fontWeight: 600, textDecoration: "none" }}>
          ← Back to {cart.pharmacyName}
        </Link>
        <h2 style={{ margin: "16px 0" }}>Checkout — {cart.pharmacyName}</h2>

        {checkingStock && <p style={{ color: "#6b7280" }}>Checking stock…</p>}
        {stockWarning && (
          <div style={{ background: "#fef3c7", color: "#92400e", borderRadius: "10px", padding: "12px", marginBottom: "16px" }}>
            ⚠️ {stockWarning}
          </div>
        )}

        <div className="order-summary-section">
          <h4>Order Summary</h4>
          {cart.items.map((item) => (
            <div className="order-summary-item" key={item.medicineId}>
              <span>{item.name} × {item.quantity} {item.prescriptionRequired && <span className="badge-prescription" style={{ marginLeft: "6px" }}>Rx</span>}</span>
              <span>Rs. {item.price * item.quantity}</span>
            </div>
          ))}
          <div className="order-total-row">
            <span>Total</span>
            <span>Rs. {total}</span>
          </div>
        </div>

        <div className="modal-form-group">
          <label>Delivery Address *</label>
          <input placeholder="Street address" value={address.street} onChange={(e) => handleAddressChange("street", e.target.value)} style={{ ...inputStyle, marginBottom: "8px" }} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            <input placeholder="City" value={address.city} onChange={(e) => handleAddressChange("city", e.target.value)} style={inputStyle} />
            <input placeholder="State/Province" value={address.state} onChange={(e) => handleAddressChange("state", e.target.value)} style={inputStyle} />
          </div>
          <input placeholder="Zip/Postal code" value={address.zipCode} onChange={(e) => handleAddressChange("zipCode", e.target.value)} style={{ ...inputStyle, marginTop: "8px" }} />
        </div>

        <div className="modal-form-group">
          <label>Contact Number *</label>
          <input type="tel" placeholder="03XX-XXXXXXX" value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} style={inputStyle} />
        </div>

        <div className="modal-form-group">
          <label>Payment Method</label>
          <div style={{ display: "flex", gap: "10px" }}>
            <button
              type="button"
              onClick={() => setPaymentMethod("COD")}
              style={{
                flex: 1, padding: "12px 10px", borderRadius: "10px", cursor: "pointer", fontWeight: 600,
                border: paymentMethod === "COD" ? "2px solid #10b981" : "2px solid #e5e7eb",
                background: paymentMethod === "COD" ? "#ecfdf5" : "#f9fafb",
                color: paymentMethod === "COD" ? "#059669" : "#6b7280",
              }}
            >
              💵 Cash on Delivery
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod("Online")}
              style={{
                flex: 1, padding: "12px 10px", borderRadius: "10px", cursor: "pointer", fontWeight: 600,
                border: paymentMethod === "Online" ? "2px solid #10b981" : "2px solid #e5e7eb",
                background: paymentMethod === "Online" ? "#ecfdf5" : "#f9fafb",
                color: paymentMethod === "Online" ? "#059669" : "#6b7280",
              }}
            >
              💳 Pay Online
            </button>
          </div>
          {paymentMethod === "Online" && total < 150 && (
            <p style={{ color: "#dc2626", fontSize: "13px", marginTop: "8px" }}>
              Minimum Rs 150 required for online payment
            </p>
          )}
        </div>

        {needsPrescription && (
          <PrescriptionUpload prescriptionUrl={prescriptionUrl} onChange={setPrescriptionUrl} />
        )}

        <button
          className="btn-place-order"
          onClick={handlePlaceOrder}
          disabled={placingOrder || checkingStock || (needsPrescription && !prescriptionUrl)}
          style={{ marginTop: "16px" }}
        >
          {placingOrder ? "Placing Order…" : `Place Order — Rs. ${total}`}
        </button>
      </div>
    </div>
  );
}

export default CheckoutPage;

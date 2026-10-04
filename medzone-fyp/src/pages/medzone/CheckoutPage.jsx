import { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useCart } from "../../context/CartContext";
import api from "../../services/api";
import medicineService from "../../services/medicine.service";
import pharmacyService from "../../services/pharmacy.service";
import PrescriptionUpload from "../../components/medzone/PrescriptionUpload";
import { PROVINCES, citiesFor, OTHER_CITY } from "../../utils/pakistanLocations";
import { showToast } from "../../utils/toastStore";
import { MIN_ORDER_MESSAGE, belowDeliveryMinimum } from "../../utils/orderMinimum";
import useControlledCart from "../../utils/useControlledCart";
import ControlledDrugNotice from "../../components/ControlledDrugNotice";
import "./user-medicines.css";

// One cart line's cost and its human description, both derived from the
// unit it was actually added in rather than `price * quantity` (base units)
// — a Box isn't guaranteed to be exactly N times the base unit's price.
const lineCost = (i) => {
  if (i.unitName === undefined) {
    return (i.price || 0) * i.quantity; // an item restored from older storage
  }
  const level = (i.packLevels || []).find((l) => l.unitName === i.unitName);
  return Math.round((i.unitQuantity || 0) * (level?.price || 0) * 100) / 100;
};

const lineLabel = (i) => {
  if (i.unitName === undefined) return `× ${i.quantity}`;
  return `× ${i.unitQuantity} ${i.unitName}${i.unitQuantity === 1 ? '' : 's'}`;
};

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

// Flat delivery fee charged on every delivery order, mirroring
// backend/utils/riderPay.js's DELIVERY_FEE — kept in sync manually since the
// two runtimes can't share a module. Pickup orders never carry this fee: the
// customer collects in person, no rider is ever assigned.
const DELIVERY_FEE = 100;

// Shared by the Delivery/Pickup toggle — mirrors the payment-method buttons below.
const fulfillmentBtnStyle = {
  flex: 1,
  padding: "12px 10px",
  borderRadius: "10px",
  cursor: "pointer",
  fontWeight: 600,
};
const fulfillmentActiveStyle = {
  border: "2px solid #10b981",
  background: "#ecfdf5",
  color: "#059669",
};
const fulfillmentIdleStyle = {
  border: "2px solid #e5e7eb",
  background: "#f9fafb",
  color: "#6b7280",
};

function CheckoutPage() {
  const { pharmacyId } = useParams();
  const navigate = useNavigate();
  const { carts, updateQuantity, clearCart } = useCart();
  const cart = carts[pharmacyId];

  const [fulfillment, setFulfillment] = useState("delivery"); // "delivery" | "pickup"
  const [pharmacy, setPharmacy] = useState(null);
  const [address, setAddress] = useState({ street: "", city: "", state: "", zipCode: "" });
  // Whether the city field is showing the free-text "Other" fallback rather
  // than the province's dropdown of major cities.
  const [cityIsOther, setCityIsOther] = useState(false);
  const [contactNumber, setContactNumber] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("COD");
  const [prescriptionUrl, setPrescriptionUrl] = useState("");
  const [placingOrder, setPlacingOrder] = useState(false);
  const [stockWarning, setStockWarning] = useState("");
  const [checkingStock, setCheckingStock] = useState(true);
  // Controlled substances cannot be bought online. Any in the cart (e.g. flagged
  // after they were added) are shown as such and block checkout until removed.
  const controlledIds = useControlledCart(cart?.items || []);
  const hasControlled = controlledIds.size > 0;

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

  // Pickup needs the pharmacy's counter address, which the cart doesn't carry
  // (it only stores pharmacyName). A failed lookup is non-fatal — the card falls
  // back to the cart's name, and the address stored on the order is resolved
  // server-side regardless.
  useEffect(() => {
    let ignore = false;
    pharmacyService
      .getPharmacyById(pharmacyId)
      .then((res) => {
        if (!ignore) setPharmacy(res?.data || null);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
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

  const total = Math.round(cart.items.reduce((sum, i) => sum + lineCost(i), 0) * 100) / 100;
  const needsPrescription = cart.items.some((i) => i.prescriptionRequired);

  const handleAddressChange = (field, value) => setAddress((prev) => ({ ...prev, [field]: value }));

  // Changing province invalidates whatever city was picked for the old one.
  const handleProvinceChange = (province) => {
    setCityIsOther(false);
    setAddress((prev) => ({ ...prev, state: province, city: "" }));
  };

  const handleCityChange = (value) => {
    if (value === OTHER_CITY) {
      setCityIsOther(true);
      handleAddressChange("city", "");
    } else {
      setCityIsOther(false);
      handleAddressChange("city", value);
    }
  };

  const isPickup = fulfillment === "pickup";
  const deliveryFee = isPickup ? 0 : DELIVERY_FEE;
  const grandTotal = total + deliveryFee;

  const handlePlaceOrder = async () => {
    if (hasControlled) {
      showToast({ title: "Remove controlled substances from your cart to proceed. These must be purchased in person.", variant: "warning" });
      return;
    }
    if (!isPickup && !address.state.trim()) {
      showToast({ title: "Please select your province.", variant: "warning" });
      return;
    }
    if (!isPickup && !address.city.trim()) {
      showToast({ title: cityIsOther ? "Please enter your city." : "Please select your city.", variant: "warning" });
      return;
    }
    if (!isPickup && !address.street.trim()) {
      showToast({ title: "Please enter your delivery address.", variant: "warning" });
      return;
    }
    if (!contactNumber.trim()) {
      showToast({ title: "Please enter your contact number.", variant: "warning" });
      return;
    }
    if (needsPrescription && !prescriptionUrl) {
      showToast({ title: "Please upload a prescription — one or more items require it.", variant: "warning" });
      return;
    }
    // Delivery minimum — on the medicine subtotal only (the delivery fee is not
    // counted), whatever the payment method. Pickup has no minimum.
    if (!isPickup && belowDeliveryMinimum(total)) {
      showToast({ title: MIN_ORDER_MESSAGE, variant: "warning" });
      return;
    }

    // A pickup order has no delivery address — the counter address is resolved
    // server-side from the pharmacy at creation time.
    const deliveryAddress = isPickup
      ? undefined
      : {
          street: address.street.trim(),
          city: address.city.trim(),
          state: address.state.trim(),
          zipCode: address.zipCode.trim(),
        };
    const orderType = isPickup ? "pickup" : "online";
    const items = cart.items.map((i) => ({
      medicineId: i.medicineId,
      units: [{ unitName: i.unitName, quantity: i.unitQuantity }],
    }));

    setPlacingOrder(true);
    try {
      if (paymentMethod === "Online") {
        const res = await api.post("/payments/create-checkout-session", {
          items: cart.items.map((i) => ({
            medicineId: i.medicineId,
            name: i.name,
            units: [{ unitName: i.unitName, quantity: i.unitQuantity }],
            unitPrice: i.quantity > 0 ? Math.round((lineCost(i) / i.quantity) * 100) / 100 : 0,
            totalPrice: lineCost(i),
          })),
          totalAmount: total,
          pharmacyId,
          successUrl: `${window.location.origin}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${window.location.origin}/payment-cancelled`,
          orderType,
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
        orderType,
        deliveryAddress,
        contactNumber: contactNumber.trim(),
        paymentMethod: "COD",
        prescriptionUrl,
      });
      showToast({
        title: isPickup ? "Pickup order placed!" : "Order placed!",
        message: isPickup ? "We'll notify you when it's ready." : "",
        variant: "success",
      });
      clearCart(pharmacyId);
      navigate("/medzone/track-order");
    } catch (err) {
      showToast({ title: err.response?.data?.message || "Failed to place order. Please try again.", variant: "warning" });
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
              <span>{item.name} {lineLabel(item)} {item.prescriptionRequired && <span className="badge-prescription" style={{ marginLeft: "6px" }}>Rx</span>}</span>
              <span>Rs. {lineCost(item)}</span>
            </div>
          ))}
          {cart.items.filter((i) => controlledIds.has(i.medicineId)).map((item) => (
            <div key={`cd-${item.medicineId}`} style={{ margin: "8px 0" }}>
              <div style={{ fontWeight: 600, fontSize: "0.85rem", marginBottom: "4px" }}>{item.name}</div>
              <ControlledDrugNotice compact />
            </div>
          ))}
          {!isPickup && (
            <div className="order-summary-item">
              <span>Delivery Fee</span>
              <span>Rs. {deliveryFee}</span>
            </div>
          )}
          <div className="order-total-row">
            <span>Total</span>
            <span>Rs. {grandTotal}</span>
          </div>
        </div>

        <div className="modal-form-group">
          <label>How would you like to receive your order?</label>
          <div style={{ display: "flex", gap: "10px" }} role="radiogroup" aria-label="Fulfillment method">
            <button
              type="button"
              role="radio"
              aria-checked={!isPickup}
              onClick={() => setFulfillment("delivery")}
              style={{ ...fulfillmentBtnStyle, ...(isPickup ? fulfillmentIdleStyle : fulfillmentActiveStyle) }}
            >
              🚚 Delivery
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isPickup}
              onClick={() => setFulfillment("pickup")}
              style={{ ...fulfillmentBtnStyle, ...(isPickup ? fulfillmentActiveStyle : fulfillmentIdleStyle) }}
            >
              🏪 Pickup
            </button>
          </div>
        </div>

        {isPickup ? (
          <div className="modal-form-group">
            <div style={{ background: "#fffbeb", border: "2px solid #fcd34d", borderRadius: "12px", padding: "14px" }}>
              <div style={{ fontWeight: 700, color: "#92400e", marginBottom: "6px" }}>
                🏪 Collect from: {pharmacy?.branchName || pharmacy?.pharmacyName || cart.pharmacyName}
              </div>
              {pharmacy?.address && (
                <div style={{ color: "#78350f", fontSize: "0.88rem" }}>{pharmacy.address}</div>
              )}
              {pharmacy?.phone && (
                <div style={{ color: "#78350f", fontSize: "0.88rem", marginTop: "2px" }}>📞 {pharmacy.phone}</div>
              )}
              {pharmacy?.openingTime && pharmacy?.closingTime && (
                <div style={{ color: "#78350f", fontSize: "0.88rem", marginTop: "2px" }}>
                  🕐 {pharmacy.openingTime} – {pharmacy.closingTime}
                </div>
              )}
              <div style={{ color: "#92400e", fontSize: "0.83rem", marginTop: "10px", lineHeight: 1.5 }}>
                Your order will be prepared for pickup. You'll receive a notification when it's ready.
              </div>
            </div>
          </div>
        ) : (
          <div className="modal-form-group">
            <label>Province *</label>
            <select
              value={address.state}
              onChange={(e) => handleProvinceChange(e.target.value)}
              style={{ ...inputStyle, marginBottom: "8px" }}
            >
              <option value="">Select province…</option>
              {PROVINCES.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>

            <label>City *</label>
            {cityIsOther ? (
              <input
                placeholder="Enter your city"
                value={address.city}
                onChange={(e) => handleAddressChange("city", e.target.value)}
                style={{ ...inputStyle, marginBottom: "8px" }}
                autoFocus
              />
            ) : (
              <select
                value={address.city}
                onChange={(e) => handleCityChange(e.target.value)}
                disabled={!address.state}
                style={{ ...inputStyle, marginBottom: "8px" }}
              >
                <option value="">{address.state ? "Select city…" : "Select a province first"}</option>
                {citiesFor(address.state).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}

            <label>Delivery Address *</label>
            <input placeholder="Street address" value={address.street} onChange={(e) => handleAddressChange("street", e.target.value)} style={inputStyle} />
          </div>
        )}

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
              {isPickup ? "💵 Pay at Counter" : "💵 Cash on Delivery"}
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
          {!isPickup && belowDeliveryMinimum(total) && (
            <p style={{ color: "#dc2626", fontSize: "13px", marginTop: "8px" }}>
              {MIN_ORDER_MESSAGE}
            </p>
          )}
        </div>

        {needsPrescription && (
          <PrescriptionUpload prescriptionUrl={prescriptionUrl} onChange={setPrescriptionUrl} />
        )}

        {hasControlled && (
          <p style={{ color: "#78350f", background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", marginTop: "12px", marginBottom: 0 }} role="alert">
            Remove controlled substances from your cart to proceed. These must be purchased in person.
          </p>
        )}

        <button
          className="btn-place-order"
          onClick={handlePlaceOrder}
          disabled={placingOrder || checkingStock || hasControlled || (needsPrescription && !prescriptionUrl)}
          style={{ marginTop: "16px" }}
        >
          {placingOrder ? "Placing Order…" : `Place Order — Rs. ${grandTotal}`}
        </button>
      </div>
    </div>
  );
}

export default CheckoutPage;

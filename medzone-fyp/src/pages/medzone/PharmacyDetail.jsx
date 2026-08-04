import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import pharmacyService from "../../services/pharmacy.service";
import orderService from "../../services/order.service";
import "./user-pharmacies.css";
import "./user-medicines.css";
import "./auth-guard.css";

function PharmacyDetail() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { isAuthenticated } = useAuth();

    // Resolve backend-relative image paths to full URLs
    const getMediaUrl = (url) => {
        if (!url) return '';
        if (url.startsWith('http://') || url.startsWith('https://')) return url;
        return `http://localhost:5000${url}`;
    };

    const [pharmacy, setPharmacy] = useState(null);
    const [medicines, setMedicines] = useState([]);
    const [quantities, setQuantities] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [activeTab, setActiveTab] = useState("all"); // "all", "regular", "emergency"

    // Order modal
    const [showModal, setShowModal] = useState(false);
    const [selectedMed, setSelectedMed] = useState(null);
    const [orderForm, setOrderForm] = useState({
        street: "", city: "", state: "", zipCode: "", contactNumber: "", paymentMethod: "COD",
    });
    const [orderLoading, setOrderLoading] = useState(false);
    const [orderSuccess, setOrderSuccess] = useState("");
    const [orderError, setOrderError] = useState("");

    // Guest auth-guard modal
    const [showAuthGuard, setShowAuthGuard] = useState(false);

    useEffect(() => {
        const fetchData = async () => {
            try {
                setLoading(true);
                const response = await pharmacyService.getPharmacyMedicines(id);
                setPharmacy(response.pharmacy);
                // Include ALL medicines (both regular and emergency) from this pharmacy
                const meds = response.data || [];
                setMedicines(meds);
                const qMap = {};
                meds.forEach((m) => (qMap[m._id] = 1));
                setQuantities(qMap);
            } catch (err) {
                setError("Failed to load pharmacy data.");
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [id]);

    const changeQty = (medId, delta) => {
        setQuantities((prev) => {
            const med = medicines.find((m) => m._id === medId);
            const max = med?.stockQuantity || 1;
            return { ...prev, [medId]: Math.max(1, Math.min(max, (prev[medId] || 1) + delta)) };
        });
    };

    const openOrderModal = (med) => {
        if (!isAuthenticated) {
            setShowAuthGuard(true);
            return;
        }
        setSelectedMed(med);
        setOrderSuccess("");
        setOrderError("");
        setShowModal(true);
    };

    const handlePlaceOrder = async (e) => {
        e.preventDefault();
        setOrderLoading(true);
        setOrderError("");
        setOrderSuccess("");
        try {
            await orderService.placeOrder({
                medicines: [{ medicineId: selectedMed._id, quantity: quantities[selectedMed._id] || 1 }],
                deliveryAddress: { street: orderForm.street, city: orderForm.city, state: orderForm.state, zipCode: orderForm.zipCode },
                contactNumber: orderForm.contactNumber,
                paymentMethod: orderForm.paymentMethod,
            });
            setOrderSuccess("🎉 Order placed! Track it in the Track Order section.");
            const response = await pharmacyService.getPharmacyMedicines(id);
            const meds = response.data || [];
            setMedicines(meds);
            const qMap = {};
            meds.forEach((m) => (qMap[m._id] = 1));
            setQuantities(qMap);
        } catch (err) {
            setOrderError(err.message || "Failed to place order. Please log in first.");
        } finally {
            setOrderLoading(false);
        }
    };

    const orderTotal = selectedMed
        ? (selectedMed.price * (quantities[selectedMed._id] || 1)).toFixed(2)
        : "0";

    // Filter medicines based on active tab
    const regularMeds = medicines.filter((m) => !m.isEmergency);
    const emergencyMeds = medicines.filter((m) => m.isEmergency);
    const displayedMeds =
        activeTab === "regular" ? regularMeds :
            activeTab === "emergency" ? emergencyMeds :
                medicines;

    if (loading)
        return <div className="pharmacy-detail-page"><div className="pharmacies-loading">Loading…</div></div>;

    if (error)
        return <div className="pharmacy-detail-page"><div style={{ color: "#dc2626" }}>{error}</div></div>;

    return (
        <div className="pharmacy-detail-page">

            {/* Auth Guard Modal (guests) */}
            {showAuthGuard && (
                <div className="auth-guard-overlay" onClick={() => setShowAuthGuard(false)}>
                    <div className="auth-guard-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="auth-guard-icon">🔐</div>
                        <h3 className="auth-guard-title">Login Required</h3>
                        <p className="auth-guard-desc">
                            You need to be logged in to place an order. Sign in to your
                            account or create a new one — it only takes a minute!
                        </p>
                        <div className="auth-guard-actions">
                            <button className="auth-guard-btn-primary" onClick={() => navigate("/login")}>Login</button>
                            <button className="auth-guard-btn-secondary" onClick={() => navigate("/signup")}>Sign Up</button>
                        </div>
                        <button className="auth-guard-close" onClick={() => setShowAuthGuard(false)}>✕</button>
                    </div>
                </div>
            )}
            <button className="back-btn" onClick={() => navigate("/medzone/pharmacies")}>
                ← Back to Pharmacies
            </button>

            {/* Pharmacy Header */}
            <div className="pharmacy-detail-header">
                <div className="pharmacy-detail-icon">🏥</div>
                <div className="pharmacy-detail-info">
                    <h2>{pharmacy?.pharmacyName}</h2>
                    <p>Owner: {pharmacy?.name} &nbsp;|&nbsp; License: {pharmacy?.licenseNumber}</p>
                </div>
            </div>

            {/* Medicine Type Tabs */}
            <div className="pharmacy-detail-tabs">
                <button
                    className={`pharmacy-tab-btn${activeTab === "all" ? " active" : ""}`}
                    onClick={() => setActiveTab("all")}
                >
                    💊 All ({medicines.length})
                </button>
                <button
                    className={`pharmacy-tab-btn${activeTab === "regular" ? " active" : ""}`}
                    onClick={() => setActiveTab("regular")}
                >
                    🟢 Regular ({regularMeds.length})
                </button>
                <button
                    className={`pharmacy-tab-btn pharmacy-tab-emergency${activeTab === "emergency" ? " active" : ""}`}
                    onClick={() => setActiveTab("emergency")}
                >
                    🚨 Emergency ({emergencyMeds.length})
                </button>
            </div>

            {/* Emergency notice banner */}
            {activeTab === "emergency" && emergencyMeds.length > 0 && (
                <div className="pharmacy-emergency-notice">
                    ⚠️ Emergency medicines require urgent attention. Please consult a doctor before ordering.
                </div>
            )}

            {displayedMeds.length === 0 ? (
                <div className="empty-medicines">
                    <div className="empty-icon">{activeTab === "emergency" ? "🚨" : "💊"}</div>
                    <p>
                        {activeTab === "emergency"
                            ? "This pharmacy has no emergency medicines listed."
                            : "No medicines available from this pharmacy yet."}
                    </p>
                </div>
            ) : (
                <div className="user-medicines-grid">
                    {displayedMeds.map((med) => {
                        const isLowStock = med.stockQuantity <= 2;
                        const outOfStock = med.stockQuantity === 0;
                        return (
                            <div
                                className={`user-medicine-card${med.isEmergency ? " emergency-medicine-card" : ""}`}
                                key={med._id}
                            >
                                <div className="med-card-image">
                                    {med.image ? <img src={getMediaUrl(med.image)} alt={med.name} /> : <span className="med-placeholder-icon">{med.isEmergency ? "🚨" : "💊"}</span>}
                                    <div className="med-badges">
                                        {med.isEmergency && <span className="badge-emergency">🚨 Emergency</span>}
                                        {isLowStock && !outOfStock && <span className="badge-low-stock">Low Stock</span>}
                                        {outOfStock && <span className="badge-low-stock">Out of Stock</span>}
                                        {med.prescriptionRequired && <span className="badge-prescription">Rx Required</span>}
                                    </div>
                                </div>
                                <div className="med-card-body">
                                    <div className="med-card-name">{med.name}</div>
                                    <div className="med-card-category">{med.category}</div>
                                    {med.description && <div className="med-card-description">{med.description}</div>}
                                    <div className="med-card-meta">
                                        <span className="med-card-price">Rs. {med.price}</span>
                                        <span className={`med-card-stock${isLowStock ? " low" : ""}`}>
                                            {outOfStock ? "Out of stock" : `${med.stockQuantity} in stock`}
                                        </span>
                                    </div>
                                    <div className="med-card-order-row">
                                        <div className="qty-controls">
                                            <button className="qty-btn" onClick={() => changeQty(med._id, -1)} disabled={outOfStock}>−</button>
                                            <span className="qty-display">{quantities[med._id] || 1}</span>
                                            <button className="qty-btn" onClick={() => changeQty(med._id, 1)} disabled={outOfStock}>+</button>
                                        </div>
                                        <button className="btn-add-to-order" disabled={outOfStock} onClick={() => openOrderModal(med)}>
                                            {outOfStock ? "Out of Stock" : "Order Now"}
                                        </button>
                                    </div>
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
                            <h3>Place Order</h3>
                            <button className="modal-close-btn" onClick={() => setShowModal(false)}>✕</button>
                        </div>
                        <div className="order-modal-body">
                            {orderSuccess && <div className="order-success-msg">{orderSuccess}</div>}
                            {orderError && <div className="order-error-msg">{orderError}</div>}
                            <div className="order-summary-section">
                                <h4>Order Summary</h4>
                                <div className="order-summary-item"><span>{selectedMed.name}</span><span>x{quantities[selectedMed._id] || 1}</span></div>
                                <div className="order-summary-item"><span>Unit Price</span><span>Rs. {selectedMed.price}</span></div>
                                <div className="order-total-row"><span>Total</span><span>Rs. {orderTotal}</span></div>
                            </div>
                            <form onSubmit={handlePlaceOrder}>
                                <div className="modal-form-group">
                                    <label>Street Address *</label>
                                    <input name="street" required placeholder="e.g. 123 Main Street" value={orderForm.street} onChange={(e) => setOrderForm(p => ({ ...p, [e.target.name]: e.target.value }))} />
                                </div>
                                <div className="form-row-2">
                                    <div className="modal-form-group">
                                        <label>City *</label>
                                        <input name="city" required placeholder="City" value={orderForm.city} onChange={(e) => setOrderForm(p => ({ ...p, [e.target.name]: e.target.value }))} />
                                    </div>
                                    <div className="modal-form-group">
                                        <label>State</label>
                                        <input name="state" placeholder="State" value={orderForm.state} onChange={(e) => setOrderForm(p => ({ ...p, [e.target.name]: e.target.value }))} />
                                    </div>
                                </div>
                                <div className="form-row-2">
                                    <div className="modal-form-group">
                                        <label>ZIP Code</label>
                                        <input name="zipCode" placeholder="ZIP" value={orderForm.zipCode} onChange={(e) => setOrderForm(p => ({ ...p, [e.target.name]: e.target.value }))} />
                                    </div>
                                    <div className="modal-form-group">
                                        <label>Contact Number *</label>
                                        <input name="contactNumber" required placeholder="03XX-XXXXXXX" value={orderForm.contactNumber} onChange={(e) => setOrderForm(p => ({ ...p, [e.target.name]: e.target.value }))} />
                                    </div>
                                </div>
                                <div className="modal-form-group">
                                    <label>Payment Method</label>
                                    <div className="payment-options">
                                        <div className="payment-option">
                                            <input type="radio" id="cod2" name="paymentMethod" value="COD" checked={orderForm.paymentMethod === "COD"} onChange={(e) => setOrderForm(p => ({ ...p, paymentMethod: e.target.value }))} />
                                            <label htmlFor="cod2"><span className="pay-icon">💵</span>Cash on Delivery</label>
                                        </div>
                                        <div className="payment-option">
                                            <input type="radio" id="online2" name="paymentMethod" value="Online" checked={orderForm.paymentMethod === "Online"} onChange={(e) => setOrderForm(p => ({ ...p, paymentMethod: e.target.value }))} />
                                            <label htmlFor="online2"><span className="pay-icon">💳</span>Pay Online</label>
                                        </div>
                                    </div>
                                </div>
                                <button type="submit" className="btn-place-order" disabled={orderLoading || !!orderSuccess}>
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

export default PharmacyDetail;

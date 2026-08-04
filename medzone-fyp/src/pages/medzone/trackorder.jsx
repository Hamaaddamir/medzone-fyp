import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import orderService from "../../services/order.service";
import "./user-trackorder.css";

const STATUS_STEPS = ["Pending", "Confirmed", "Dispatched", "Delivered"];
const STEP_ICONS = { Pending: "🕐", Confirmed: "✅", Dispatched: "🚚", Delivered: "📦", Rejected: "❌" };

function getStepClass(step, orderStatus) {
  if (orderStatus === "Rejected") {
    return step === "Pending" ? "rejected" : "";
  }
  const currentIdx = STATUS_STEPS.indexOf(orderStatus);
  const stepIdx = STATUS_STEPS.indexOf(step);
  if (stepIdx < currentIdx) return "completed";
  if (stepIdx === currentIdx) return "current";
  return "";
}

function getProgressWidth(orderStatus) {
  if (orderStatus === "Rejected") return "0%";
  const idx = STATUS_STEPS.indexOf(orderStatus);
  if (idx <= 0) return "0%";
  const pct = (idx / (STATUS_STEPS.length - 1)) * 100;
  return `${pct}%`;
}

function getPaymentBadge(status) {
  const map = { Paid: "payment-paid", COD: "payment-cod", Pending: "payment-pending" };
  return map[status] || "";
}

function getStatusBadge(status) {
  const map = {
    Pending: "status-pending",
    Confirmed: "status-confirmed",
    Dispatched: "status-dispatched",
    Delivered: "status-delivered",
    Rejected: "status-rejected",
  };
  return map[status] || "";
}

function TrackOrder() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchOrders = async () => {
      try {
        setLoading(true);
        const response = await orderService.getMyOrders();
        setOrders(response.data || []);
      } catch (err) {
        setError(err.message || "Please log in to view your orders.");
      } finally {
        setLoading(false);
      }
    };
    fetchOrders();
  }, []);

  return (
    <div className="trackorder-page">
      <h2 className="trackorder-page-title">Track My Orders</h2>
      <p className="trackorder-subtitle">
        Monitor your order status in real-time
      </p>

      {loading && <div className="trackorder-loading">Loading your orders…</div>}

      {!loading && error && (
        <div className="login-prompt">
          <div className="prompt-icon">🔐</div>
          <p>{error}</p>
          <Link to="/login" className="btn-login-link">Log In to View Orders</Link>
        </div>
      )}

      {!loading && !error && orders.length === 0 && (
        <div className="no-orders">
          <div className="no-orders-icon">📦</div>
          <p>You haven't placed any orders yet.</p>
        </div>
      )}

      {!loading && !error && orders.length > 0 && (
        <div className="orders-stack">
          {orders.map((order) => {
            const isRejected = order.orderStatus === "Rejected";
            return (
              <div className="track-order-card" key={order._id}>
                {/* Header */}
                <div className="track-order-card-header">
                  <div>
                    <div className="track-order-id">Order #{order.orderId}</div>
                    <div className="track-order-date">
                      {new Date(order.createdAt).toLocaleDateString("en-PK", {
                        year: "numeric", month: "long", day: "numeric"
                      })}
                    </div>
                  </div>
                  <div className="track-order-card-badges">
                    <span className={`badge ${getStatusBadge(order.orderStatus)}`}>
                      {order.orderStatus}
                    </span>
                    <span className={`badge ${getPaymentBadge(order.paymentStatus)}`}>
                      {order.paymentStatus}
                    </span>
                  </div>
                </div>

                {/* Timeline */}
                <div className="order-timeline">
                  <div className="timeline-steps">
                    {/* Progress fill bar */}
                    <div
                      className="timeline-progress"
                      style={{ width: getProgressWidth(order.orderStatus) }}
                    />
                    {isRejected ? (
                      <div className="timeline-step rejected">
                        <div className="timeline-dot">❌</div>
                        <div className="timeline-label">Rejected</div>
                      </div>
                    ) : (
                      STATUS_STEPS.map((step) => (
                        <div
                          className={`timeline-step ${getStepClass(step, order.orderStatus)}`}
                          key={step}
                        >
                          <div className="timeline-dot">
                            {getStepClass(step, order.orderStatus) === "completed"
                              ? "✓"
                              : STEP_ICONS[step]}
                          </div>
                          <div className="timeline-label">{step}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Order Details grid */}
                <div className="track-order-details">
                  <div className="track-detail-group">
                    <h4>Order Info</h4>
                    <div className="track-detail-row">
                      <span className="label">Pharmacy</span>
                      <span>{order.pharmacistId?.pharmacyName || "—"}</span>
                    </div>
                    <div className="track-detail-row">
                      <span className="label">Contact</span>
                      <span>{order.contactNumber || "—"}</span>
                    </div>
                    <div className="track-detail-row">
                      <span className="label">Total</span>
                      <span className="track-total">Rs. {order.totalAmount}</span>
                    </div>
                  </div>

                  {/* Medicines */}
                  <div className="track-detail-group">
                    <h4>Medicines</h4>
                    {order.medicines.map((med, i) => (
                      <div className="track-med-item" key={i}>
                        <span className="track-med-name">{med.name}</span>
                        <span className="track-med-qty">x{med.quantity}</span>
                        <span className="track-med-price">Rs. {med.price * med.quantity}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Delivery Address */}
                {order.deliveryAddress?.street && (
                  <div className="track-address">
                    <h4>Delivery Address</h4>
                    <p>
                      {order.deliveryAddress.street}
                      {order.deliveryAddress.city ? `, ${order.deliveryAddress.city}` : ""}
                      {order.deliveryAddress.state ? `, ${order.deliveryAddress.state}` : ""}
                      {order.deliveryAddress.zipCode ? ` - ${order.deliveryAddress.zipCode}` : ""}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default TrackOrder;
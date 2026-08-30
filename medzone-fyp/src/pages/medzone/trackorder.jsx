import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import orderService from "../../services/order.service";
import { useSocket } from "../../context/SocketContext";
import { mediaUrl } from "../../services/api";
import { getOrderItems } from "../../utils/orderItems";
import "./user-trackorder.css";

const STATUS_STEPS = ["Pending", "Confirmed", "Assigned", "Preparing", "Ready", "Dispatched", "Delivered"];
const STEP_ICONS = {
  Pending: "🕐",
  Confirmed: "✅",
  Assigned: "🧑‍💼",
  Preparing: "📦",
  Ready: "🛍️",
  Dispatched: "🚚",
  Delivered: "📬",
  Rejected: "❌",
};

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
    Assigned: "status-assigned",
    Preparing: "status-preparing",
    Ready: "status-ready",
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
  const [toast, setToast] = useState("");
  const { orderUpdateFlag } = useSocket();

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

  // Refetch orders when a real-time order update arrives
  useEffect(() => {
    if (orderUpdateFlag) {
      const fetchOrders = async () => {
        try {
          const response = await orderService.getMyOrders();
          setOrders(response.data || []);
          setError("");
        } catch (err) {
          setError(err.message || "Please log in to view your orders.");
        }
      };
      fetchOrders();
      setToast("Order status updated in real-time");
      const timer = setTimeout(() => setToast(""), 4000);
      return () => clearTimeout(timer);
    }
  }, [orderUpdateFlag]);

  return (
    <div className="trackorder-page">
      <h2 className="trackorder-page-title">Track My Orders</h2>
      <p className="trackorder-subtitle">
        Monitor your order status in real-time
      </p>

      {toast && (
        <div className="trackorder-toast">
          <span className="toast-icon">🔔</span>
          <span>{toast}</span>
        </div>
      )}

      {loading && (
        <div className="skeleton-list">
          {[1, 2].map((i) => (
            <div className="skeleton-card" key={i}>
              <div className="skeleton-line medium"></div>
              <div className="skeleton-line short"></div>
              <div className="skeleton-line long"></div>
            </div>
          ))}
        </div>
      )}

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
                    {getOrderItems(order).map((item, i) => (
                      <div className="track-med-item" key={item.medicineId || i}>
                        <span className="track-med-name">
                          {item.name}
                          {item.requiresPrescription && (
                            <span style={{ color: "#dc2626", marginLeft: "6px", fontWeight: 700 }}>Rx</span>
                          )}
                        </span>
                        <span className="track-med-qty">x{item.quantity}</span>
                        <span className="track-med-price">Rs. {item.unitPrice * item.quantity}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Prescription */}
                {order.hasPrescription && (
                  <div className="track-address">
                    <h4>Prescription</h4>
                    <p>
                      ✅ Prescription uploaded
                      {order.prescriptionUrl && (
                        <>
                          {" — "}
                          <a href={mediaUrl(order.prescriptionUrl)} target="_blank" rel="noopener noreferrer">
                            View
                          </a>
                        </>
                      )}
                    </p>
                  </div>
                )}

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
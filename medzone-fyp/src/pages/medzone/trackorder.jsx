import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import orderService from "../../services/order.service";
import { useSocket } from "../../context/SocketContext";
import { mediaUrl } from "../../services/api";
import { getOrderItems } from "../../utils/orderItems";
import DeliveryOtpCard from "../../components/rider/DeliveryOtpCard";
import RiderReviewPrompt from "../../components/rider/RiderReviewPrompt";
import OrderChatPanel from "../../components/chat/OrderChatPanel";
import "./user-trackorder.css";

// The rider is reachable exactly while they hold the order. Matches
// LIVE_ORDER_STATUSES on the server, so the button is never offered for a thread
// the backend would refuse.
const CHATTABLE = ["Ready", "Dispatched"];

// `riderId` arrives populated from GET /orders/user/my, but be tolerant of a bare
// id: String() on a populated object yields "[object Object]".
const idOf = (ref) => (ref && typeof ref === "object" ? ref._id : ref);

// 5 steps, not 7: "Order Placed" (Pending) is dropped — nothing highlights
// until the order is actually Confirmed — and Preparing/Ready collapse into
// one "Being Prepared" step. The cashier and manager UIs (MyOrders.jsx,
// PharmacistUI/Orders.jsx) keep Preparing/Ready distinct on purpose, since
// they act on that difference; only this read-only customer view merges it.
const STATUS_STEPS = ["Confirmed", "Assigned", "Preparing", "Dispatched", "Delivered"];
// A pickup order never gets dispatched — it waits at the counter instead.
// 'Assigned' is a real pickup status but not a step the customer cares about,
// so it is folded into "Confirmed" by stepStatusFor below. Same "Order
// Placed" drop as the delivery steps, for consistency.
const PICKUP_STEPS = ["Confirmed", "Preparing", "ready_for_pickup", "picked_up"];

const STEP_ICONS = {
  Pending: "🕐",
  Confirmed: "✅",
  Assigned: "🧑‍💼",
  Preparing: "📦",
  Dispatched: "🚚",
  Delivered: "📬",
  Rejected: "❌",
  ready_for_pickup: "🏪",
  picked_up: "🎉",
};

// Raw status → what the customer reads. Anything not listed shows as-is.
// 'Dispatched' is relabelled rather than replaced with a new stored status: the
// rider system already treats it as "on the road" everywhere (transitions, the
// OTP gate, chat) and a second status for the same state would freeze an order
// in it — see the Batch 4 plan. 'Ready' shares "Being Prepared" with
// 'Preparing' so the header badge and the timeline agree.
const STATUS_LABEL = {
  ready_for_pickup: "Ready for Pickup",
  picked_up: "Picked Up",
  Dispatched: "Out for Delivery",
  Preparing: "Being Prepared",
  Ready: "Being Prepared",
};
const labelOf = (status) => STATUS_LABEL[status] || status;

const isPickupOrder = (order) => order?.orderType === "pickup";
const stepsFor = (order) => (isPickupOrder(order) ? PICKUP_STEPS : STATUS_STEPS);

// Map a real order status onto the reduced step list: a pickup order's
// 'Assigned' folds into "Confirmed" (without this it would score
// indexOf() === -1 and render an empty 0% timeline), and — for every
// order — 'Ready' folds into "Preparing" so the two merge into one step.
const stepStatusFor = (order) => {
  if (isPickupOrder(order)) {
    return order.orderStatus === "Assigned" ? "Confirmed" : order.orderStatus;
  }
  return order.orderStatus === "Ready" ? "Preparing" : order.orderStatus;
};

function getStepClass(step, orderStatus, steps = STATUS_STEPS) {
  if (orderStatus === "Rejected") {
    return step === "Pending" ? "rejected" : "";
  }
  const currentIdx = steps.indexOf(orderStatus);
  const stepIdx = steps.indexOf(step);
  if (stepIdx < currentIdx) return "completed";
  if (stepIdx === currentIdx) return "current";
  return "";
}

function getProgressWidth(orderStatus, steps = STATUS_STEPS) {
  if (orderStatus === "Rejected") return "0%";
  const idx = steps.indexOf(orderStatus);
  if (idx <= 0) return "0%";
  const pct = (idx / (steps.length - 1)) * 100;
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
    ready_for_pickup: "status-ready-for-pickup",
    picked_up: "status-picked-up",
  };
  return map[status] || "";
}

function TrackOrder() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  // The order whose rider chat is open, if any.
  const [chatOrder, setChatOrder] = useState(null);
  const [sharing, setSharing] = useState(false);
  const { orderUpdateFlag, contactShare, clearContactShare } = useSocket();

  const refetch = useCallback(async () => {
    try {
      const response = await orderService.getMyOrders();
      setOrders(response.data || []);
      setError("");
    } catch (err) {
      setError(err.message || "Please log in to view your orders.");
    }
  }, []);

  useEffect(() => {
    const fetchOrders = async () => {
      setLoading(true);
      await refetch();
      setLoading(false);
    };
    fetchOrders();
  }, [refetch]);

  // Refetch orders when a real-time order update arrives
  useEffect(() => {
    if (orderUpdateFlag) {
      refetch();
      setToast("Order status updated in real-time");
      const timer = setTimeout(() => setToast(""), 4000);
      return () => clearTimeout(timer);
    }
  }, [orderUpdateFlag, refetch]);

  // The rider has asked for this customer's number. Open the delivery's chat so
  // the prompt appears where the request was made, rather than as a bare dialog
  // with no context for who is asking.
  useEffect(() => {
    if (contactShare?.kind !== "request") return;
    const match = orders.find((o) => String(o._id) === String(contactShare.orderId));
    if (match) setChatOrder(match);
    refetch();
    // `orders` is deliberately NOT a dependency. refetch() calls setOrders with a
    // fresh array, so including it made this effect re-trigger itself and spin as
    // fast as the network allowed for the whole time a contact-share request was
    // outstanding. The effect only needs to run when the request itself arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactShare, refetch]);

  // Keep the open panel's order in step with a refetch, so granting the number
  // (or the delivery completing) is reflected without reopening the sheet.
  const liveChatOrder = chatOrder
    ? orders.find((o) => String(o._id) === String(chatOrder._id)) || chatOrder
    : null;

  const answerShare = async (grant) => {
    if (!liveChatOrder) return;
    setSharing(true);
    try {
      await orderService.shareContact(liveChatOrder._id, grant);
      clearContactShare();
      await refetch();
    } catch (err) {
      setError(err.message || "Could not record your choice.");
    } finally {
      setSharing(false);
    }
  };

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
            const pickup = isPickupOrder(order);
            const steps = stepsFor(order);
            const stepStatus = stepStatusFor(order);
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
                    <span className={`badge ${pickup ? "badge-pickup" : "badge-delivery"}`}>
                      {pickup ? "🏪 Pickup" : "🚚 Delivery"}
                    </span>
                    <span className={`badge ${getStatusBadge(order.orderStatus)}`}>
                      {labelOf(order.orderStatus)}
                    </span>
                    <span className={`badge ${getPaymentBadge(order.paymentStatus)}`}>
                      {order.paymentStatus}
                    </span>
                  </div>
                </div>

                {pickup && order.orderStatus === "ready_for_pickup" && (
                  <div className="pickup-banner">
                    <span className="pickup-banner-icon">🎉</span>
                    <span>
                      Your order is ready! Collect it from{" "}
                      <strong>{order.pickupAddress || "the pharmacy"}</strong>.
                    </span>
                  </div>
                )}

                {pickup && (
                  <div className="pickup-code">
                    <div className="pickup-code-id">Order ID: #{order.orderId}</div>
                    <div className="pickup-code-note">Show this at the counter</div>
                  </div>
                )}

                {/* Timeline */}
                <div className="order-timeline">
                  <div className="timeline-steps">
                    {/* Progress fill bar */}
                    <div
                      className="timeline-progress"
                      style={{ width: getProgressWidth(stepStatus, steps) }}
                    />
                    {isRejected ? (
                      <div className="timeline-step rejected">
                        <div className="timeline-dot">❌</div>
                        <div className="timeline-label">Rejected</div>
                      </div>
                    ) : (
                      steps.map((step) => (
                        <div
                          className={`timeline-step ${getStepClass(step, stepStatus, steps)}`}
                          key={step}
                        >
                          <div className="timeline-dot">
                            {getStepClass(step, stepStatus, steps) === "completed"
                              ? "✓"
                              : STEP_ICONS[step]}
                          </div>
                          <div className="timeline-label">{labelOf(step)}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Handover code, shown only while the rider is at the door.
                    The card renders nothing unless the backend flags a live code
                    for this order, so it is safe to mount for every order.
                    Self-contained on purpose — it moves to the Live Tracking tab
                    in a later batch. */}
                <DeliveryOtpCard order={order} />

                {/* Message the rider, while they hold the order. Same migration
                    reasoning as the OTP card: this is a mount point, not a page. */}
                {idOf(order.riderId) && CHATTABLE.includes(order.orderStatus) && (
                  <button
                    type="button"
                    className="track-chat-btn"
                    onClick={() => setChatOrder(order)}
                  >
                    <span className="track-chat-icon">💬</span>
                    Message {order.riderId?.name || "your rider"}
                    {order.contactShareStatus === "requested" && (
                      <span className="track-chat-dot" title="Your rider needs an answer" />
                    )}
                  </button>
                )}

                {/* Rate the delivery. Renders nothing unless the server says the
                    order is delivered and not yet reviewed. */}
                <RiderReviewPrompt order={order} onDone={refetch} />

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

                {/* Collection point — pickup orders carry no delivery address */}
                {pickup && (
                  <div className="track-address">
                    <h4>Collect From</h4>
                    <p>{order.pickupAddress || order.pharmacistId?.pharmacyName || "The pharmacy counter"}</p>
                  </div>
                )}

                {/* Delivery Address */}
                {!pickup && order.deliveryAddress?.street && (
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

      {/* ── Rider chat ──
          One panel for whichever order is open, not one per card: the sheet is a
          full-screen overlay, so mounting several would stack invisible copies. */}
      {liveChatOrder && (
        <OrderChatPanel
          orderId={liveChatOrder._id}
          orderIdDisplay={liveChatOrder.orderId}
          peerId={idOf(liveChatOrder.riderId)}
          peerName={liveChatOrder.riderId?.name || "Your rider"}
          peerLabel="Rider"
          closed={!CHATTABLE.includes(liveChatOrder.orderStatus)}
          onClose={() => setChatOrder(null)}
        >
          {/* The rider's request for a phone number, answered in the thread where
              it was asked. Rendered as a panel prompt rather than a chat bubble so
              it cannot be mistaken for something the rider typed. */}
          {liveChatOrder.contactShareStatus === "requested" && (
            <div className="ocp-prompt">
              <p className="ocp-prompt-text">
                <strong>{liveChatOrder.riderId?.name || "Your rider"}</strong> wants your
                phone number to complete this delivery. Share it?
              </p>
              <div className="ocp-prompt-actions">
                <button
                  type="button"
                  className="ocp-prompt-yes"
                  disabled={sharing}
                  onClick={() => answerShare(true)}
                >
                  {sharing ? "…" : "Yes, share"}
                </button>
                <button
                  type="button"
                  className="ocp-prompt-no"
                  disabled={sharing}
                  onClick={() => answerShare(false)}
                >
                  No thanks
                </button>
              </div>
            </div>
          )}
        </OrderChatPanel>
      )}
    </div>
  );
}

export default TrackOrder;
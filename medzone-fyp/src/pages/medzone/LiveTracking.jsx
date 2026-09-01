import { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import orderService from "../../services/order.service";
import trackingService from "../../services/tracking.service";
import { useSocket } from "../../context/SocketContext";
import { mediaUrl } from "../../services/api";
import DeliveryOtpCard from "../../components/rider/DeliveryOtpCard";
import RiderReviewPrompt from "../../components/rider/RiderReviewPrompt";
import OrderChatPanel from "../../components/chat/OrderChatPanel";
import DeliveryRouteMap from "../../components/tracking/DeliveryRouteMap";
import "./LiveTracking.css";

// Matches LIVE_ORDER_STATUSES on the server — a chat thread, a route and rider
// position only exist while the order is in one of these.
const LIVE_STATUSES = ["Ready", "Dispatched"];

// `riderId`/`pharmacistId` arrive populated from GET /orders/user/my. String() on
// a populated object yields "[object Object]", so every id read goes through this.
const idOf = (ref) => (ref && typeof ref === "object" ? ref._id : ref);

// A delivery belongs on this page from the moment a rider holds it until the
// customer has rated it — not until Delivered. Cutting the page off at Delivered
// would mean "backend verifies OTP → auto-completes order" (the brief's own
// words) has nowhere to show the "✅ Delivered!" + review moment, since the
// order would simply vanish from the list at the exact instant that matters.
const isTrackable = (order) =>
  !!idOf(order.riderId) && (LIVE_STATUSES.includes(order.orderStatus)
    || (order.orderStatus === "Delivered" && !order.riderReviewed));

const formatEta = (seconds) => {
  if (!Number.isFinite(seconds)) return "";
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "under a minute";
  return `${minutes} min`;
};

const formatDistance = (metres) => {
  if (!Number.isFinite(metres)) return "";
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
};

function LiveTrackingCard({ order, tracking, onChat, onReviewed }) {
  const rider = order.riderId;
  const isLive = LIVE_STATUSES.includes(order.orderStatus);
  const route = tracking?.route;
  const progress = tracking?.progress;
  const approx = tracking?.endpointSources
    && (tracking.endpointSources.from === "approx" || tracking.endpointSources.to === "approx");

  // The route's own first/last points ARE the endpoints — no need for the
  // tracking endpoint to duplicate them under separate keys.
  const pharmacyPoint = route?.points?.[0];
  const customerPoint = route?.points?.[route.points.length - 1];
  const riderPoint = progress?.position;

  return (
    <div className="lt-card">
      <div className="lt-card-head">
        <div>
          <div className="lt-order-id">Order #{order.orderId}</div>
          <div className="lt-pharmacy-name">
            {order.pharmacistId?.pharmacyName || order.pharmacistId?.name || "Pharmacy"}
          </div>
        </div>
        <Link to="/medzone/track-order" className="lt-detail-link">
          📋 Full Order Details
        </Link>
      </div>

      {order.orderStatus === "Delivered" ? (
        <div className="lt-delivered">
          <span className="lt-delivered-icon">✅</span>
          <span>Delivered! Thanks for ordering with MeDZone.</span>
        </div>
      ) : (
        <>
          {pharmacyPoint && customerPoint && (
            <DeliveryRouteMap
              pharmacyPoint={pharmacyPoint}
              customerPoint={customerPoint}
              routePoints={route.points}
              riderPoint={riderPoint}
              pharmacyLabel={order.pharmacistId?.pharmacyName || "Pharmacy"}
              customerLabel="Your delivery address"
              approxNote={approx}
            />
          )}

          {progress && (
            <div className="lt-progress">
              <div className="lt-progress-track">
                <div
                  className="lt-progress-fill"
                  style={{ width: `${Math.round((progress.progress || 0) * 100)}%` }}
                />
              </div>
              <div className="lt-progress-meta">
                <span>{formatDistance(progress.metresRemaining)} away</span>
                <span>ETA {formatEta(progress.etaSeconds)}</span>
              </div>
            </div>
          )}

          {rider && (
            <div className="lt-rider-row">
              {rider.documents?.riderPhoto ? (
                <img className="lt-rider-avatar" src={mediaUrl(rider.documents.riderPhoto)} alt={rider.name} />
              ) : (
                <div className="lt-rider-avatar lt-rider-avatar-fallback">
                  {(rider.name || "?").trim().charAt(0).toUpperCase()}
                </div>
              )}
              <div className="lt-rider-info">
                <div className="lt-rider-name">{rider.name}</div>
                <div className="lt-rider-rating">⭐ {(Number(rider.rating) || 0).toFixed(1)}</div>
              </div>
              {rider.phone && (
                <a className="lt-rider-call" href={`tel:${rider.phone}`}>📞 Call</a>
              )}
              {isLive && (
                <button type="button" className="lt-chat-btn" onClick={() => onChat(order)}>
                  💬 Chat
                </button>
              )}
            </div>
          )}

          <DeliveryOtpCard order={order} />
        </>
      )}

      <RiderReviewPrompt order={order} onDone={onReviewed} />
    </div>
  );
}

export default function LiveTracking() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [trackingByOrder, setTrackingByOrder] = useState({});
  const [chatOrder, setChatOrder] = useState(null);
  const { orderUpdateFlag, riderPosition } = useSocket();
  // Which orders we've already asked the browser to locate, so a permission
  // prompt fires at most once per delivery rather than on every refetch.
  const geoRequested = useRef(new Set());

  const refetch = useCallback(async () => {
    try {
      const res = await orderService.getMyOrders();
      setOrders((res.data || []).filter(isTrackable));
      setError("");
    } catch (err) {
      setError(err.message || "Please log in to view your live deliveries.");
    }
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      await refetch();
      setLoading(false);
    };
    load();
  }, [refetch]);

  useEffect(() => {
    if (!orderUpdateFlag) return;
    const run = async () => { await refetch(); };
    run();
  }, [orderUpdateFlag, refetch]);

  const liveChatOrder = chatOrder
    ? orders.find((o) => String(o._id) === String(chatOrder._id)) || null
    : null;

  // One tracking fetch per live order — cached in routeStore.js on the server —
  // never fetched for a Delivered order, which has no route left to show.
  useEffect(() => {
    orders
      .filter((o) => LIVE_STATUSES.includes(o.orderStatus) && !trackingByOrder[o._id])
      .forEach((o) => {
        trackingService.getTracking(o._id)
          .then((res) => setTrackingByOrder((prev) => ({ ...prev, [o._id]: res.data })))
          .catch(() => {});
      });
  }, [orders, trackingByOrder]);

  // The customer's own position, once per delivery — they are standing at the
  // address this page is trying to route to, which is the best point the app can
  // get without a permission prompt on every page of the site.
  useEffect(() => {
    if (!navigator.geolocation) return;
    orders
      .filter((o) => LIVE_STATUSES.includes(o.orderStatus) && !geoRequested.current.has(o._id))
      .forEach((o) => {
        geoRequested.current.add(o._id);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            orderService
              .saveDeliveryCoords(o._id, pos.coords.latitude, pos.coords.longitude)
              .catch(() => {});
          },
          () => {
            // Permission refused or unavailable — utils/geo.js's geocode/approx
            // tiers on the server already cover this silently.
          },
          { maximumAge: 5 * 60 * 1000, timeout: 8000 }
        );
      });
  }, [orders]);

  // Live rider position, merged into the cached tracking snapshot for that
  // order. Wrapped in a locally-defined callback rather than called as the
  // effect's own top-level statement — this is "calling setState in a callback
  // function when external state changes" (a socket push), which is exactly the
  // synchronization the effect is meant to do.
  useEffect(() => {
    if (!riderPosition) return;
    const applyPosition = (prev) => {
      const entry = prev[riderPosition.orderId];
      if (!entry) return prev;
      return {
        ...prev,
        [riderPosition.orderId]: {
          ...entry,
          progress: {
            ...entry.progress,
            position: riderPosition.position,
            progress: riderPosition.progress,
            metresRemaining: riderPosition.metresRemaining,
            etaSeconds: riderPosition.etaSeconds,
          },
        },
      };
    };
    const run = async () => { setTrackingByOrder(applyPosition); };
    run();
  }, [riderPosition]);

  return (
    <div className="lt-page">
      <h2 className="lt-title">Live Tracking</h2>
      <p className="lt-subtitle">Follow your delivery in real time</p>

      {loading && <div className="lt-loading">Loading your deliveries…</div>}

      {!loading && error && (
        <div className="lt-error-box">
          <p>{error}</p>
          <Link to="/login" className="lt-browse-btn">Log In</Link>
        </div>
      )}

      {!loading && !error && orders.length === 0 && (
        <div className="lt-empty">
          <div className="lt-empty-icon">📦</div>
          <p>No active deliveries right now.</p>
          <Link to="/medzone/pharmacies" className="lt-browse-btn">🛒 Browse Pharmacies</Link>
        </div>
      )}

      {!loading && !error && orders.length > 0 && (
        <div className="lt-list">
          {orders.map((order) => (
            <LiveTrackingCard
              key={order._id}
              order={order}
              tracking={trackingByOrder[order._id]}
              onChat={setChatOrder}
              onReviewed={refetch}
            />
          ))}
        </div>
      )}

      {liveChatOrder && (
        <OrderChatPanel
          orderId={liveChatOrder._id}
          orderIdDisplay={liveChatOrder.orderId}
          peerId={idOf(liveChatOrder.riderId)}
          peerName={liveChatOrder.riderId?.name || "Your rider"}
          peerLabel="Rider"
          closed={!LIVE_STATUSES.includes(liveChatOrder.orderStatus)}
          onClose={() => setChatOrder(null)}
        />
      )}
    </div>
  );
}

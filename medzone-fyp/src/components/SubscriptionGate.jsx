import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

/**
 * Hook to determine whether the subscription gate is currently active
 * for the logged-in user. Only applies to pharmacist and ceo roles.
 */
export const useSubscriptionLock = () => {
  const { user } = useAuth();
  const isSubscribed =
    user?.isSubscribed === true &&
    !!user?.subscriptionExpiry &&
    new Date(user.subscriptionExpiry) > new Date();
  const gateApplies = !!user && (user.role === "pharmacist" || user.role === "ceo");
  const locked = gateApplies && !isSubscribed;
  const subscriptionPath =
    user?.role === "ceo" ? "/ceo/subscription" : "/pharmacist/subscription";
  return { locked, isSubscribed, subscriptionPath };
};

const bannerStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "12px",
  background: "#fef3c7",
  border: "1px solid #f59e0b",
  color: "#92400e",
  padding: "12px 20px",
  fontSize: "14px",
  fontWeight: 500,
  maxWidth: "1400px",
  margin: "12px auto 0",
  borderRadius: "10px",
  boxSizing: "border-box",
  width: "calc(100% - 48px)",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

const continueCardStyle = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  background: "#fff",
  border: "1px solid #e5e7eb",
  borderRadius: "16px",
  boxShadow: "0 4px 20px rgba(0,0,0,0.06)",
  maxWidth: "560px",
  margin: "48px auto",
  padding: "48px 32px",
  textAlign: "center",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

/**
 * Wraps layout content with the subscription gate.
 * - Renders a banner when the user is not subscribed.
 * - Replaces action pages with a "Subscribe to Continue" card.
 * - Always lets the subscription / billing pages render so the user can subscribe.
 */
const SubscriptionGate = ({ children }) => {
  const { locked, subscriptionPath } = useSubscriptionLock();
  const navigate = useNavigate();
  const location = useLocation();

  if (!locked) return children;

  const isAllowedPage =
    location.pathname.endsWith("/subscription") || location.pathname.includes("/billing");

  return (
    <>
      <div style={bannerStyle}>
        <span>⚠️ Subscription Required — Subscribe to unlock all features</span>
        <button
          onClick={() => navigate(subscriptionPath)}
          style={{
            background: "linear-gradient(135deg, #059669, #10b981)",
            color: "#fff",
            border: "none",
            borderRadius: "8px",
            padding: "10px 20px",
            fontSize: "0.9rem",
            fontWeight: 700,
            cursor: "pointer",
            boxShadow: "0 4px 12px rgba(16,185,129,0.3)",
          }}
        >
          Subscribe Now
        </button>
      </div>

      {isAllowedPage ? (
        children
      ) : (
        <div style={continueCardStyle}>
          <div style={{ fontSize: "3rem", marginBottom: "12px" }}>🔒</div>
          <h2 style={{ fontSize: "1.5rem", fontWeight: 800, color: "#111827", margin: "0 0 8px" }}>
            Subscribe to Continue
          </h2>
          <p style={{ color: "#6b7280", fontSize: "1rem", margin: "0 0 24px" }}>
            Your subscription is required to unlock the full dashboard features. Please subscribe to
            continue.
          </p>
          <button
            onClick={() => navigate(subscriptionPath)}
            style={{
              background: "linear-gradient(135deg, #059669, #10b981)",
              color: "#fff",
              border: "none",
              borderRadius: "10px",
              padding: "13px 28px",
              fontSize: "1rem",
              fontWeight: 700,
              cursor: "pointer",
              boxShadow: "0 4px 14px rgba(16,185,129,0.3)",
            }}
          >
            Subscribe Now
          </button>
        </div>
      )}
    </>
  );
};

export default SubscriptionGate;

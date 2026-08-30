import SubscriptionPage from "../components/SubscriptionPage";
import { useAuth } from "../context/AuthContext";

/**
 * CEO subscription page.
 * Shows role-based Enterprise plans and starts Stripe Checkout on subscribe.
 * Route: /ceo/subscription
 */
const CeoSubscription = () => {
  const { user } = useAuth();

  return (
    <>
      {user?.role !== "ceo" && (
        <div
          style={{
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
            background: "#f0f2f5",
            minHeight: "100vh",
            padding: "40px 20px",
            textAlign: "center",
            color: "#374151",
          }}
        >
          <h1 style={{ color: "#111827" }}>Access Restricted</h1>
          <p>Only CEO accounts can view this page.</p>
        </div>
      )}

      {user?.role === "ceo" && (
        <SubscriptionPage
          heading="Choose Your Enterprise Plan"
          subtitle="Scale your pharmacy business across multiple branches"
          defaultFeatures={[
            "Multiple branch management",
            "Unlimited cashiers",
            "Real-time POS system",
            "Consolidated reports",
            "Employee performance tracking",
            "Priority support",
          ]}
        />
      )}
    </>
  );
};

export default CeoSubscription;

import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { showToast } from "../utils/toastStore";

/**
 * Shared role-based subscription page used by both pharmacists and CEOs.
 * Fetches plans from GET /payments/plans-by-role and starts a Stripe
 * Checkout session via POST /payments/create-subscription.
 */
const SubscriptionPage = ({
  heading,
  subtitle,
  defaultFeatures,
}) => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [subscribing, setSubscribing] = useState("");
  // Set when the backend answers CONFIRM_EXTENSION — { planId, message } —
  // and cleared once the user confirms or cancels the modal.
  const [pendingExtension, setPendingExtension] = useState(null);

  useEffect(() => {
    let active = true;
    const fetchPlans = async () => {
      try {
        const res = await api.get("/payments/plans-by-role");
        if (!active) return;
        setPlans(res.data?.data?.plans || []);
      } catch (err) {
        console.error(err);
        if (active) setError("Failed to load plans. Please try again.");
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchPlans();
    return () => {
      active = false;
    };
  }, []);

  const isSubscribed =
    user?.isSubscribed === true &&
    !!user?.subscriptionExpiry &&
    new Date(user.subscriptionExpiry) > new Date();

  const formatDate = (d) => {
    if (!d) return "N/A";
    const date = new Date(d);
    return isNaN(date.getTime())
      ? "N/A"
      : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  const startCheckout = async (planId, confirmExtension) => {
    setSubscribing(planId);
    setError("");
    try {
      const res = await api.post("/payments/create-subscription", { planId, confirmExtension });
      if (res.data?.url) {
        window.location.href = res.data.url; // redirect to Stripe Checkout
        return;
      }
      navigate("/payment-success");
    } catch (err) {
      const data = err?.response?.data;
      if (data?.code === "CONFIRM_EXTENSION") {
        setPendingExtension({ planId, message: data.message });
        setSubscribing("");
        return;
      }
      if (data?.code === "DOWNGRADE_NOT_ALLOWED") {
        showToast({ title: "Downgrade not allowed", message: data.message, variant: "warning" });
        setSubscribing("");
        return;
      }
      showToast({
        title: "Subscription failed",
        message: data?.message || "Please try again.",
        variant: "warning",
      });
      setSubscribing("");
    }
  };

  const handleSubscribe = (plan) => startCheckout(plan.id, false);

  const confirmExtension = () => {
    if (!pendingExtension) return;
    const { planId } = pendingExtension;
    setPendingExtension(null);
    startCheckout(planId, true);
  };

  const monthlyPlan = plans.find((p) => p.period === "month");
  const annualPlan = plans.find((p) => p.period === "year");
  const savePct =
    monthlyPlan?.price && annualPlan?.price
      ? Math.round((1 - annualPlan.price / (monthlyPlan.price * 12)) * 100)
      : 0;

  const cardFeatures = defaultFeatures;


  return (
    <div
      style={{
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        background: "#f0f2f5",
        minHeight: "100vh",
        padding: "40px 20px",
      }}
    >
      <div style={{ maxWidth: "960px", margin: "0 auto" }}>
        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: "36px" }}>
          <h1 style={{ fontSize: "2rem", fontWeight: 800, color: "#111827", margin: "0 0 8px" }}>
            {heading}
          </h1>
          <p style={{ color: "#6b7280", fontSize: "1rem", margin: 0 }}>{subtitle}</p>
        </div>

        {/* Current subscription status */}
        {isSubscribed && (
          <div
            style={{
              background: "#d1fae5",
              border: "1px solid #6ee7b7",
              color: "#065f46",
              borderRadius: "12px",
              padding: "16px 20px",
              marginBottom: "28px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <span style={{ fontWeight: 600 }}>
              ✅ Your current plan:{" "}
              {user.subscriptionPlan === "yearly" ? "Annual" : "Monthly"} (expires:{" "}
              {formatDate(user.subscriptionExpiry)})
            </span>
            <button
              onClick={() => showToast({ title: "Contact support to manage your current subscription.", variant: "warning" })}
              style={{
                background: "#059669",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                padding: "10px 18px",
                fontSize: "0.9rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {user.subscriptionPlan === "yearly" ? "Renew" : "Upgrade"}
            </button>
          </div>
        )}

        {loading && (
          <div style={{ textAlign: "center", color: "#6b7280", padding: "40px" }}>
            Loading plans…
          </div>
        )}

        {!loading && error && (
          <div
            style={{
              background: "#fee2e2",
              border: "1px solid #fecaca",
              color: "#991b1b",
              borderRadius: "12px",
              padding: "16px",
              textAlign: "center",
            }}
          >
            {error}
          </div>
        )}

        {!loading && !error && (
          <>
            <div
              style={{
                display: "flex",
                gap: "24px",
                justifyContent: "center",
                flexWrap: "wrap",
                alignItems: "stretch",
              }}
            >
              {plans.map((plan) => {
                const isAnnual = plan.period === "year";
                const periodLabel = isAnnual ? "year" : "month";
                return (
                  <div
                    key={plan.id}
                    style={{
                      background: "#fff",
                      borderRadius: "16px",
                      boxShadow: "0 4px 20px rgba(0,0,0,0.08)",
                      padding: "28px 24px",
                      width: "340px",
                      maxWidth: "100%",
                      position: "relative",
                      display: "flex",
                      flexDirection: "column",
                      border: isAnnual ? "2px solid #10b981" : "1px solid #e5e7eb",
                      flex: "1 1 300px",
                    }}
                  >
                    {isAnnual && (
                      <div
                        style={{
                          position: "absolute",
                          top: "-12px",
                          right: "16px",
                          background: "linear-gradient(135deg, #059669, #10b981)",
                          color: "#fff",
                          fontSize: "0.75rem",
                          fontWeight: 700,
                          padding: "5px 12px",
                          borderRadius: "999px",
                          boxShadow: "0 2px 8px rgba(5,150,105,0.4)",
                        }}
                      >
                        ⭐ Recommended — Save {savePct}%
                      </div>
                    )}

                    <h2
                      style={{
                        fontSize: "1.4rem",
                        fontWeight: 800,
                        color: "#111827",
                        margin: "0 0 8px",
                      }}
                    >
                      {plan.name}
                    </h2>

                    <div style={{ fontSize: "2.2rem", fontWeight: 800, color: "#059669", marginBottom: "16px" }}>
                      Rs {plan.price.toLocaleString()}
                      <span style={{ fontSize: "1rem", fontWeight: 400, color: "#6b7280" }}>
                        /{periodLabel}
                      </span>
                    </div>

                    <ul style={{ listStyle: "none", padding: 0, margin: "0 0 24px", flex: 1 }}>
                      {cardFeatures.map((feature, i) => (
                        <li
                          key={i}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            padding: "5px 0",
                            color: "#374151",
                            fontSize: "0.95rem",
                          }}
                        >
                          <span style={{ color: "#10b981", fontWeight: 700 }}>✓</span>
                          {feature}
                        </li>
                      ))}
                    </ul>


                    <button
                      onClick={() => handleSubscribe(plan)}
                      disabled={!!subscribing}
                      style={{
                        width: "100%",
                        background: "linear-gradient(135deg, #059669, #10b981)",
                        color: "#fff",
                        border: "none",
                        borderRadius: "10px",
                        padding: "13px 16px",
                        fontSize: "1rem",
                        fontWeight: 700,
                        cursor: subscribing ? "wait" : "pointer",
                        opacity: subscribing ? 0.7 : 1,
                        boxShadow: "0 4px 14px rgba(16,185,129,0.3)",
                      }}
                    >
                      {subscribing === plan.id ? "Redirecting…" : "Subscribe"}
                    </button>
                  </div>
                );
              })}
            </div>

            <div
              style={{
                textAlign: "center",
                marginTop: "32px",
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                borderRadius: "10px",
                padding: "16px",
              }}
            >
              <p style={{ margin: "0 0 8px", color: "#1e40af", fontSize: "0.9rem", fontWeight: 600 }}>
                💳 Test Payment — Use this card:
              </p>
              <p style={{ margin: 0, color: "#374151", fontSize: "0.85rem" }}>
                Card: <strong>4242 4242 4242 4242</strong> · Expiry: <strong>12/30</strong> · CVC:{" "}
                <strong>123</strong>
              </p>
            </div>
          </>
        )}
      </div>

      {pendingExtension && (
        <div
          onClick={() => setPendingExtension(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(17,24,39,0.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
            padding: "20px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#fff",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "420px",
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
              padding: "24px",
            }}
          >
            <h3 style={{ marginTop: 0, color: "#111827" }}>Extend Subscription?</h3>
            <p style={{ color: "#374151", fontSize: "0.92rem", lineHeight: 1.5 }}>
              {pendingExtension.message}
            </p>
            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "20px" }}>
              <button
                onClick={() => setPendingExtension(null)}
                style={{
                  background: "#e5e7eb",
                  color: "#374151",
                  border: "none",
                  borderRadius: "8px",
                  padding: "10px 18px",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmExtension}
                style={{
                  background: "linear-gradient(135deg, #059669, #10b981)",
                  color: "#fff",
                  border: "none",
                  borderRadius: "8px",
                  padding: "10px 18px",
                  fontSize: "0.9rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SubscriptionPage;



import { useEffect } from "react";
import { Outlet, NavLink } from "react-router-dom";
import SubscriptionGate, { useSubscriptionLock } from "../components/SubscriptionGate";
import ResubmitGate, { useResubmitLock } from "../components/ResubmitGate";
import AccountStatusBanner from "../components/AccountStatusBanner";
import UnreadBadge from "../components/UnreadBadge";
import useDirectoryChatUnread from "../components/useDirectoryChatUnread";
import { useAuth } from "../context/AuthContext";
import { confirmAction } from "../utils/confirmStore";

const CeoLayout = () => {
  const { user, logout, refreshUser } = useAuth();
  const { locked, isSubscribed } = useSubscriptionLock();
  const managerChat = useDirectoryChatUnread();
  const { locked: resubmitLocked } = useResubmitLock();

  // Refresh subscription status on mount so the lock banner clears after a Stripe
  // checkout without a hard reload. The focus listener that used to live here now
  // lives in AuthContext — see the note in PharmacistLayout for why.
  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const links = [
    { to: "/ceo/dashboard", icon: "bi bi-speedometer2", label: "Dashboard" },
    { to: "/ceo/branches", icon: "bi bi-diagram-3", label: "Branches" },
    { to: "/ceo/inventory", icon: "bi bi-box-seam", label: "Inventory" },
    { to: "/ceo/expiry-alerts", icon: "bi bi-exclamation-triangle", label: "Expiry" },
    { to: "/ceo/subscription", icon: "bi bi-star-fill", label: "Subscription" },
    { to: "/ceo/notifications", icon: "bi bi-bell", label: "Notifications" },
    { to: "/ceo/chat", icon: "bi bi-chat-dots", label: "Chat" },
  ];
  const isAllowed = (to) => to.includes("/subscription");

  const handleLogout = async () => {
    const confirmed = await confirmAction({
      title: "Log out of CEO Panel?",
      confirmText: "Log Out",
      cancelText: "Cancel",
      danger: false,
    });
    if (confirmed) logout();
  };

  return (
    <>
      <div style={{ background: "linear-gradient(135deg, #111827, #1f2937)", color: "#fff",
        padding: "16px 24px", display: "flex", alignItems: "center", justifyContent: "space-between",
        flexWrap: "wrap", gap: "12px", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
        <div style={{ fontWeight: 800 }}>
          <div style={{ fontSize: "1.3rem" }}>
            👤 CEO Panel
            {isSubscribed && (
              <span style={{ marginLeft: "12px", fontSize: "0.75rem", background: "#059669",
                color: "#fff", padding: "3px 10px", borderRadius: "999px", fontWeight: 700 }}>✓ Subscribed</span>
            )}
          </div>
          <div style={{ fontSize: "0.8rem", color: "#9ca3af", marginTop: "2px", fontWeight: 500 }}>
            {user?.name || "CEO"} · {user?.pharmacyName || "Enterprise"}
          </div>
        </div>

        <nav style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          {/* Nav links are suppressed entirely while the resubmission gate is
              up — only Logout stays reachable. */}
          {(resubmitLocked ? [] : links).map((link) => {
            const disabled = locked && !isAllowed(link.to);
            return (
              <NavLink key={link.to} to={link.to}
                style={({ isActive }) => ({
                  color: "#fff", textDecoration: "none", fontWeight: isActive ? 700 : 500,
                  opacity: disabled ? 0.45 : 1, pointerEvents: disabled ? "none" : "auto",
                  background: isActive ? "rgba(255,255,255,0.15)" : "transparent",
                  padding: "8px 14px", borderRadius: "8px", fontSize: "0.95rem",
                })}>
                <i className={`${link.icon} me-1`}></i>
                {disabled && <i className="bi bi-lock-fill me-1"></i>}
                {link.label}
                {link.label === "Notifications" && <UnreadBadge />}
                {link.label === "Chat" && <UnreadBadge count={managerChat.unread} />}
              </NavLink>
            );
          })}
          <button onClick={handleLogout} style={{ color: "#fff", background: "rgba(239,68,68,0.25)",
            border: "1px solid rgba(239,68,68,0.5)", borderRadius: "8px", padding: "8px 14px",
            fontSize: "0.95rem", cursor: "pointer" }}>
            <i className="bi bi-box-arrow-right me-1"></i>Logout
          </button>
        </nav>
      </div>

      {/* CEOs are warned through the same admin flow as pharmacists, so the
          same banner applies — above the subscription gate. */}
      <AccountStatusBanner />

      {resubmitLocked ? (
        <ResubmitGate />
      ) : (
        <div style={{ background: "#f0f2f5", minHeight: "calc(100vh - 62px)", padding: "20px" }}>
          <SubscriptionGate>
            <Outlet />
          </SubscriptionGate>
        </div>
      )}
    </>
  );
};

export default CeoLayout;
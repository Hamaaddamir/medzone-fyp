import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import "./AccountStatusBanner.css";

/**
 * Surfaces admin enforcement state to the account it was applied to.
 *
 * Warnings previously existed only in the database, the admin panel and an
 * email — so the first a pharmacy heard of a problem was being suspended. This
 * renders the missing feedback for pharmacists, branch managers and CEOs alike
 * (all three are warned through the same admin flow).
 *
 * Precedence is deliberate: a ban outranks a suspension, which outranks
 * warnings. Only one banner ever shows, and the yellow warning banner is
 * suppressed entirely once the account is suspended or banned — at that point
 * the warning is no longer the actionable news.
 */
const AccountStatusBanner = () => {
    const { user } = useAuth();

    // Dismissal is scoped to the browser session and keyed by warning count, so
    // navigating around keeps it hidden, while a NEW warning brings it back.
    // AuthContext.logout() clears sessionStorage, so it also returns on next login.
    const warnings = Array.isArray(user?.warnings) ? user.warnings : [];
    const dismissKey = user ? `warnBanner:${user._id}:${warnings.length}` : "";
    const [dismissed, setDismissed] = useState(() => {
        try {
            return !!dismissKey && sessionStorage.getItem(dismissKey) === "1";
        } catch {
            return false;
        }
    });

    if (!user) return null;

    // ── Banned (highest precedence) ─────────────────────────────────────────
    if (user.isBanned) {
        return (
            <div className="account-banner account-banner-danger" role="alert">
                <span className="account-banner-icon" aria-hidden="true">⛔</span>
                <span className="account-banner-text">
                    <strong>Your account has been permanently banned.</strong>
                    {user.banReason ? ` Reason: ${user.banReason}.` : ""}
                    {" "}Contact MedZone support if you believe this is a mistake.
                </span>
            </div>
        );
    }

    // ── Suspended ───────────────────────────────────────────────────────────
    if (user.isSuspended) {
        return (
            <div className="account-banner account-banner-danger" role="alert">
                <span className="account-banner-icon" aria-hidden="true">🚫</span>
                <span className="account-banner-text">
                    <strong>Your account is suspended.</strong>
                    {user.suspensionReason ? ` Reason: ${user.suspensionReason}.` : ""}
                    {" "}Contact MedZone support to resolve this.
                </span>
            </div>
        );
    }

    // ── Warnings ────────────────────────────────────────────────────────────
    if (warnings.length === 0 || dismissed) return null;

    // `warnings` is appended to, so the newest is last.
    const latest = warnings[warnings.length - 1];
    const severity = latest?.severity || "low";

    const dismiss = () => {
        setDismissed(true);
        try {
            sessionStorage.setItem(dismissKey, "1");
        } catch {
            // Private mode / storage disabled — the local state still hides it.
        }
    };

    return (
        <div className={`account-banner account-banner-warning severity-${severity}`} role="alert">
            <span className="account-banner-icon" aria-hidden="true">⚠️</span>
            <span className="account-banner-text">
                {warnings.length > 1 ? (
                    <>
                        <strong>You have {warnings.length} warnings.</strong> Latest: {latest?.reason || "—"}
                    </>
                ) : (
                    <>
                        <strong>Warning issued:</strong> {latest?.reason || "—"}
                    </>
                )}
                <span className="account-banner-severity">Severity: {severity}</span>
                <span className="account-banner-hint">
                    Please address this to avoid suspension.
                </span>
            </span>
            <button
                type="button"
                className="account-banner-close"
                onClick={dismiss}
                aria-label="Dismiss warning for this session"
            >
                ✕
            </button>
        </div>
    );
};

export default AccountStatusBanner;

import { useEffect } from "react";
import { Outlet } from "react-router-dom";
import PharmacistHeader from "../components/medzone/Pharmacistheader";
import PharmacistNav from "../components/PharmacistNav";
import SubscriptionGate, { useSubscriptionLock } from "../components/SubscriptionGate";
import ResubmitGate, { useResubmitLock } from "../components/ResubmitGate";
import AccountStatusBanner from "../components/AccountStatusBanner";
import { useAuth } from "../context/AuthContext";
import "./pharmacist.css";

const PharmacistLayout = () => {
    const { user, refreshUser } = useAuth();
    const { locked } = useSubscriptionLock();
    const { locked: resubmitLocked } = useResubmitLock();

    // Refresh subscription status on mount and whenever the tab regains focus
    // (e.g. returning from a Stripe checkout tab) so the lock banner clears
    // without requiring a hard page reload.
    useEffect(() => {
        refreshUser();
        window.addEventListener("focus", refreshUser);
        return () => window.removeEventListener("focus", refreshUser);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Show verification status banner for pharmacists
    const showBanner = user && user.role === "pharmacist" && !user.isApproved;

    // A pending account the admin has asked to re-upload documents gets nothing
    // but the header (so Logout still works) and the resubmission form — no nav,
    // no banner, no dashboard content.
    if (resubmitLocked) {
        return (
            <>
                <PharmacistHeader />
                <AccountStatusBanner />
                <ResubmitGate />
            </>
        );
    }

    return (
        <>
            <PharmacistHeader />
            <PharmacistNav locked={locked} />
            {/* Above the verification and subscription banners — enforcement
                state is the most urgent thing on the page. */}
            <AccountStatusBanner />
            {showBanner && (
                <div className={`verification-banner ${user.rejectionReason ? "rejected" : ""}`}>
                    {user.rejectionReason ? (
                        <>
                            <span className="verification-banner-icon">❌</span>
                            <span>
                                <strong>Rejected:</strong> {user.rejectionReason}. Please re-upload documents.
                            </span>
                        </>
                    ) : (
                        <>
                            <span className="verification-banner-icon">⏳</span>
                            <span>Your account is under review. Admin is verifying your documents.</span>
                        </>
                    )}
                </div>
            )}
            <SubscriptionGate>
                <Outlet />
            </SubscriptionGate>
        </>
    );
};

export default PharmacistLayout;

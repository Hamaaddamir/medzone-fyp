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

    // Refresh subscription status on mount so the lock banner clears after a
    // Stripe checkout without a hard reload. The focus listener that used to live
    // here is now in AuthContext: it also has to detect a sign-in from another
    // tab, and two of them meant two /auth/me calls per focus. It leaked too —
    // refreshUser had a new identity on every render, so each render registered a
    // fresh listener while removing an already-detached one.
    useEffect(() => {
        refreshUser();
    }, [refreshUser]);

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

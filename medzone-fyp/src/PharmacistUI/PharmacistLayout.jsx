import { Outlet } from "react-router-dom";
import PharmacistHeader from "../components/medzone/Pharmacistheader";
import PharmacistNav from "../components/PharmacistNav";
import { useAuth } from "../context/AuthContext";
import "./pharmacist.css";

const PharmacistLayout = () => {
    const { user } = useAuth();

    // Show verification status banner for pharmacists
    const showBanner = user && user.role === "pharmacist" && !user.isApproved;

    return (
        <>
            <PharmacistHeader />
            <PharmacistNav />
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
            <Outlet />
        </>
    );
};

export default PharmacistLayout;

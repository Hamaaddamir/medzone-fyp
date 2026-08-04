import { useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useNavigate } from "react-router-dom";
import "./pharmacist.css";

function Pending() {
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    // If user is approved, redirect to subscription page
    if (user?.isApproved) {
      navigate("/pharmacist/subscription");
    }
  }, [user, navigate]);

  return (
    <div className="pharmacist-container">
      <div className="pharmacist-card">
        <h2>Registration Under Review</h2>
        <p>
          Your pharmacy registration has been submitted successfully.
          <br />
          Our admin team is reviewing your credentials.
        </p>
        <p>You will gain access after approval.</p>
        <p className="text-secondary" style={{ marginTop: '1rem', fontSize: '0.9rem' }}>
          Please check back later or wait for an email notification.
        </p>
      </div>
    </div>
  );
}

export default Pending;


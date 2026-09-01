import { useLocation, useNavigate, Link } from "react-router-dom";
import "./Auth.css";

export default function PendingApproval() {
  const location = useLocation();
  const navigate = useNavigate();
  const message = location.state?.message || "Your request is under review.";

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="signup-header">
          <span className="signup-logo">⏳</span>
          <h1>MeDZone</h1>
        </div>
        <h2>Registration Under Review</h2>
        <p className="auth-subtitle">{message}</p>
        <p style={{ color: "#6b7280", fontSize: "0.9rem", lineHeight: 1.6 }}>
          Our admin team is verifying your credentials and documents. You'll be able to
          log in once your account is approved.
        </p>
        <button type="button" className="auth-button" onClick={() => navigate("/login")}>
          Back to Login
        </button>
        <p className="auth-footer">
          <Link to="/medzone">Browse as Guest</Link>
        </p>
      </div>
    </div>
  );
}

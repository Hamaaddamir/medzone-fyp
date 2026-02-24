import { useNavigate } from "react-router-dom";
import "./SelectRole.css";

function SelectRole() {
  const navigate = useNavigate();

  return (
    <div className="select-role-container">
      <div className="select-role-card">
        <h1>Welcome to MeDZone</h1>
        <p className="subtitle">Your Healthcare Companion</p>

        <div className="auth-actions">
          <h2>Already have an account?</h2>
          <button
            onClick={() => navigate("/login")}
            className="btn btn-primary"
          >
            Login
          </button>
        </div>

        <div className="divider">
          <span>OR</span>
        </div>

        <div className="auth-actions">
          <h2>New to MeDZone?</h2>
          <button
            onClick={() => navigate("/signup")}
            className="btn btn-secondary"
          >
            Sign Up
          </button>
        </div>

        <div className="quick-access">
          <p>Quick Access (No Account Required)</p>
          <div className="quick-buttons">
            <button
              onClick={() => navigate("/medzone")}
              className="btn btn-outline"
            >
              Browse as Guest
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default SelectRole;


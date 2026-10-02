import React, { useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { flushSync } from "react-dom";  // <-- FIXED: was "react", now "react-dom"
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext.jsx";
import "./Auth.css";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Suspended/banned accounts get a dedicated box instead of the plain error
  // strip, so the admin's reason is actually readable. { code, message, reason }
  const [blockInfo, setBlockInfo] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({ email: "", password: "" });
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Set by AuthContext when it detects that another tab signed in as a different
  // account, so the person knows why this tab dropped them rather than assuming
  // it logged them out at random.
  const switchedAccount = searchParams.get("switched") === "1";

  React.useEffect(() => {
    setEmail("");
    setPassword("");
  }, []);

  const validateEmail = (value) => {
    if (!value.trim()) return "Email is required";
    if (!EMAIL_REGEX.test(value.trim())) return "Please enter a valid email address";
    return "";
  };

  const validatePassword = (value) => {
    if (!value) return "Password is required";
    if (value.length < 6) return "Password must be at least 6 characters";
    return "";
  };

  const handleEmailBlur = () => {
    setFieldErrors((prev) => ({ ...prev, email: validateEmail(email) }));
  };

  const handlePasswordBlur = () => {
    setFieldErrors((prev) => ({ ...prev, password: validatePassword(password) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError("");
    setBlockInfo(null);

    // Validate all fields
    const emailErr = validateEmail(email);
    const passwordErr = validatePassword(password);
    setFieldErrors({ email: emailErr, password: passwordErr });

    if (emailErr || passwordErr) return;

    setLoading(true);

    try {
      const res = await api.post("/auth/login", { email, password });

      const user = res.data.user || res.data.data;
      const role = user?.role;

      if (user) {
        flushSync(() => {
          login({ user, token: res.data.token });
        });
      } else {
        setError("Login response did not include user details.");
        setLoading(false);
        return;
      }

      if (role === "pharmacist") {
        navigate("/pharmacist/dashboard", { replace: true });
      } else if (role === "admin") {
        navigate("/admin/dashboard", { replace: true });
      } else if (role === "cashier") {
        navigate("/cashier/pos", { replace: true });
      } else if (role === "rider") {
        navigate("/rider/home", { replace: true });
      } else if (role === "ceo") {
        navigate("/ceo/dashboard", { replace: true });
      } else {
        navigate("/medzone", { replace: true });
      }
    } catch (err) {
      const data = err.response?.data;
      if (
        data?.code === "ACCOUNT_SUSPENDED" ||
        data?.code === "ACCOUNT_BANNED" ||
        data?.code === "ACCOUNT_PENDING_APPROVAL" ||
        data?.code === "ACCOUNT_INACTIVE"
      ) {
        setBlockInfo({
          code: data.code,
          message: data.message || data.error || "Your account is not accessible.",
          reason: data.reason || "",
        });
        setPassword("");
        setFieldErrors((prev) => ({ ...prev, password: "" }));
      } else {
        setError(data?.message || "Login failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="signup-header">
          <span className="signup-logo">💊</span>
          <h1>MeDZone</h1>
        </div>
        <h2>Welcome Back</h2>
        <p className="auth-subtitle">Login to your MeDZone account</p>

        {switchedAccount && !error && !blockInfo && (
          <div
            style={{
              background: "#fffbeb",
              border: "1px solid #fcd34d",
              color: "#92400e",
              borderRadius: "10px",
              padding: "12px 14px",
              fontSize: "0.88rem",
              lineHeight: 1.5,
              marginBottom: "16px",
            }}
          >
            You signed in as a different account in another tab. Sessions are shared
            across tabs in one browser, so this tab was signed out. Log in again to
            continue here.
          </div>
        )}

        {error && <div className="error-message">{error}</div>}

        {blockInfo && (
          <div className="account-blocked-box">
            <div className="account-blocked-title">
              <span>
                {blockInfo.code === "ACCOUNT_BANNED"
                  ? "🚫"
                  : blockInfo.code === "ACCOUNT_PENDING_APPROVAL"
                  ? "⏳"
                  : blockInfo.code === "ACCOUNT_INACTIVE"
                  ? "🔒"
                  : "⛔"}
              </span>
              <span>
                {blockInfo.code === "ACCOUNT_BANNED"
                  ? "Account Permanently Banned"
                  : blockInfo.code === "ACCOUNT_PENDING_APPROVAL"
                  ? "Account Pending Approval"
                  : blockInfo.code === "ACCOUNT_INACTIVE"
                  ? "Account Deactivated"
                  : "Account Suspended"}
              </span>
            </div>
            <p className="account-blocked-text">{blockInfo.message}</p>
            {blockInfo.reason && (
              <p className="account-blocked-reason">
                <strong>Reason:</strong> {blockInfo.reason}
              </p>
            )}
            {blockInfo.code === "ACCOUNT_SUSPENDED" && (
              <p className="account-blocked-text">Please contact support.</p>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: "" }));
              }}
              onBlur={handleEmailBlur}
              required
              autoComplete="off"
              style={fieldErrors.email ? { borderColor: "#dc2626" } : undefined}
            />
            {fieldErrors.email && (
              <span style={{ color: "#dc2626", fontSize: "0.85rem", marginTop: "4px" }}>
                {fieldErrors.email}
              </span>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: "" }));
              }}
              onBlur={handlePasswordBlur}
              required
              autoComplete="new-password"
              style={fieldErrors.password ? { borderColor: "#dc2626" } : undefined}
            />
            {fieldErrors.password && (
              <span style={{ color: "#dc2626", fontSize: "0.85rem", marginTop: "4px" }}>
                {fieldErrors.password}
              </span>
            )}
          </div>

          <button type="submit" disabled={loading} className="auth-button">
            {loading ? "Signing in..." : "Login"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => navigate("/medzone")}
          className="btn-guest"
        >
          Browse as Guest
        </button>

        <p className="auth-footer">
          Don't have an account? <Link to="/signup">Sign up</Link>
        </p>
      </div>
    </div>
  );
}

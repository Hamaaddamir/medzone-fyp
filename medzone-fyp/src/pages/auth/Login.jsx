import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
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
  const [fieldErrors, setFieldErrors] = useState({ email: "", password: "" });
  const { login } = useAuth();
  const navigate = useNavigate();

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
    setError("");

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
          login({ user });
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
      } else {
        navigate("/medzone", { replace: true });
      }
    } catch (err) {
      setError(err.response?.data?.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <h2>Welcome Back</h2>
        <p className="auth-subtitle">Login to your MeDZone account</p>

        {error && <div className="error-message">{error}</div>}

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
          🌐 Browse as Guest
        </button>

        <p className="auth-footer">
          Don't have an account? <Link to="/signup">Sign up</Link>
        </p>
      </div>
    </div>
  );
}
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext.jsx";
import "./Auth.css";

export default function Signup() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    role: "user",
    pharmacyName: "",
    licenseNumber: "",
    cnic: "",
    address: "", // ✅ Added pharmacy address
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { signup, isAuthenticated, user } = useAuth();
  const navigate = useNavigate();

  // If already logged in, redirect to appropriate page
  React.useEffect(() => {
    if (isAuthenticated && user) {
      if (user.role === "pharmacist") {
        navigate("/pharmacist/dashboard", { replace: true });
      } else if (user.role === "admin") {
        navigate("/admin/dashboard", { replace: true });
      } else {
        navigate("/medzone", { replace: true });
      }
    }
  }, [isAuthenticated, user, navigate]);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleRoleChange = (role) => {
    setFormData({ ...formData, role, pharmacyName: "", licenseNumber: "", cnic: "", address: "" });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (formData.password !== formData.confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (formData.role === "pharmacist") {
      if (!formData.pharmacyName || !formData.licenseNumber || !formData.cnic || !formData.address) {
        setError("Pharmacy name, license number, CNIC, and address are required for pharmacists");
        return;
      }
      const cnicClean = formData.cnic.replace(/-/g, "");
      if (cnicClean.length !== 13 || !/^\d+$/.test(cnicClean)) {
        setError("CNIC must be 13 digits (e.g., 35202-1234567-8)");
        return;
      }
    }

    setLoading(true);

    try {
      const payload = {
        name: formData.name,
        email: formData.email,
        password: formData.password,
        role: formData.role,
      };

      if (formData.role === "pharmacist") {
        payload.pharmacyName = formData.pharmacyName;
        payload.licenseNumber = formData.licenseNumber;
        payload.cnic = formData.cnic.replace(/-/g, "");
        payload.address = formData.address; // ✅ Send address to backend
      }

      const res = await api.post("/auth/signup", payload);

      if (res.data.token && res.data.user) {
        signup({ token: res.data.token, user: res.data.user });

        if (res.data.user.role === "pharmacist") {
          navigate("/pharmacist/dashboard");
        } else {
          navigate("/medzone");
        }
      }
    } catch (err) {
      setError(err.response?.data?.message || "Signup failed");
    } finally {
      setLoading(false);
    }
  };

  const handleCnicChange = (e) => {
    let value = e.target.value.replace(/\D/g, "");
    if (value.length > 13) value = value.slice(0, 13);
    if (value.length > 5) value = value.slice(0, 5) + "-" + value.slice(5);
    if (value.length > 13) value = value.slice(0, 13) + "-" + value.slice(13);
    setFormData({ ...formData, cnic: value });
  };

  return (
    <div className="auth-container signup-page">
      <div className="auth-card signup-card">
        {/* Compact Header */}
        <div className="signup-header">
          <span className="signup-logo">🏥</span>
          <h1>MeDZone</h1>
        </div>

        <h2>Create Account</h2>

        {error && <div className="error-message">{error}</div>}

        <form onSubmit={handleSubmit} className="compact-form">
          {/* Role Selection - Compact */}
          <div className="role-tabs">
            <button
              type="button"
              className={`role-tab ${formData.role === "user" ? "active" : ""}`}
              onClick={() => handleRoleChange("user")}
            >
              👤 User
            </button>
            <button
              type="button"
              className={`role-tab ${formData.role === "pharmacist" ? "active" : ""}`}
              onClick={() => handleRoleChange("pharmacist")}
            >
              💊 Pharmacist
            </button>
          </div>

          {/* Two-column compact layout */}
          <div className="compact-grid">
            <div className="form-group">
              <label>Full Name *</label>
              <input name="name" type="text" value={formData.name} onChange={handleChange} placeholder="Your name" required />
            </div>

            <div className="form-group">
              <label>Email *</label>
              <input name="email" type="email" value={formData.email} onChange={handleChange} placeholder="your@email.com" required />
            </div>

            <div className="form-group">
              <label>Password *</label>
              <input name="password" type="password" value={formData.password} onChange={handleChange} placeholder="Min 6 chars" minLength="6" required />
            </div>

            <div className="form-group">
              <label>Confirm Password *</label>
              <input name="confirmPassword" type="password" value={formData.confirmPassword} onChange={handleChange} placeholder="Same password" required />
            </div>
          </div>

          {/* Pharmacist-only fields - Compact */}
          {formData.role === "pharmacist" && (
            <div className="pharmacist-fields compact-pharma">
              <div className="compact-grid">
                <div className="form-group">
                  <label>Pharmacy Name *</label>
                  <input name="pharmacyName" type="text" value={formData.pharmacyName} onChange={handleChange} placeholder="City Pharmacy" required />
                </div>

                <div className="form-group">
                  <label>License # *</label>
                  <input name="licenseNumber" type="text" value={formData.licenseNumber} onChange={handleChange} placeholder="PH-12345" required />
                </div>

                <div className="form-group">
                  <label>CNIC *</label>
                  <input name="cnic" type="text" value={formData.cnic} onChange={handleCnicChange} placeholder="35202-1234567-8" maxLength="15" required />
                </div>

                <div className="form-group">
                  <label>Pharmacy Address *</label>
                  <input name="address" type="text" value={formData.address} onChange={handleChange} placeholder="123 Main St, Lahore" required />
                </div>
              </div>
            </div>
          )}

          <button type="submit" disabled={loading} className="auth-button">
            {loading ? "Creating..." : "Create Account →"}
          </button>
        </form>

        <p className="auth-footer">
          Already have an account? <a href="/login">Login</a>
        </p>
      </div>
    </div>
  );
}
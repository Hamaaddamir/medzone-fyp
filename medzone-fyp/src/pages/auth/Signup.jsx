import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext.jsx";
import "./Auth.css";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^03\d{9}$/;

export default function Signup() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    contactNumber: "",
    role: "user",
    pharmacyName: "",
    licenseNumber: "",
    cnic: "",
    address: "", // ✅ Added pharmacy address
  });
  const [fieldErrors, setFieldErrors] = useState({});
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
    const { name, value } = e.target;
    setFormData({ ...formData, [name]: value });
    // Clear field error as user types
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: "" }));
    }
  };

  const handleRoleChange = (role) => {
    setFormData({ ...formData, role, pharmacyName: "", licenseNumber: "", cnic: "", address: "" });
    setFieldErrors((prev) => ({
      ...prev,
      pharmacyName: "", licenseNumber: "", cnic: "", address: "",
    }));
  };

  const handleCnicChange = (e) => {
    let value = e.target.value.replace(/\D/g, "");
    if (value.length > 13) value = value.slice(0, 13);
    if (value.length > 5) value = value.slice(0, 5) + "-" + value.slice(5);
    if (value.length > 13) value = value.slice(0, 13) + "-" + value.slice(13);
    setFormData({ ...formData, cnic: value });
    if (fieldErrors.cnic) setFieldErrors((prev) => ({ ...prev, cnic: "" }));
  };

  // ── Validators ──
  const validateName = (value) => {
    if (!value.trim()) return "Name is required";
    if (value.trim().length < 2) return "Name must be at least 2 characters";
    return "";
  };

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

  const validateConfirmPassword = (value) => {
    if (!value) return "Please confirm your password";
    if (value !== formData.password) return "Passwords do not match";
    return "";
  };

  const validatePhone = (value) => {
    if (!value.trim()) return "Phone number is required";
    if (!PHONE_REGEX.test(value.replace(/[\s-]/g, ""))) return "Enter a valid Pakistan number (03XX-XXXXXXX)";
    return "";
  };

  const validateForm = () => {
    const errors = {};
    errors.name = validateName(formData.name);
    errors.email = validateEmail(formData.email);
    errors.password = validatePassword(formData.password);
    errors.confirmPassword = validateConfirmPassword(formData.confirmPassword);
    errors.contactNumber = validatePhone(formData.contactNumber);

    if (formData.role === "pharmacist") {
      errors.pharmacyName = formData.pharmacyName.trim() ? "" : "Pharmacy name is required";
      errors.licenseNumber = formData.licenseNumber.trim() ? "" : "License number is required";
      errors.address = formData.address.trim() ? "" : "Pharmacy address is required";
      const cnicClean = formData.cnic.replace(/-/g, "");
      if (!formData.cnic.trim()) {
        errors.cnic = "CNIC is required";
      } else if (cnicClean.length !== 13 || !/^\d+$/.test(cnicClean)) {
        errors.cnic = "CNIC must be 13 digits (e.g., 35202-1234567-8)";
      } else {
        errors.cnic = "";
      }
    }

    setFieldErrors(errors);
    return !Object.values(errors).some((msg) => msg);
  };

  const handleBlur = (field) => {
    let errorMsg = "";
    switch (field) {
      case "name": errorMsg = validateName(formData.name); break;
      case "email": errorMsg = validateEmail(formData.email); break;
      case "password": errorMsg = validatePassword(formData.password); break;
      case "confirmPassword": errorMsg = validateConfirmPassword(formData.confirmPassword); break;
      case "contactNumber": errorMsg = validatePhone(formData.contactNumber); break;
      case "pharmacyName":
        errorMsg = formData.role === "pharmacist" && !formData.pharmacyName.trim() ? "Pharmacy name is required" : "";
        break;
      case "licenseNumber":
        errorMsg = formData.role === "pharmacist" && !formData.licenseNumber.trim() ? "License number is required" : "";
        break;
      case "address":
        errorMsg = formData.role === "pharmacist" && !formData.address.trim() ? "Pharmacy address is required" : "";
        break;
      case "cnic": {
        if (formData.role !== "pharmacist") break;
        const cnicClean = formData.cnic.replace(/-/g, "");
        if (!formData.cnic.trim()) errorMsg = "CNIC is required";
        else if (cnicClean.length !== 13 || !/^\d+$/.test(cnicClean)) errorMsg = "CNIC must be 13 digits (e.g., 35202-1234567-8)";
        break;
      }
      default: break;
    }
    setFieldErrors((prev) => ({ ...prev, [field]: errorMsg }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!validateForm()) return;

    setLoading(true);

    try {
      const payload = {
        name: formData.name,
        email: formData.email,
        password: formData.password,
        contactNumber: formData.contactNumber,
        role: formData.role,
      };

      if (formData.role === "pharmacist") {
        payload.pharmacyName = formData.pharmacyName;
        payload.licenseNumber = formData.licenseNumber;
        payload.cnic = formData.cnic.replace(/-/g, "");
        payload.address = formData.address; // ✅ Send address to backend
      }

      const res = await api.post("/auth/signup", payload);

      if (res.data.user) {
        signup({ user: res.data.user });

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

  const errorStyle = { color: "#dc2626", fontSize: "0.85rem", marginTop: "4px" };
  const errorInputStyle = { borderColor: "#dc2626" };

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

        <form onSubmit={handleSubmit} className="compact-form" noValidate>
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
              <input
                name="name"
                type="text"
                value={formData.name}
                onChange={handleChange}
                onBlur={() => handleBlur("name")}
                placeholder="Your name"
                required
                style={fieldErrors.name ? errorInputStyle : undefined}
              />
              {fieldErrors.name && <span style={errorStyle}>{fieldErrors.name}</span>}
            </div>

            <div className="form-group">
              <label>Email *</label>
              <input
                name="email"
                type="email"
                value={formData.email}
                onChange={handleChange}
                onBlur={() => handleBlur("email")}
                placeholder="your@email.com"
                required
                style={fieldErrors.email ? errorInputStyle : undefined}
              />
              {fieldErrors.email && <span style={errorStyle}>{fieldErrors.email}</span>}
            </div>

            <div className="form-group">
              <label>Password *</label>
              <input
                name="password"
                type="password"
                value={formData.password}
                onChange={handleChange}
                onBlur={() => handleBlur("password")}
                placeholder="Min 6 chars"
                minLength="6"
                required
                style={fieldErrors.password ? errorInputStyle : undefined}
              />
              {fieldErrors.password && <span style={errorStyle}>{fieldErrors.password}</span>}
            </div>

            <div className="form-group">
              <label>Confirm Password *</label>
              <input
                name="confirmPassword"
                type="password"
                value={formData.confirmPassword}
                onChange={handleChange}
                onBlur={() => handleBlur("confirmPassword")}
                placeholder="Same password"
                required
                style={fieldErrors.confirmPassword ? errorInputStyle : undefined}
              />
              {fieldErrors.confirmPassword && <span style={errorStyle}>{fieldErrors.confirmPassword}</span>}
            </div>

            <div className="form-group">
              <label>Phone Number *</label>
              <input
                name="contactNumber"
                type="tel"
                value={formData.contactNumber}
                onChange={handleChange}
                onBlur={() => handleBlur("contactNumber")}
                placeholder="03XX-XXXXXXX"
                required
                style={fieldErrors.contactNumber ? errorInputStyle : undefined}
              />
              {fieldErrors.contactNumber && <span style={errorStyle}>{fieldErrors.contactNumber}</span>}
            </div>
          </div>

          {/* Pharmacist-only fields - Compact */}
          {formData.role === "pharmacist" && (
            <div className="pharmacist-fields compact-pharma">
              <div className="compact-grid">
                <div className="form-group">
                  <label>Pharmacy Name *</label>
                  <input
                    name="pharmacyName"
                    type="text"
                    value={formData.pharmacyName}
                    onChange={handleChange}
                    onBlur={() => handleBlur("pharmacyName")}
                    placeholder="City Pharmacy"
                    required
                    style={fieldErrors.pharmacyName ? errorInputStyle : undefined}
                  />
                  {fieldErrors.pharmacyName && <span style={errorStyle}>{fieldErrors.pharmacyName}</span>}
                </div>

                <div className="form-group">
                  <label>License # *</label>
                  <input
                    name="licenseNumber"
                    type="text"
                    value={formData.licenseNumber}
                    onChange={handleChange}
                    onBlur={() => handleBlur("licenseNumber")}
                    placeholder="PH-12345"
                    required
                    style={fieldErrors.licenseNumber ? errorInputStyle : undefined}
                  />
                  {fieldErrors.licenseNumber && <span style={errorStyle}>{fieldErrors.licenseNumber}</span>}
                </div>

                <div className="form-group">
                  <label>CNIC *</label>
                  <input
                    name="cnic"
                    type="text"
                    value={formData.cnic}
                    onChange={handleCnicChange}
                    onBlur={() => handleBlur("cnic")}
                    placeholder="35202-1234567-8"
                    maxLength="15"
                    required
                    style={fieldErrors.cnic ? errorInputStyle : undefined}
                  />
                  {fieldErrors.cnic && <span style={errorStyle}>{fieldErrors.cnic}</span>}
                </div>

                <div className="form-group">
                  <label>Pharmacy Address *</label>
                  <input
                    name="address"
                    type="text"
                    value={formData.address}
                    onChange={handleChange}
                    onBlur={() => handleBlur("address")}
                    placeholder="123 Main St, Lahore"
                    required
                    style={fieldErrors.address ? errorInputStyle : undefined}
                  />
                  {fieldErrors.address && <span style={errorStyle}>{fieldErrors.address}</span>}
                </div>
              </div>
            </div>
          )}

          <button type="submit" disabled={loading} className="auth-button">
            {loading ? "Creating..." : "Create Account →"}
          </button>
        </form>

        <p className="auth-footer">
          Already have an account? <Link to="/login">Login</Link>
        </p>
      </div>
    </div>
  );
}
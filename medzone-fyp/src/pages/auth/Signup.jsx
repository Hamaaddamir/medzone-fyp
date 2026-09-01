import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext.jsx";
import "./Auth.css";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^03\d{9}$/;
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

// Wizard steps for pharmacist signup
const STEPS = [
  { num: 1, label: "Account" },
  { num: 2, label: "Pharmacy" },
  { num: 3, label: "Documents" },
];

// Document upload field definitions for pharmacists
const DOCUMENT_FIELDS = [
  { key: "license", label: "Pharmacy License", required: true, accept: "image/jpeg,image/png,application/pdf", hint: "jpg/jpeg/png/pdf" },
  { key: "cnicFront", label: "CNIC Front", required: true, accept: "image/jpeg,image/png", hint: "jpg/jpeg/png" },
  { key: "cnicBack", label: "CNIC Back", required: true, accept: "image/jpeg,image/png", hint: "jpg/jpeg/png" },
  { key: "pharmacyPhoto", label: "Pharmacy Exterior Photo", required: true, accept: "image/jpeg,image/png", hint: "jpg/jpeg/png" },
  { key: "degree", label: "Pharmacist Degree/Certificate", required: false, accept: "image/jpeg,image/png,application/pdf", hint: "jpg/jpeg/png/pdf" },
];

export default function Signup() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    contactNumber: "",
    role: "user",
    businessScale: "",
    pharmacyName: "",
    licenseNumber: "",
    cnic: "",
    address: "", // ✅ Added pharmacy address
  });
  const [documents, setDocuments] = useState({}); // { license: File, cnicFront: File, ... }
  const [docErrors, setDocErrors] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(1); // Current wizard step (pharmacist only)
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
    // Clear documents and reset step when switching roles
    setDocuments({});
    setDocErrors({});
    setStep(1);
    setError("");
  };

  const handleCnicChange = (e) => {
    let value = e.target.value.replace(/\D/g, "");
    if (value.length > 13) value = value.slice(0, 13);
    if (value.length > 5) value = value.slice(0, 5) + "-" + value.slice(5);
    if (value.length > 13) value = value.slice(0, 13) + "-" + value.slice(13);
    setFormData({ ...formData, cnic: value });
    if (fieldErrors.cnic) setFieldErrors((prev) => ({ ...prev, cnic: "" }));
  };

  // ── Document file handling ──
  const handleFileChange = (key, file) => {
    if (!file) {
      setDocuments((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setDocErrors((prev) => ({ ...prev, [key]: "" }));
      return;
    }

    // Validate file type
    const field = DOCUMENT_FIELDS.find((f) => f.key === key);
    const allowedTypes = field.accept.split(",");
    if (!allowedTypes.includes(file.type)) {
      setDocErrors((prev) => ({ ...prev, [key]: `Only ${field.hint} files are allowed` }));
      return;
    }

    // Validate file size (max 5MB)
    if (file.size > MAX_FILE_SIZE) {
      setDocErrors((prev) => ({ ...prev, [key]: "File must be 5MB or smaller" }));
      return;
    }

    setDocuments((prev) => ({ ...prev, [key]: file }));
    setDocErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const handleDrop = (e, key) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileChange(key, file);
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

  // Validate a specific step (returns true if valid)
  const validateStep = (stepNum) => {
    const errors = { ...fieldErrors };

    if (stepNum === 1) {
      errors.name = validateName(formData.name);
      errors.email = validateEmail(formData.email);
      errors.password = validatePassword(formData.password);
      errors.confirmPassword = validateConfirmPassword(formData.confirmPassword);
      errors.contactNumber = validatePhone(formData.contactNumber);
    } else if (stepNum === 2) {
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
    } else if (stepNum === 3) {
      // Validate required documents
      const docErrs = { ...docErrors };
      DOCUMENT_FIELDS.forEach((field) => {
        if (field.required && !documents[field.key]) {
          docErrs[field.key] = "Required";
        }
      });
      setDocErrors(docErrs);
      const hasDocErrors = Object.values(docErrs).some((msg) => msg);
      if (hasDocErrors) {
        setError("Please upload all required documents");
        return false;
      }
      return true;
    }

    setFieldErrors(errors);
    return !Object.values(errors).some((msg) => msg);
  };

  // Full form validation for the final submit (keeps all rules)
  const validateForm = () => {
    const errors = {};
    errors.name = validateName(formData.name);
    errors.email = validateEmail(formData.email);
    errors.password = validatePassword(formData.password);
    errors.confirmPassword = validateConfirmPassword(formData.confirmPassword);
    errors.contactNumber = validatePhone(formData.contactNumber);

    if (formData.role === "pharmacist") {
      errors.businessScale = formData.businessScale ? "" : "Please select a business scale";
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

    if (formData.role === "pharmacist") {
      // Validate required documents
      const docErrs = {};
      DOCUMENT_FIELDS.forEach((field) => {
        if (field.required && !documents[field.key]) {
          docErrs[field.key] = "Required";
        }
      });
      setDocErrors(docErrs);
      if (Object.keys(docErrs).length > 0) {
        setError("Please upload all required documents");
        return false;
      }
    }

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

  // Wizard navigation
  const handleNext = () => {
    setError("");
    if (validateStep(step)) {
      setStep(step + 1);
    }
  };

  const handleBack = () => {
    setError("");
    if (step > 1) setStep(step - 1);
  };

  // Clickable step indicator (only allow going back to previous steps)
  const handleStepClick = (targetStep) => {
    if (targetStep < step) {
      setError("");
      setStep(targetStep);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!validateForm()) return;

    setLoading(true);

    try {
      if (formData.role === "pharmacist") {
        // Pharmacist: send as FormData (multipart/form-data) with files + text fields
        const formDataPayload = new FormData();
        formDataPayload.append("name", formData.name);
        formDataPayload.append("email", formData.email);
        formDataPayload.append("password", formData.password);
        formDataPayload.append("contactNumber", formData.contactNumber);
        formDataPayload.append("role", formData.role);
        formDataPayload.append("businessScale", formData.businessScale);
        formDataPayload.append("pharmacyName", formData.pharmacyName);
        formDataPayload.append("licenseNumber", formData.licenseNumber);
        formDataPayload.append("cnic", formData.cnic.replace(/-/g, ""));
        formDataPayload.append("address", formData.address);

        // Append document files
        DOCUMENT_FIELDS.forEach((field) => {
          if (documents[field.key]) {
            formDataPayload.append(field.key, documents[field.key]);
          }
        });

        const res = await api.post("/auth/signup", formDataPayload, {
          headers: { "Content-Type": "multipart/form-data" },
        });

        // Pharmacist/CEO accounts need admin approval before they can sign in —
        // the backend deliberately returns no token/cookie for this response, so
        // there is nothing here to log in with. Defensively clear any leftover
        // cookie from a previous session in this browser before leaving.
        if (res.data.pendingApproval) {
          await api.post("/auth/logout").catch(() => {});
          navigate("/pending-approval", {
            replace: true,
            state: { message: res.data.message || "Your request is under review." },
          });
        }
      } else {
        // User: send as JSON (unchanged)
        const payload = {
          name: formData.name,
          email: formData.email,
          password: formData.password,
          contactNumber: formData.contactNumber,
          role: formData.role,
        };

        const res = await api.post("/auth/signup", payload);

        if (res.data.user) {
          signup({ user: res.data.user });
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

  // Common input field renderer
  const renderField = ({ name, label, type = "text", value, onChange, onBlur, placeholder }) => {
    return (
      <div className="form-group">
        <label>{label}</label>
        <input
          name={name}
          type={type}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          placeholder={placeholder}
          required
          minLength={name === "password" ? 6 : undefined}
          maxLength={name === "cnic" ? 15 : undefined}
          style={fieldErrors[name] ? errorInputStyle : undefined}
        />
        {fieldErrors[name] && <span style={errorStyle}>{fieldErrors[name]}</span>}
      </div>
    );
  };

  const handleBusinessScaleChange = (scale) => {
    setFormData((prev) => ({ ...prev, businessScale: scale }));
    setFieldErrors((prev) => ({ ...prev, businessScale: "" }));
  };

  // Business Scale selection — selects pharmacist (small) or CEO (large)
  const renderBusinessScale = () => (
    <div className="form-group business-scale-group">
      <label>Business Scale *</label>
      <div className="business-scale-options">
        <label className={`business-scale-option ${formData.businessScale === "small" ? "active" : ""}`}>
          <input type="radio" name="businessScale" value="small" checked={formData.businessScale === "small"} onChange={() => handleBusinessScaleChange("small")} />
          <span className="business-scale-title">Small Scale</span>
          <span className="business-scale-desc">Single pharmacy, I manage everything myself (Basic Plan)</span>
        </label>
        <label className={`business-scale-option ${formData.businessScale === "large" ? "active" : ""}`}>
          <input type="radio" name="businessScale" value="large" checked={formData.businessScale === "large"} onChange={() => handleBusinessScaleChange("large")} />
          <span className="business-scale-title">Large Scale</span>
          <span className="business-scale-desc">Multiple branches, I need employees &amp; advanced reports (Enterprise Plan)</span>
        </label>
      </div>
      {fieldErrors.businessScale && <span style={errorStyle}>{fieldErrors.businessScale}</span>}
    </div>
  );

  // ├─ Step 1: Account Info
  const renderStep1 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">Account Info</div>
      {renderBusinessScale()}
      <div className="compact-grid">
        {renderField({
          name: "name", label: "Full Name *", value: formData.name,
          onChange: handleChange, onBlur: () => handleBlur("name"), placeholder: "Your name",
        })}
        {renderField({
          name: "email", label: "Email *", type: "email", value: formData.email,
          onChange: handleChange, onBlur: () => handleBlur("email"), placeholder: "your@email.com",
        })}
        {renderField({
          name: "password", label: "Password *", type: "password", value: formData.password,
          onChange: handleChange, onBlur: () => handleBlur("password"), placeholder: "Min 6 chars",
        })}
        {renderField({
          name: "confirmPassword", label: "Confirm Password *", type: "password", value: formData.confirmPassword,
          onChange: handleChange, onBlur: () => handleBlur("confirmPassword"), placeholder: "Same password",
        })}
        {renderField({
          name: "contactNumber", label: "Phone Number *", type: "tel", value: formData.contactNumber,
          onChange: handleChange, onBlur: () => handleBlur("contactNumber"), placeholder: "03XX-XXXXXXX",
        })}
      </div>
      <div className="wizard-actions">
        <button type="button" className="wizard-btn-next" onClick={handleNext}>Next →</button>
      </div>
    </div>
  );

  // ├─ Step 2: Pharmacy Details
  const renderStep2 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">Pharmacy Details</div>
      <div className="compact-grid">
        {renderField({
          name: "pharmacyName", label: "Pharmacy Name *", value: formData.pharmacyName,
          onChange: handleChange, onBlur: () => handleBlur("pharmacyName"), placeholder: "City Pharmacy",
        })}
        {renderField({
          name: "licenseNumber", label: "License # *", value: formData.licenseNumber,
          onChange: handleChange, onBlur: () => handleBlur("licenseNumber"), placeholder: "PH-12345",
        })}
        {renderField({
          name: "cnic", label: "CNIC *", value: formData.cnic,
          onChange: handleCnicChange, onBlur: () => handleBlur("cnic"), placeholder: "35202-1234567-8",
        })}
        {renderField({
          name: "address", label: "Pharmacy Address *", value: formData.address,
          onChange: handleChange, onBlur: () => handleBlur("address"), placeholder: "123 Main St, Lahore",
        })}
      </div>
      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleBack}>← Back</button>
        <button type="button" className="wizard-btn-next" onClick={handleNext}>Next →</button>
      </div>
    </div>
  );

  // ├─ Step 3: Verification Documents
  const renderStep3 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Verification Documents
        <span className="wizard-step-subtitle">Upload clear images or PDFs for admin review</span>
      </div>

      <div className="documents-grid">
        {DOCUMENT_FIELDS.map((field) => {
          const file = documents[field.key];
          const isImage = file && file.type.startsWith("image/");
          const previewUrl = file && isImage ? URL.createObjectURL(file) : null;
          return (
            <div key={field.key} className="document-upload-field">
              <label className="document-label">
                {field.label} {field.required ? "*" : ""}
              </label>
              <div
                className={`document-upload-box ${docErrors[field.key] ? "has-error" : ""}`}
                onClick={() => document.getElementById(`doc-${field.key}`)?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, field.key)}
              >
                <input
                  id={`doc-${field.key}`}
                  type="file"
                  accept={field.accept}
                  style={{ display: "none" }}
                  onChange={(e) => handleFileChange(field.key, e.target.files?.[0])}
                />
                {file ? (
                  <div className="document-file-preview">
                    {previewUrl ? (
                      <img src={previewUrl} alt={field.label} className="document-thumbnail" />
                    ) : (
                      <div className="document-pdf-icon">📄</div>
                    )}
                    <span className="document-file-name">{file.name}</span>
                    <span className="document-remove" onClick={(e) => { e.stopPropagation(); handleFileChange(field.key, null); }}>✕</span>
                  </div>
                ) : (
                  <div className="document-upload-placeholder">
                    <span className="document-upload-icon">📤</span>
                    <span>Click or drag & drop</span>
                    <span className="document-hint">{field.hint} · Max 5MB</span>
                  </div>
                )}
              </div>
              {docErrors[field.key] && (
                <span className="document-error">{docErrors[field.key]}</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleBack}>← Back</button>
        <button type="submit" disabled={loading} className="wizard-btn-next">
          {loading ? (
            <>
              <span className="auth-spinner"></span> Uploading...
            </>
          ) : (
            "Create Account →"
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="auth-container signup-page">
      <div className="auth-card signup-card">
        {/* Compact Header */}
        <div className="signup-header">
          <span className="signup-logo">🏥</span>
          <h1>MeDZone</h1>
        </div>

        <h2>Create Account</h2>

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

        {error && <div className="error-message">{error}</div>}

        {/* Step indicator (pharmacist only) */}
        {formData.role === "pharmacist" && (
          <div className="wizard-indicator">
            {STEPS.map((s) => {
              const isActive = step === s.num;
              const isCompleted = s.num < step;
              return (
                <React.Fragment key={s.num}>
                  {s.num > 1 && <div className={`wizard-line ${s.num <= step ? "completed" : ""}`} />}
                  <button
                    type="button"
                    className={`wizard-dot ${isActive ? "active" : ""} ${isCompleted ? "completed" : ""}`}
                    onClick={() => handleStepClick(s.num)}
                    disabled={s.num > step}
                    title={isCompleted ? `Go back to ${s.label}` : s.label}
                  >
                    {isCompleted ? "✓" : s.num}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        )}

        <form onSubmit={handleSubmit} className="compact-form" noValidate>
          {formData.role === "pharmacist" ? (
            <>
              {step === 1 && renderStep1()}
              {step === 2 && renderStep2()}
              {step === 3 && renderStep3()}
            </>
          ) : (
            /* ── User flow (unchanged single-page) ── */
            <>
              <div className="compact-grid">
                {renderField({
                  name: "name", label: "Full Name *", value: formData.name,
                  onChange: handleChange, onBlur: () => handleBlur("name"), placeholder: "Your name",
                })}
                {renderField({
                  name: "email", label: "Email *", type: "email", value: formData.email,
                  onChange: handleChange, onBlur: () => handleBlur("email"), placeholder: "your@email.com",
                })}
                {renderField({
                  name: "password", label: "Password *", type: "password", value: formData.password,
                  onChange: handleChange, onBlur: () => handleBlur("password"), placeholder: "Min 6 chars",
                })}
                {renderField({
                  name: "confirmPassword", label: "Confirm Password *", type: "password", value: formData.confirmPassword,
                  onChange: handleChange, onBlur: () => handleBlur("confirmPassword"), placeholder: "Same password",
                })}
                {renderField({
                  name: "contactNumber", label: "Phone Number *", type: "tel", value: formData.contactNumber,
                  onChange: handleChange, onBlur: () => handleBlur("contactNumber"), placeholder: "03XX-XXXXXXX",
                })}
              </div>
              <button type="submit" disabled={loading} className="auth-button">
                {loading ? "Creating..." : "Create Account →"}
              </button>
            </>
          )}
        </form>

        <p className="auth-footer">
          Already have an account? <Link to="/login">Login</Link>
        </p>
      </div>
    </div>
  );
}

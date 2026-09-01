import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api";
import "../auth/Auth.css";

// Same rules as pages/auth/Signup.jsx, so a value that passes this form cannot
// then be rejected by the backend for a format the user was never told about.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^03\d{9}$/;
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB, matching multer's limit

const STEPS = [
  { num: 1, label: "Personal" },
  { num: 2, label: "Documents" },
  { num: 3, label: "Banking" },
  { num: 4, label: "Vehicle" },
];

const IMAGE_ACCEPT = "image/jpeg,image/png";
const DOC_ACCEPT = "image/jpeg,image/png,application/pdf";

// Step 1 carries the rider's own photo; step 2 carries the paperwork. Split so
// each step can be validated on its own before the user moves on.
const PHOTO_FIELD = {
  key: "photo",
  label: "Your Photo",
  accept: IMAGE_ACCEPT,
  hint: "jpg/jpeg/png",
};

const DOCUMENT_FIELDS = [
  { key: "cnicFront", label: "CNIC Front", accept: IMAGE_ACCEPT, hint: "jpg/jpeg/png" },
  { key: "cnicBack", label: "CNIC Back", accept: IMAGE_ACCEPT, hint: "jpg/jpeg/png" },
  { key: "license", label: "Driving License", accept: DOC_ACCEPT, hint: "jpg/jpeg/png/pdf" },
  { key: "bikeRegistration", label: "Vehicle Registration", accept: DOC_ACCEPT, hint: "jpg/jpeg/png/pdf" },
  { key: "guarantorCnic", label: "Guarantor CNIC", accept: IMAGE_ACCEPT, hint: "jpg/jpeg/png" },
];

const ALL_FILE_FIELDS = [PHOTO_FIELD, ...DOCUMENT_FIELDS];

const VEHICLE_TYPES = [
  { value: "bike", label: "Bike" },
  { value: "scooter", label: "Scooter" },
  { value: "car", label: "Car" },
];

const ZONES = ["DHA", "Gulberg", "Model Town", "Johar Town", "Bahria Town", "Cantt", "Faisal Town"];

const errorStyle = { color: "#dc2626", fontSize: "0.85rem", marginTop: "4px", display: "block" };
const okStyle = { color: "#059669", fontSize: "0.85rem", marginTop: "4px", display: "block" };
const hintStyle = { color: "#6b7280", fontSize: "0.8rem", marginTop: "4px", display: "block" };
const errorInputStyle = { borderColor: "#dc2626" };

export default function RiderSignup() {
  const [formData, setFormData] = useState({
    name: "",
    phone: "",
    email: "",
    password: "",
    address: "",
    guarantorPhone: "",
    bankAccount: "",
    jazzCash: "",
    easyPaisa: "",
    vehicleType: "bike",
    zone: "",
  });
  const [files, setFiles] = useState({}); // { cnicFront: File, ... }
  const [fileErrors, setFileErrors] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  // null = not checked, true/false = available
  const [phoneAvailable, setPhoneAvailable] = useState(null);
  const [phoneChecking, setPhoneChecking] = useState(false);

  // Object URLs for the six previews. Held in a ref and revoked on unmount:
  // this form can hold six images at once, so leaking a blob per re-render is
  // worth avoiding even though the shorter pharmacist form gets away with it.
  const previewUrls = useRef({});

  useEffect(() => {
    const urls = previewUrls.current;
    return () => {
      Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const previewFor = (key, file) => {
    if (!file || !file.type.startsWith("image/")) return null;
    const cached = previewUrls.current[key];
    if (cached?.file === file) return cached.url;
    if (cached?.url) URL.revokeObjectURL(cached.url);
    const url = URL.createObjectURL(file);
    previewUrls.current[key] = { file, url };
    return url;
  };

  // ── Debounced phone availability ──────────────────────────────────────────
  useEffect(() => {
    const phone = formData.phone.replace(/[\s-]/g, "");
    if (!PHONE_REGEX.test(phone)) {
      setPhoneAvailable(null);
      setPhoneChecking(false);
      return undefined;
    }

    setPhoneChecking(true);
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get("/rider/check-phone", { params: { phone } });
        if (active) setPhoneAvailable(res.data?.available !== false);
      } catch {
        // A failed check must not block the form — the backend re-checks on
        // submit and returns a field-level 400 if the number is taken.
        if (active) setPhoneAvailable(null);
      } finally {
        if (active) setPhoneChecking(false);
      }
    }, 400);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [formData.phone]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: "" }));
  };

  const handleFileChange = (key, file) => {
    if (!file) {
      setFiles((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setFileErrors((prev) => ({ ...prev, [key]: "" }));
      return;
    }

    const field = ALL_FILE_FIELDS.find((f) => f.key === key);
    if (!field.accept.split(",").includes(file.type)) {
      setFileErrors((prev) => ({ ...prev, [key]: `Only ${field.hint} files are allowed` }));
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setFileErrors((prev) => ({ ...prev, [key]: "File must be 5MB or smaller" }));
      return;
    }

    setFiles((prev) => ({ ...prev, [key]: file }));
    setFileErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const handleDrop = (e, key) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileChange(key, file);
  };

  // ── Validators ────────────────────────────────────────────────────────────
  const validatePhoneValue = (value) => {
    if (!value.trim()) return "Phone number is required";
    if (!PHONE_REGEX.test(value.replace(/[\s-]/g, ""))) {
      return "Enter a valid Pakistan number (03XX-XXXXXXX)";
    }
    return "";
  };

  const validateStep = (stepNum) => {
    const errors = {};
    const fileErrs = {};

    if (stepNum === 1) {
      if (!formData.name.trim()) errors.name = "Name is required";
      else if (formData.name.trim().length < 2) errors.name = "Name must be at least 2 characters";

      errors.phone = validatePhoneValue(formData.phone);
      if (!errors.phone && phoneAvailable === false) {
        errors.phone = "A rider is already registered with this number";
      }

      if (!formData.email.trim()) errors.email = "Email is required";
      else if (!EMAIL_REGEX.test(formData.email.trim())) errors.email = "Please enter a valid email address";

      if (!formData.password) errors.password = "Password is required";
      else if (formData.password.length < 6) errors.password = "Password must be at least 6 characters";

      if (!formData.address.trim()) errors.address = "Address is required";

      if (!files.photo) fileErrs.photo = "Your photo is required";
    }

    if (stepNum === 2) {
      DOCUMENT_FIELDS.forEach((field) => {
        if (!files[field.key]) fileErrs[field.key] = `${field.label} is required`;
      });
      errors.guarantorPhone = validatePhoneValue(formData.guarantorPhone);
    }

    if (stepNum === 3) {
      const hasBanking = [formData.bankAccount, formData.jazzCash, formData.easyPaisa]
        .some((v) => v.trim());
      if (!hasBanking) {
        errors.banking = "Provide at least one payout method so you can be paid";
      }
      // Wallet numbers are phone numbers; validate any that were filled in.
      ["jazzCash", "easyPaisa"].forEach((key) => {
        if (formData[key].trim() && !PHONE_REGEX.test(formData[key].replace(/[\s-]/g, ""))) {
          errors[key] = "Enter a valid Pakistan number (03XX-XXXXXXX)";
        }
      });
    }

    if (stepNum === 4) {
      if (!VEHICLE_TYPES.some((v) => v.value === formData.vehicleType)) {
        errors.vehicleType = "Select a vehicle type";
      }
      if (!formData.zone) errors.zone = "Select your delivery zone";
    }

    const cleanedErrors = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
    setFieldErrors((prev) => ({ ...prev, ...errors }));
    setFileErrors((prev) => ({ ...prev, ...fileErrs }));

    return Object.keys(cleanedErrors).length === 0 && Object.keys(fileErrs).length === 0;
  };

  const handleNext = () => {
    if (validateStep(step)) setStep(step + 1);
  };

  const handleBack = () => {
    if (step > 1) setStep(step - 1);
  };

  const handleStepClick = (targetStep) => {
    if (targetStep < step) setStep(targetStep);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    // Re-validate every step, not just the last: a user can reach step 4 and
    // then clear a field on an earlier one by navigating back.
    for (let s = 1; s <= STEPS.length; s += 1) {
      if (!validateStep(s)) {
        setStep(s);
        return;
      }
    }

    setLoading(true);
    try {
      const payload = new FormData();
      payload.append("name", formData.name.trim());
      payload.append("phone", formData.phone.replace(/[\s-]/g, ""));
      payload.append("email", formData.email.trim());
      payload.append("password", formData.password);
      payload.append("address", formData.address.trim());
      payload.append("guarantorPhone", formData.guarantorPhone.replace(/[\s-]/g, ""));
      payload.append("bankAccount", formData.bankAccount.trim());
      payload.append("jazzCash", formData.jazzCash.replace(/[\s-]/g, ""));
      payload.append("easyPaisa", formData.easyPaisa.replace(/[\s-]/g, ""));
      payload.append("vehicleType", formData.vehicleType);
      payload.append("zone", formData.zone);

      ALL_FILE_FIELDS.forEach((field) => {
        if (files[field.key]) payload.append(field.key, files[field.key]);
      });

      await api.post("/rider/signup", payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      // No token comes back — the account is unusable until an admin approves it,
      // so there is no session to establish here.
      setSubmitted(true);
    } catch (err) {
      setError(err.response?.data?.message || "Signup failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // ── Renderers ─────────────────────────────────────────────────────────────
  const renderField = ({ name, label, type = "text", placeholder, autoComplete }) => (
    <div className="form-group">
      <label>{label}</label>
      <input
        name={name}
        type={type}
        value={formData[name]}
        onChange={handleChange}
        onBlur={() => validateStep(step)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        style={fieldErrors[name] ? errorInputStyle : undefined}
      />
      {fieldErrors[name] && <span style={errorStyle}>{fieldErrors[name]}</span>}
    </div>
  );

  const renderUpload = (field) => {
    const file = files[field.key];
    const preview = previewFor(field.key, file);
    return (
      <div key={field.key} className="document-upload-field">
        <label className="document-label">{field.label} *</label>
        <div
          className={`document-upload-box ${fileErrors[field.key] ? "has-error" : ""}`}
          onClick={() => document.getElementById(`rider-doc-${field.key}`)?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => handleDrop(e, field.key)}
        >
          <input
            id={`rider-doc-${field.key}`}
            type="file"
            accept={field.accept}
            style={{ display: "none" }}
            onChange={(e) => handleFileChange(field.key, e.target.files?.[0])}
          />
          {file ? (
            <div className="document-file-preview">
              {preview ? (
                <img src={preview} alt={field.label} className="document-thumbnail" />
              ) : (
                <div className="document-pdf-icon">📄</div>
              )}
              <span className="document-file-name">{file.name}</span>
              <span
                className="document-remove"
                onClick={(e) => {
                  e.stopPropagation();
                  handleFileChange(field.key, null);
                }}
              >
                ✕
              </span>
            </div>
          ) : (
            <div className="document-upload-placeholder">
              <span className="document-upload-icon">📤</span>
              <span>Click or drag &amp; drop</span>
              <span className="document-hint">{field.hint} · Max 5MB</span>
            </div>
          )}
        </div>
        {fileErrors[field.key] && <span className="document-error">{fileErrors[field.key]}</span>}
      </div>
    );
  };

  const renderStep1 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Personal Information
        <span className="wizard-step-subtitle">Tell us who you are</span>
      </div>

      <div className="compact-grid">
        {renderField({ name: "name", label: "Full Name", placeholder: "As printed on your CNIC", autoComplete: "name" })}

        <div className="form-group">
          <label>Phone Number</label>
          <input
            name="phone"
            type="tel"
            value={formData.phone}
            onChange={handleChange}
            onBlur={() => validateStep(1)}
            placeholder="03XXXXXXXXX"
            autoComplete="tel"
            style={fieldErrors.phone ? errorInputStyle : undefined}
          />
          {fieldErrors.phone ? (
            <span style={errorStyle}>{fieldErrors.phone}</span>
          ) : phoneChecking ? (
            <span style={hintStyle}>Checking availability…</span>
          ) : phoneAvailable === true ? (
            <span style={okStyle}>✓ This number is available</span>
          ) : phoneAvailable === false ? (
            <span style={errorStyle}>A rider is already registered with this number</span>
          ) : null}
        </div>

        {renderField({ name: "email", label: "Email", type: "email", placeholder: "you@example.com", autoComplete: "email" })}
        {renderField({ name: "password", label: "Password", type: "password", placeholder: "At least 6 characters", autoComplete: "new-password" })}
      </div>

      {renderField({ name: "address", label: "Home Address", placeholder: "House, street, area, city", autoComplete: "street-address" })}

      <div className="documents-grid">{renderUpload(PHOTO_FIELD)}</div>

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-next" onClick={handleNext}>
          Continue →
        </button>
      </div>
    </div>
  );

  const renderStep2 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Documents
        <span className="wizard-step-subtitle">Upload clear images or PDFs for admin review</span>
      </div>

      <div className="documents-grid">{DOCUMENT_FIELDS.map(renderUpload)}</div>

      {renderField({
        name: "guarantorPhone",
        label: "Guarantor Phone Number",
        type: "tel",
        placeholder: "03XXXXXXXXX",
      })}

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleBack}>
          ← Back
        </button>
        <button type="button" className="wizard-btn-next" onClick={handleNext}>
          Continue →
        </button>
      </div>
    </div>
  );

  const renderStep3 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Payout Details
        <span className="wizard-step-subtitle">At least one — this is how your earnings reach you</span>
      </div>

      {renderField({ name: "bankAccount", label: "Bank Account / IBAN", placeholder: "PK00 0000 0000 0000 0000" })}
      {renderField({ name: "jazzCash", label: "JazzCash Number", type: "tel", placeholder: "03XXXXXXXXX" })}
      {renderField({ name: "easyPaisa", label: "EasyPaisa Number", type: "tel", placeholder: "03XXXXXXXXX" })}

      {fieldErrors.banking && <div className="error-message">{fieldErrors.banking}</div>}

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleBack}>
          ← Back
        </button>
        <button type="button" className="wizard-btn-next" onClick={handleNext}>
          Continue →
        </button>
      </div>
    </div>
  );

  const renderStep4 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Vehicle &amp; Zone
        <span className="wizard-step-subtitle">Where and how you will be delivering</span>
      </div>

      <div className="compact-grid">
        <div className="form-group">
          <label>Vehicle Type</label>
          <select
            name="vehicleType"
            value={formData.vehicleType}
            onChange={handleChange}
            style={fieldErrors.vehicleType ? errorInputStyle : undefined}
          >
            {VEHICLE_TYPES.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
          {fieldErrors.vehicleType && <span style={errorStyle}>{fieldErrors.vehicleType}</span>}
        </div>

        <div className="form-group">
          <label>Delivery Zone</label>
          <select
            name="zone"
            value={formData.zone}
            onChange={handleChange}
            style={fieldErrors.zone ? errorInputStyle : undefined}
          >
            <option value="">Select a zone…</option>
            {ZONES.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          {fieldErrors.zone && <span style={errorStyle}>{fieldErrors.zone}</span>}
        </div>
      </div>

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleBack}>
          ← Back
        </button>
        <button type="submit" disabled={loading} className="wizard-btn-next">
          {loading ? (
            <>
              <span className="auth-spinner"></span> Submitting…
            </>
          ) : (
            "Submit Application →"
          )}
        </button>
      </div>
    </div>
  );

  // ── Success screen ────────────────────────────────────────────────────────
  if (submitted) {
    return (
      <div className="auth-container signup-page">
        <div className="auth-card signup-card">
          <div className="signup-header">
            <span className="signup-logo">🛵</span>
            <h1>MeDZone</h1>
          </div>

          <div style={{ textAlign: "center", padding: "16px 8px 8px" }}>
            <div
              style={{
                width: "76px",
                height: "76px",
                margin: "0 auto 18px",
                borderRadius: "50%",
                background: "linear-gradient(135deg, #10b981, #059669)",
                color: "#fff",
                fontSize: "38px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 8px 22px rgba(16,185,129,0.35)",
              }}
            >
              ✓
            </div>

            <h2 style={{ marginBottom: "10px" }}>Pending Admin Approval</h2>
            <p style={{ color: "#6b7280", fontSize: "0.92rem", lineHeight: 1.6, maxWidth: "420px", margin: "0 auto" }}>
              Thanks — your rider application has been submitted. Our team will review your
              documents and you will be notified by email once your account is approved. You
              will not be able to sign in until then.
            </p>

            <div
              style={{
                marginTop: "22px",
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                borderRadius: "10px",
                padding: "12px 14px",
                fontSize: "0.85rem",
                color: "#065f46",
                textAlign: "left",
              }}
            >
              <strong>What happens next?</strong>
              <br />
              An admin checks your CNIC, license, vehicle registration and guarantor details.
              This usually takes 1–2 working days.
            </div>

            <div className="auth-footer" style={{ marginTop: "24px" }}>
              Already approved? <Link to="/login">Sign in</Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-container signup-page">
      <div className="auth-card signup-card">
        <div className="signup-header">
          <span className="signup-logo">🛵</span>
          <h1>MeDZone</h1>
        </div>

        <h2>Become a Rider</h2>

        {error && <div className="error-message">{error}</div>}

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

        <form onSubmit={handleSubmit} className="compact-form" noValidate>
          {step === 1 && renderStep1()}
          {step === 2 && renderStep2()}
          {step === 3 && renderStep3()}
          {step === 4 && renderStep4()}
        </form>

        <div className="auth-footer">
          Already have an account? <Link to="/login">Sign in</Link>
        </div>
      </div>
    </div>
  );
}

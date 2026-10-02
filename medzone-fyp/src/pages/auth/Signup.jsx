import React, { useState } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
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

// Wizard steps for rider signup
const RIDER_STEPS = [
  { num: 1, label: "Personal" },
  { num: 2, label: "Vehicle & Zone" },
  { num: 3, label: "Payout" },
  { num: 4, label: "Documents" },
];

const RIDER_IMAGE_ACCEPT = "image/jpeg,image/png";
const RIDER_DOC_ACCEPT = "image/jpeg,image/png,application/pdf";

const RIDER_PHOTO_FIELD = {
  key: "photo",
  label: "Passport-size Photo",
  accept: RIDER_IMAGE_ACCEPT,
  hint: "jpg/jpeg/png",
};

// Document upload field definitions for riders. Field names/paths must match
// riderUploadFields + DOCUMENT_PATHS in backend/routes/rider.js exactly.
const RIDER_DOCUMENT_FIELDS = [
  { key: "cnicFront", label: "CNIC Front", accept: RIDER_IMAGE_ACCEPT, hint: "jpg/jpeg/png" },
  { key: "cnicBack", label: "CNIC Back", accept: RIDER_IMAGE_ACCEPT, hint: "jpg/jpeg/png" },
  { key: "license", label: "Driving License", accept: RIDER_DOC_ACCEPT, hint: "jpg/jpeg/png/pdf" },
  { key: "bikeRegistration", label: "Vehicle Registration", accept: RIDER_DOC_ACCEPT, hint: "jpg/jpeg/png/pdf" },
  { key: "guarantorCnic", label: "Guarantor CNIC", accept: RIDER_IMAGE_ACCEPT, hint: "jpg/jpeg/png" },
];

const RIDER_ALL_FILE_FIELDS = [RIDER_PHOTO_FIELD, ...RIDER_DOCUMENT_FIELDS];

const RIDER_VEHICLE_TYPES = [
  { value: "bike", label: "Bike" },
  { value: "scooter", label: "Scooter" },
  { value: "car", label: "Car" },
];

const INITIAL_RIDER_DATA = {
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
};

export default function Signup() {
  const location = useLocation();
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    contactNumber: "",
    role: location.state?.presetRole === "rider" ? "rider" : "user",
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

  // Rider signup: kept as its own state slice (separate field names/files from
  // the pharmacist wizard above) rather than folding into `formData`/`documents`.
  const [riderData, setRiderData] = useState(INITIAL_RIDER_DATA);
  const [riderFiles, setRiderFiles] = useState({}); // { photo: File, cnicFront: File, ... }
  const [riderFileErrors, setRiderFileErrors] = useState({});
  const [riderFieldErrors, setRiderFieldErrors] = useState({});
  const [riderStep, setRiderStep] = useState(1);
  // null = not checked, true/false = available
  const [riderPhoneAvailable, setRiderPhoneAvailable] = useState(null);
  const [riderPhoneChecking, setRiderPhoneChecking] = useState(false);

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

  // Debounced phone availability check, scoped to riders (mirrors the backend's
  // rider-only uniqueness check for `phone`).
  React.useEffect(() => {
    if (formData.role !== "rider") return undefined;
    const phone = riderData.phone.replace(/[\s-]/g, "");
    if (!PHONE_REGEX.test(phone)) {
      setRiderPhoneAvailable(null);
      setRiderPhoneChecking(false);
      return undefined;
    }

    setRiderPhoneChecking(true);
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get("/rider/check-phone", { params: { phone } });
        if (active) setRiderPhoneAvailable(res.data?.available !== false);
      } catch {
        // A failed check must not block the form — the backend re-checks on
        // submit and returns a field-level 400 if the number is taken.
        if (active) setRiderPhoneAvailable(null);
      } finally {
        if (active) setRiderPhoneChecking(false);
      }
    }, 400);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [formData.role, riderData.phone]);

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
    // Same reset for the rider wizard, so switching tabs never leaks state
    // between roles.
    setRiderData(INITIAL_RIDER_DATA);
    setRiderFiles({});
    setRiderFileErrors({});
    setRiderFieldErrors({});
    setRiderStep(1);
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

  // ── Document file handling (pharmacist) ──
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

  // ── Document file handling (rider) ──
  const handleRiderFileChange = (key, file) => {
    if (!file) {
      setRiderFiles((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setRiderFileErrors((prev) => ({ ...prev, [key]: "" }));
      return;
    }

    const field = RIDER_ALL_FILE_FIELDS.find((f) => f.key === key);
    if (!field.accept.split(",").includes(file.type)) {
      setRiderFileErrors((prev) => ({ ...prev, [key]: `Only ${field.hint} files are allowed` }));
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setRiderFileErrors((prev) => ({ ...prev, [key]: "File must be 5MB or smaller" }));
      return;
    }

    setRiderFiles((prev) => ({ ...prev, [key]: file }));
    setRiderFileErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const handleRiderDrop = (e, key) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleRiderFileChange(key, file);
  };

  const handleRiderChange = (e) => {
    const { name, value } = e.target;
    setRiderData((prev) => ({ ...prev, [name]: value }));
    if (riderFieldErrors[name]) setRiderFieldErrors((prev) => ({ ...prev, [name]: "" }));
  };

  // ── Validators (pharmacist / user) ──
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

  // ── Validators (rider) ──
  const validateRiderPhoneValue = (value) => {
    if (!value.trim()) return "Phone number is required";
    if (!PHONE_REGEX.test(value.replace(/[\s-]/g, ""))) {
      return "Enter a valid Pakistan number (03XX-XXXXXXX)";
    }
    return "";
  };

  const validateRiderStep = (stepNum) => {
    const errors = {};
    const fileErrs = {};

    if (stepNum === 1) {
      if (!riderData.name.trim()) errors.name = "Name is required";
      else if (riderData.name.trim().length < 2) errors.name = "Name must be at least 2 characters";

      errors.phone = validateRiderPhoneValue(riderData.phone);
      if (!errors.phone && riderPhoneAvailable === false) {
        errors.phone = "A rider is already registered with this number";
      }

      if (!riderData.email.trim()) errors.email = "Email is required";
      else if (!EMAIL_REGEX.test(riderData.email.trim())) errors.email = "Please enter a valid email address";

      if (!riderData.password) errors.password = "Password is required";
      else if (riderData.password.length < 6) errors.password = "Password must be at least 6 characters";

      if (!riderData.address.trim()) errors.address = "Address is required";
    }

    if (stepNum === 2) {
      if (!RIDER_VEHICLE_TYPES.some((v) => v.value === riderData.vehicleType)) {
        errors.vehicleType = "Select a vehicle type";
      }
      if (!riderData.zone.trim()) errors.zone = "Enter your delivery zone";
    }

    if (stepNum === 3) {
      const hasBanking = [riderData.bankAccount, riderData.jazzCash, riderData.easyPaisa]
        .some((v) => v.trim());
      if (!hasBanking) {
        errors.banking = "At least one payout method is required";
      }
      // Wallet numbers are phone numbers; validate any that were filled in.
      ["jazzCash", "easyPaisa"].forEach((key) => {
        if (riderData[key].trim() && !PHONE_REGEX.test(riderData[key].replace(/[\s-]/g, ""))) {
          errors[key] = "Enter a valid Pakistan number (03XX-XXXXXXX)";
        }
      });
    }

    if (stepNum === 4) {
      RIDER_ALL_FILE_FIELDS.forEach((field) => {
        if (!riderFiles[field.key]) fileErrs[field.key] = `${field.label} is required`;
      });
      errors.guarantorPhone = validateRiderPhoneValue(riderData.guarantorPhone);
    }

    const cleanedErrors = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
    setRiderFieldErrors((prev) => ({ ...prev, ...errors }));
    setRiderFileErrors((prev) => ({ ...prev, ...fileErrs }));

    return Object.keys(cleanedErrors).length === 0 && Object.keys(fileErrs).length === 0;
  };

  // Wizard navigation (pharmacist)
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

  // Wizard navigation (rider)
  const handleRiderNext = () => {
    setError("");
    if (validateRiderStep(riderStep)) setRiderStep(riderStep + 1);
  };

  const handleRiderBack = () => {
    setError("");
    if (riderStep > 1) setRiderStep(riderStep - 1);
  };

  const handleRiderStepClick = (targetStep) => {
    if (targetStep < riderStep) {
      setError("");
      setRiderStep(targetStep);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (formData.role === "rider") {
      // Re-validate every step, not just the last: a user can reach step 4 and
      // then clear a field on an earlier one by navigating back.
      for (let s = 1; s <= RIDER_STEPS.length; s += 1) {
        if (!validateRiderStep(s)) {
          setRiderStep(s);
          return;
        }
      }

      setLoading(true);
      try {
        const payload = new FormData();
        payload.append("name", riderData.name.trim());
        payload.append("phone", riderData.phone.replace(/[\s-]/g, ""));
        payload.append("email", riderData.email.trim());
        payload.append("password", riderData.password);
        payload.append("address", riderData.address.trim());
        payload.append("guarantorPhone", riderData.guarantorPhone.replace(/[\s-]/g, ""));
        payload.append("bankAccount", riderData.bankAccount.trim());
        payload.append("jazzCash", riderData.jazzCash.replace(/[\s-]/g, ""));
        payload.append("easyPaisa", riderData.easyPaisa.replace(/[\s-]/g, ""));
        payload.append("vehicleType", riderData.vehicleType);
        payload.append("zone", riderData.zone.trim());

        RIDER_ALL_FILE_FIELDS.forEach((field) => {
          if (riderFiles[field.key]) payload.append(field.key, riderFiles[field.key]);
        });

        const res = await api.post("/rider/signup", payload, {
          headers: { "Content-Type": "multipart/form-data" },
        });

        // No token comes back — the account is unusable until an admin
        // approves it, so there is no session to establish here.
        navigate("/pending-approval", {
          replace: true,
          state: { message: res.data?.message || "Your request is under review." },
        });
      } catch (err) {
        setError(err.response?.data?.message || "Signup failed. Please try again.");
      } finally {
        setLoading(false);
      }
      return;
    }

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
          signup({ user: res.data.user, token: res.data.token });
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
  const okStyle = { color: "#059669", fontSize: "0.85rem", marginTop: "4px", display: "block" };
  const hintStyle = { color: "#6b7280", fontSize: "0.8rem", marginTop: "4px", display: "block" };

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

  // Common rider input field renderer (own copy: reads/writes riderData + riderFieldErrors)
  const renderRiderField = ({ name, label, type = "text", placeholder, autoComplete }) => (
    <div className="form-group">
      <label>{label}</label>
      <input
        name={name}
        type={type}
        value={riderData[name]}
        onChange={handleRiderChange}
        onBlur={() => validateRiderStep(riderStep)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        style={riderFieldErrors[name] ? errorInputStyle : undefined}
      />
      {riderFieldErrors[name] && <span style={errorStyle}>{riderFieldErrors[name]}</span>}
    </div>
  );

  const renderRiderUpload = (field) => {
    const file = riderFiles[field.key];
    const isImage = file && file.type.startsWith("image/");
    const previewUrl = file && isImage ? URL.createObjectURL(file) : null;
    return (
      <div key={field.key} className="document-upload-field">
        <label className="document-label">{field.label} *</label>
        <div
          className={`document-upload-box ${riderFileErrors[field.key] ? "has-error" : ""}`}
          onClick={() => document.getElementById(`rider-doc-${field.key}`)?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => handleRiderDrop(e, field.key)}
        >
          <input
            id={`rider-doc-${field.key}`}
            type="file"
            accept={field.accept}
            style={{ display: "none" }}
            onChange={(e) => handleRiderFileChange(field.key, e.target.files?.[0])}
          />
          {file ? (
            <div className="document-file-preview">
              {previewUrl ? (
                <img src={previewUrl} alt={field.label} className="document-thumbnail" />
              ) : (
                <div className="document-pdf-icon">📄</div>
              )}
              <span className="document-file-name">{file.name}</span>
              <span
                className="document-remove"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRiderFileChange(field.key, null);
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
        {riderFileErrors[field.key] && <span className="document-error">{riderFileErrors[field.key]}</span>}
      </div>
    );
  };

  // ├─ Rider Step 1: Personal Info
  const renderRiderStep1 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">Personal Information</div>
      <div className="compact-grid">
        {renderRiderField({ name: "name", label: "Full Name *", placeholder: "As printed on your CNIC", autoComplete: "name" })}
        {renderRiderField({ name: "email", label: "Email *", type: "email", placeholder: "you@example.com", autoComplete: "email" })}
        {renderRiderField({ name: "password", label: "Password *", type: "password", placeholder: "At least 6 characters", autoComplete: "new-password" })}

        <div className="form-group">
          <label>Phone Number *</label>
          <input
            name="phone"
            type="tel"
            value={riderData.phone}
            onChange={handleRiderChange}
            onBlur={() => validateRiderStep(1)}
            placeholder="03XXXXXXXXX"
            autoComplete="tel"
            style={riderFieldErrors.phone ? errorInputStyle : undefined}
          />
          {riderFieldErrors.phone ? (
            <span style={errorStyle}>{riderFieldErrors.phone}</span>
          ) : riderPhoneChecking ? (
            <span style={hintStyle}>Checking availability…</span>
          ) : riderPhoneAvailable === true ? (
            <span style={okStyle}>✓ This number is available</span>
          ) : riderPhoneAvailable === false ? (
            <span style={errorStyle}>A rider is already registered with this number</span>
          ) : null}
        </div>
      </div>

      {renderRiderField({ name: "address", label: "Address *", placeholder: "House, street, area, city", autoComplete: "street-address" })}

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-next" onClick={handleRiderNext}>Next →</button>
      </div>
    </div>
  );

  // ├─ Rider Step 2: Vehicle & Zone
  const renderRiderStep2 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">Vehicle &amp; Zone</div>
      <div className="compact-grid">
        <div className="form-group">
          <label>Vehicle Type *</label>
          <select
            name="vehicleType"
            value={riderData.vehicleType}
            onChange={handleRiderChange}
            style={riderFieldErrors.vehicleType ? errorInputStyle : undefined}
          >
            {RIDER_VEHICLE_TYPES.map((v) => (
              <option key={v.value} value={v.value}>{v.label}</option>
            ))}
          </select>
          {riderFieldErrors.vehicleType && <span style={errorStyle}>{riderFieldErrors.vehicleType}</span>}
        </div>

        {renderRiderField({ name: "zone", label: "Zone/Area Preference *", placeholder: "e.g. DHA, Lahore" })}
      </div>

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleRiderBack}>← Back</button>
        <button type="button" className="wizard-btn-next" onClick={handleRiderNext}>Next →</button>
      </div>
    </div>
  );

  // ├─ Rider Step 3: Payout Details
  const renderRiderStep3 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Payout Details
        <span className="wizard-step-subtitle">At least one — this is how your earnings reach you</span>
      </div>

      {renderRiderField({ name: "bankAccount", label: "Bank Account Number", placeholder: "PK00 0000 0000 0000 0000" })}
      {renderRiderField({ name: "jazzCash", label: "JazzCash Number", type: "tel", placeholder: "03XXXXXXXXX" })}
      {renderRiderField({ name: "easyPaisa", label: "EasyPaisa Number", type: "tel", placeholder: "03XXXXXXXXX" })}

      {riderFieldErrors.banking && <div className="error-message">{riderFieldErrors.banking}</div>}

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleRiderBack}>← Back</button>
        <button type="button" className="wizard-btn-next" onClick={handleRiderNext}>Next →</button>
      </div>
    </div>
  );

  // ├─ Rider Step 4: Documents
  const renderRiderStep4 = () => (
    <div className="wizard-step fade-in">
      <div className="wizard-step-title">
        Documents
        <span className="wizard-step-subtitle">Upload clear images or PDFs for admin review</span>
      </div>

      <div className="documents-grid">{RIDER_ALL_FILE_FIELDS.map(renderRiderUpload)}</div>

      {renderRiderField({ name: "guarantorPhone", label: "Guarantor Phone Number *", type: "tel", placeholder: "03XXXXXXXXX" })}

      <div className="wizard-actions">
        <button type="button" className="wizard-btn-back" onClick={handleRiderBack}>← Back</button>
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
          <button
            type="button"
            className={`role-tab ${formData.role === "rider" ? "active" : ""}`}
            onClick={() => handleRoleChange("rider")}
          >
            🛵 Rider
          </button>
        </div>

        {error && <div className="error-message">{error}</div>}

        {/* Step indicator (pharmacist / rider only) */}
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

        {formData.role === "rider" && (
          <div className="wizard-indicator">
            {RIDER_STEPS.map((s) => {
              const isActive = riderStep === s.num;
              const isCompleted = s.num < riderStep;
              return (
                <React.Fragment key={s.num}>
                  {s.num > 1 && <div className={`wizard-line ${s.num <= riderStep ? "completed" : ""}`} />}
                  <button
                    type="button"
                    className={`wizard-dot ${isActive ? "active" : ""} ${isCompleted ? "completed" : ""}`}
                    onClick={() => handleRiderStepClick(s.num)}
                    disabled={s.num > riderStep}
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
          ) : formData.role === "rider" ? (
            <>
              {riderStep === 1 && renderRiderStep1()}
              {riderStep === 2 && renderRiderStep2()}
              {riderStep === 3 && renderRiderStep3()}
              {riderStep === 4 && renderRiderStep4()}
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

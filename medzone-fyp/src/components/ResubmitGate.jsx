import { useState } from "react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { showToast } from "../utils/toastStore";

/**
 * Hook to determine whether the document-resubmission gate is active for the
 * logged-in user. Only pending (unapproved) pharmacist/ceo accounts that an
 * admin has explicitly flagged are locked.
 */
export const useResubmitLock = () => {
  const { user } = useAuth();
  const gateApplies = !!user && (user.role === "pharmacist" || user.role === "ceo");
  const locked = gateApplies && user.isApproved === false && user.resubmitRequired === true;
  return { locked };
};

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

// Mirrors the signup contract in pages/auth/Signup.jsx and the multer field
// names in backend/routes/auth.js — the resubmit endpoint writes the same shape.
const DOCUMENT_FIELDS = [
  { key: "license", label: "Pharmacy License", accept: "image/jpeg,image/png,application/pdf", hint: "jpg/jpeg/png/pdf" },
  { key: "cnicFront", label: "CNIC Front", accept: "image/jpeg,image/png", hint: "jpg/jpeg/png" },
  { key: "cnicBack", label: "CNIC Back", accept: "image/jpeg,image/png", hint: "jpg/jpeg/png" },
  { key: "pharmacyPhoto", label: "Pharmacy Exterior Photo", accept: "image/jpeg,image/png", hint: "jpg/jpeg/png" },
  { key: "degree", label: "Pharmacist Degree/Certificate", accept: "image/jpeg,image/png,application/pdf", hint: "jpg/jpeg/png/pdf" },
];

const pageStyle = {
  background: "#f0f2f5",
  minHeight: "calc(100vh - 62px)",
  padding: "40px 20px",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

const cardStyle = {
  background: "#fff",
  border: "1px solid #e5e7eb",
  borderRadius: "16px",
  boxShadow: "0 4px 20px rgba(0,0,0,0.06)",
  maxWidth: "680px",
  margin: "0 auto",
  padding: "36px 32px",
};

const labelStyle = {
  display: "block",
  fontSize: "0.78rem",
  fontWeight: 600,
  color: "#374151",
  marginBottom: "6px",
};

const inputStyle = {
  width: "100%",
  padding: "10px 12px",
  borderRadius: "8px",
  border: "1px solid #e2e8f0",
  fontSize: "0.9rem",
  boxSizing: "border-box",
  fontFamily: "inherit",
};

const uploadBoxStyle = (hasError) => ({
  border: `2px dashed ${hasError ? "#dc2626" : "#10b981"}`,
  background: hasError ? "#fef2f2" : "#f9fafb",
  borderRadius: "12px",
  minHeight: "74px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: "10px",
  textAlign: "center",
  position: "relative",
});

/**
 * Full-dashboard blocker shown when an admin has asked a pending pharmacist or
 * CEO to re-upload their verification documents. Replaces the dashboard content
 * entirely — the layout keeps only its header so the user can still log out.
 */
const ResubmitGate = () => {
  const { user, refreshUser } = useAuth();
  const [licenseNumber, setLicenseNumber] = useState(user?.licenseNumber || "");
  const [documents, setDocuments] = useState({});
  const [docErrors, setDocErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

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
    const field = DOCUMENT_FIELDS.find((f) => f.key === key);
    const allowedTypes = field.accept.split(",");
    if (!allowedTypes.includes(file.type)) {
      setDocErrors((prev) => ({ ...prev, [key]: `Only ${field.hint} files are allowed` }));
      return;
    }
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    if (Object.keys(documents).length === 0) {
      showToast({ title: "Please upload at least one document before resubmitting.", variant: "warning" });
      return;
    }

    setSubmitting(true);
    try {
      const payload = new FormData();
      if (licenseNumber.trim()) payload.append("licenseNumber", licenseNumber.trim());
      DOCUMENT_FIELDS.forEach((field) => {
        if (documents[field.key]) payload.append(field.key, documents[field.key]);
      });

      await api.put(`/admin/pharmacy-records/${user._id}/resubmit`, payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      showToast({ title: "Documents resubmitted. Awaiting admin approval.", variant: "success" });
      await refreshUser();
    } catch (err) {
      showToast({ title: err.response?.data?.message || "Failed to resubmit documents. Please try again.", variant: "warning" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <div style={{ textAlign: "center", marginBottom: "24px" }}>
          <div style={{ fontSize: "3rem", marginBottom: "8px" }}>📄</div>
          <h2 style={{ fontSize: "1.5rem", fontWeight: 800, color: "#111827", margin: "0 0 8px" }}>
            Document Resubmission Required
          </h2>
          <p style={{ color: "#6b7280", fontSize: "0.95rem", margin: 0 }}>
            Admin has requested you re-upload your documents.
          </p>
        </div>

        {user?.resubmitNotes && (
          <p style={{ background: "#fef3c7", border: "1px solid #f59e0b", color: "#92400e",
            padding: "12px 14px", borderRadius: "10px", fontSize: "0.88rem", lineHeight: 1.5 }}>
            <strong>Reason:</strong> {user.resubmitNotes}
          </p>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ margin: "20px 0" }}>
            <label style={labelStyle} htmlFor="resubmit-license">License Number</label>
            <input
              id="resubmit-license"
              type="text"
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              placeholder="PH-12345"
              style={inputStyle}
            />
          </div>

          <p style={{ fontSize: "0.82rem", color: "#6b7280", marginBottom: "12px" }}>
            Upload the documents the admin asked for. Anything you leave blank keeps the file already on record.
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            {DOCUMENT_FIELDS.map((field) => {
              const file = documents[field.key];
              const isImage = file && file.type.startsWith("image/");
              const previewUrl = file && isImage ? URL.createObjectURL(file) : null;
              return (
                <div key={field.key}>
                  <label style={labelStyle}>{field.label}</label>
                  <div
                    style={uploadBoxStyle(!!docErrors[field.key])}
                    onClick={() => document.getElementById(`resubmit-doc-${field.key}`)?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleDrop(e, field.key)}
                  >
                    <input
                      id={`resubmit-doc-${field.key}`}
                      type="file"
                      accept={field.accept}
                      style={{ display: "none" }}
                      onChange={(e) => handleFileChange(field.key, e.target.files?.[0])}
                    />
                    {file ? (
                      <div style={{ position: "relative", width: "100%" }}>
                        {previewUrl ? (
                          <img src={previewUrl} alt={field.label}
                            style={{ maxWidth: "56px", maxHeight: "56px", borderRadius: "6px", display: "block", margin: "0 auto 4px" }} />
                        ) : (
                          <div style={{ fontSize: "1.6rem" }}>📄</div>
                        )}
                        <span style={{ fontSize: "0.7rem", color: "#374151", wordBreak: "break-all" }}>{file.name}</span>
                        <span
                          onClick={(e) => { e.stopPropagation(); handleFileChange(field.key, null); }}
                          style={{ position: "absolute", top: "-10px", right: "-6px", width: "18px", height: "18px",
                            borderRadius: "50%", background: "#ef4444", color: "#fff", fontSize: "11px",
                            display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                        >
                          ✕
                        </span>
                      </div>
                    ) : (
                      <div style={{ color: "#6b7280", fontSize: "0.72rem" }}>
                        <div style={{ fontSize: "1.1rem" }}>📤</div>
                        <div>Click or drag &amp; drop</div>
                        <div style={{ color: "#9ca3af", fontSize: "0.66rem" }}>{field.hint} · Max 5MB</div>
                      </div>
                    )}
                  </div>
                  {docErrors[field.key] && (
                    <span style={{ color: "#dc2626", fontSize: "0.72rem" }}>{docErrors[field.key]}</span>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={submitting}
            style={{
              width: "100%",
              marginTop: "22px",
              background: "linear-gradient(135deg, #059669, #10b981)",
              color: "#fff",
              border: "none",
              borderRadius: "10px",
              padding: "13px 28px",
              fontSize: "1rem",
              fontWeight: 700,
              cursor: submitting ? "not-allowed" : "pointer",
              opacity: submitting ? 0.6 : 1,
              boxShadow: "0 4px 14px rgba(16,185,129,0.3)",
            }}
          >
            {submitting ? "Uploading…" : "Resubmit Documents"}
          </button>
        </form>
      </div>
    </div>
  );
};

export default ResubmitGate;

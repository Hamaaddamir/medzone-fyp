import { useState } from "react";
import orderService from "../../services/order.service";

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const ACCEPTED_TYPES = "image/jpeg,image/png,application/pdf";

// Shared prescription-upload widget used by every checkout surface (single-item
// modals in PharmacyDetail.jsx/medicines.jsx/Emergency.jsx, and CheckoutPage.jsx).
// Reports the uploaded file's URL to the parent via onChange; the parent is
// responsible for gating "Place Order" until a URL is present.
const PrescriptionUpload = ({ prescriptionUrl, onChange }) => {
  const [fileName, setFileName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");

    const allowedTypes = ACCEPTED_TYPES.split(",");
    if (!allowedTypes.includes(file.type)) {
      setError("Only jpg/png/pdf files are allowed");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError("File must be 5MB or smaller");
      return;
    }

    setUploading(true);
    try {
      const res = await orderService.uploadPrescription(file);
      setFileName(file.name);
      onChange(res.prescriptionUrl);
    } catch (err) {
      setError(err?.message || "Failed to upload prescription");
      onChange("");
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = () => {
    setFileName("");
    onChange("");
  };

  return (
    <div className="modal-form-group" style={{ marginTop: "4px" }}>
      <label style={{ color: "#dc2626", fontWeight: 700 }}>Prescription Required *</label>
      <div
        style={{
          border: `1px dashed ${error ? "#dc2626" : "#f59e0b"}`,
          background: "#fffbeb",
          borderRadius: "10px",
          padding: "12px",
          fontSize: "0.85rem",
        }}
      >
        {prescriptionUrl ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
            <span style={{ color: "#059669", fontWeight: 600 }}>✅ {fileName || "Prescription uploaded"}</span>
            <button type="button" onClick={handleRemove} style={{ color: "#dc2626", background: "none", border: "none", cursor: "pointer", fontWeight: 700 }}>
              Remove
            </button>
          </div>
        ) : (
          <>
            <p style={{ margin: "0 0 8px", color: "#92400e" }}>
              One or more items require a prescription. Please upload it to continue.
            </p>
            <input type="file" accept={ACCEPTED_TYPES} onChange={handleFileChange} disabled={uploading} />
            {uploading && <span style={{ marginLeft: "8px", color: "#6b7280" }}>Uploading...</span>}
          </>
        )}
        {error && <div style={{ color: "#dc2626", marginTop: "6px" }}>{error}</div>}
      </div>
    </div>
  );
};

export default PrescriptionUpload;

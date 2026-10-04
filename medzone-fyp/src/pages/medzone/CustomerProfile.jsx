import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext.jsx";
import { showToast } from "../../utils/toastStore";

function CustomerProfile() {
  const { user, updateUser } = useAuth();

  const [form, setForm] = useState({
    name: user?.name || "",
    email: user?.email || "",
    phone: user?.phone || "",
    address: user?.address || "",
  });
  const [saving, setSaving] = useState(false);

  const handleChange = (e) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put("/auth/updatedetails", {
        name: form.name.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
      });
      showToast({ title: "Profile updated!", variant: "success" });
      updateUser({
        name: form.name.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
      });
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to update profile. Please try again.";
      showToast({ title: msg, variant: "warning" });
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    width: "100%",
    padding: "10px 12px",
    border: "2px solid #e5e7eb",
    borderRadius: "10px",
    fontSize: "0.9rem",
    color: "#111827",
    background: "#f9fafb",
    transition: "all 0.2s",
    boxSizing: "border-box",
    fontFamily: "inherit",
  };

  const labelStyle = {
    display: "block",
    fontSize: "0.82rem",
    fontWeight: 600,
    color: "#374151",
    marginBottom: "5px",
  };

  const fieldWrapStyle = { marginBottom: "14px" };

  return (
    <div
      style={{
        animation: "pageFadeIn 0.3s ease",
        minHeight: "60vh",
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "32px 16px",
        background: "#f4f6f8",
      }}
    >
      <div
        style={{
          background: "#ffffff",
          border: "1px solid #e5e7eb",
          borderRadius: "14px",
          boxShadow: "0 4px 12px rgba(0,0,0,0.06)",
          padding: "24px",
          width: "100%",
          maxWidth: "600px",
        }}
      >
        <h2 style={{ fontSize: "1.4rem", fontWeight: 700, color: "#111827", margin: "0 0 4px" }}>
          👤 My Profile
        </h2>
        <p style={{ fontSize: "0.85rem", color: "#6b7280", margin: "0 0 20px" }}>
          Update your personal details below.
        </p>

        <form onSubmit={handleSave}>
          <div style={fieldWrapStyle}>
            <label htmlFor="profile-name" style={labelStyle}>Name</label>
            <input
              id="profile-name"
              type="text"
              name="name"
              value={form.name}
              onChange={handleChange}
              style={inputStyle}
            />
          </div>

          <div style={fieldWrapStyle}>
            <label htmlFor="profile-email" style={labelStyle}>Email</label>
            <input
              id="profile-email"
              type="email"
              name="email"
              value={form.email}
              readOnly
              disabled
              style={{ ...inputStyle, background: "#e5e7eb", color: "#6b7280", cursor: "not-allowed" }}
            />
          </div>

          <div style={fieldWrapStyle}>
            <label htmlFor="profile-phone" style={labelStyle}>Phone</label>
            <input
              id="profile-phone"
              type="text"
              name="phone"
              placeholder="03XX-XXXXXXX"
              value={form.phone}
              onChange={handleChange}
              style={inputStyle}
            />
          </div>

          <div style={fieldWrapStyle}>
            <label htmlFor="profile-address" style={labelStyle}>Address</label>
            <textarea
              id="profile-address"
              name="address"
              rows={3}
              placeholder="Enter your address"
              value={form.address}
              onChange={handleChange}
              style={{ ...inputStyle, resize: "vertical" }}
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            style={{
              width: "100%",
              background: "linear-gradient(135deg, #059669, #10b981)",
              color: "#ffffff",
              border: "none",
              padding: "12px",
              borderRadius: "10px",
              fontSize: "0.95rem",
              fontWeight: 700,
              cursor: saving ? "not-allowed" : "pointer",
              opacity: saving ? 0.7 : 1,
              boxShadow: "0 6px 18px rgba(16, 185, 129, 0.3)",
              fontFamily: "inherit",
            }}
          >
            {saving ? "Saving…" : "Save Changes"}
          </button>
        </form>

        <Link
          to="/medzone"
          style={{
            display: "inline-block",
            marginTop: "16px",
            fontSize: "0.85rem",
            color: "#059669",
            fontWeight: 600,
            textDecoration: "none",
          }}
        >
          ← Back to Home
        </Link>
      </div>
    </div>
  );
}

export default CustomerProfile;
import { useEffect, useState, useCallback } from "react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { showToast } from "../utils/toastStore";
import { confirmAction } from "../utils/confirmStore";

// Both names together, but not doubled up when a branch has no distinct
// branchName of its own yet (the backend falls back branchName to
// pharmacyName for older branches, so the two can be identical).
const bothNames = (m) =>
  m.pharmacyName && m.branchName && m.branchName !== m.pharmacyName
    ? `${m.pharmacyName} — ${m.branchName}`
    : (m.branchName || m.pharmacyName || "—");

const fmtDate = (d) => {
  if (!d) return "N/A";
  const date = new Date(d);
  return isNaN(date.getTime()) ? "N/A" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
const fmtRs = (n) => "Rs " + (Number(n) || 0).toLocaleString();

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

// Manager document upload slots — sent under these exact FormData field names
const DOCUMENT_FIELDS = [
  { key: "managerDegree", label: "Degree Certificate", accept: "image/jpeg,image/png,application/pdf", hint: "jpg/png/pdf" },
  { key: "managerLicense", label: "Pharmacy License", accept: "image/jpeg,image/png,application/pdf", hint: "jpg/png/pdf" },
  { key: "managerIdProof", label: "ID Proof", accept: "image/jpeg,image/png,application/pdf", hint: "jpg/png/pdf" },
];

const EMPTY_REQUEST_FORM = {
  branchName: "",
  branchAddress: "",
  managerName: "",
  managerEmail: "",
  managerPhone: "",
  managerDegree: "",
  managerLicenseNumber: "",
};

const statusBadgeStyle = (status) => {
  if (status === "approved") return { background: "#d1fae5", color: "#065f46" };
  if (status === "rejected") return { background: "#fee2e2", color: "#991b1b" };
  if (status === "resubmit_required") return { background: "#fef3c7", color: "#92400e" };
  return { background: "#fef3c7", color: "#92400e" };
};

const CeoBranches = () => {
  const { user } = useAuth();
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resetId, setResetId] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [actionLoading, setActionLoading] = useState({});
  const [teamManager, setTeamManager] = useState(null);
  const [teamCashiers, setTeamCashiers] = useState([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState("");

  // Branch request modal state
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestForm, setRequestForm] = useState(EMPTY_REQUEST_FORM);
  const [requestDocs, setRequestDocs] = useState({}); // { managerDegree: File, ... }
  // Re-upload flow for a request the admin sent back — mirrors the pharmacist
  // ResubmitGate, just scoped to one branch request instead of the account.
  const [resubmitTarget, setResubmitTarget] = useState(null);
  const [resubmitDocs, setResubmitDocs] = useState({});
  const [resubmitting, setResubmitting] = useState(false);
  const [docErrors, setDocErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  // My branch requests
  const [myRequests, setMyRequests] = useState([]);
  const [requestsLoading, setRequestsLoading] = useState(true);

  const fetchBranches = useCallback(async () => {
    try {
      const res = await api.get("/ceo/branches");
      setBranches(res.data?.data || []);
      setError("");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load branches");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchMyRequests = useCallback(async () => {
    try {
      const res = await api.get("/branch-requests/my");
      setMyRequests(res.data?.data || []);
    } catch {
      // Non-fatal — leave requests list empty on failure
    } finally {
      setRequestsLoading(false);
    }
  }, []);

  useEffect(() => { fetchBranches(); }, [fetchBranches]);
  useEffect(() => { fetchMyRequests(); }, [fetchMyRequests]);

  const toggleManager = async (m) => {
    setActionLoading((p) => ({ ...p, [m._id]: "toggle" }));
    try {
      await api.patch(`/ceo/managers/${m._id}/toggle`);
      showToast({ title: m.isActive ? "Manager deactivated" : "Manager activated", variant: "success" });
      await fetchBranches();
    } catch (err) {
      showToast({ title: err?.response?.data?.message || "Failed to update manager", variant: "warning" });
    } finally {
      setActionLoading((p) => ({ ...p, [m._id]: "" }));
    }
  };

  const resetPassword = async (m) => {
    if (!newPassword || newPassword.length < 6) {
      showToast({ title: "New password must be at least 6 characters.", variant: "warning" });
      return;
    }
    setActionLoading((p) => ({ ...p, [m._id]: "reset" }));
    try {
      await api.put(`/ceo/managers/${m._id}/reset-password`, { newPassword });
      showToast({ title: "Password reset successfully", variant: "success" });
      setResetId(null);
      setNewPassword("");
    } catch (err) {
      showToast({ title: err?.response?.data?.message || "Failed to reset password", variant: "warning" });
    } finally {
      setActionLoading((p) => ({ ...p, [m._id]: "" }));
    }
  };

  const removeManager = async (m) => {
    const confirmed = await confirmAction({
      title: `Remove ${m.managerName}?`,
      message: "This removes the branch too. This cannot be undone.",
      confirmText: "Remove",
      cancelText: "Cancel",
      danger: true,
    });
    if (!confirmed) return;
    setActionLoading((p) => ({ ...p, [m._id]: "remove" }));
    try {
      await api.delete(`/ceo/managers/${m._id}`);
      showToast({ title: "Manager removed", variant: "success" });
      await fetchBranches();
    } catch (err) {
      showToast({ title: err?.response?.data?.message || "Failed to remove manager", variant: "warning" });
    } finally {
      setActionLoading((p) => ({ ...p, [m._id]: "" }));
    }
  };

  const inputStyle = { width: "100%", padding: "10px 12px", border: "1px solid #e2e8f0", borderRadius: "8px",
    fontSize: "13px", boxSizing: "border-box", outline: "none" };

  const openTeam = async (m) => {
    setTeamManager(m);
    setTeamCashiers([]);
    setTeamError("");
    setTeamLoading(true);
    try {
      const res = await api.get(`/ceo/managers/${m._id}/employees`);
      setTeamCashiers(res.data?.data || []);
    } catch (err) {
      setTeamError(err?.response?.data?.message || "Failed to load team");
      showToast({ title: err?.response?.data?.message || "Failed to load team", variant: "warning" });
    } finally {
      setTeamLoading(false);
    }
  };

  const closeTeam = () => {
    setTeamManager(null);
    setTeamCashiers([]);
    setTeamError("");
    setTeamLoading(false);
  };

  // ── Branch request modal handlers ──
  const openRequestModal = () => {
    setRequestForm(EMPTY_REQUEST_FORM);
    setRequestDocs({});
    setDocErrors({});
    setSubmitError("");
    setShowRequestModal(true);
  };

  const closeRequestModal = () => {
    if (submitting) return;
    setShowRequestModal(false);
  };

  const handleRequestChange = (e) => setRequestForm((p) => ({ ...p, [e.target.name]: e.target.value }));

  const handleDocFile = (key, file) => {
    if (!file) {
      setRequestDocs((prev) => {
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
    setRequestDocs((prev) => ({ ...prev, [key]: file }));
    setDocErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const handleDocDrop = (e, key) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleDocFile(key, file);
  };

  const handleSubmitRequest = async (e) => {
    e.preventDefault();
    setSubmitError("");

    const { branchName, managerName, managerEmail, managerPhone, managerDegree, managerLicenseNumber } = requestForm;
    if (!branchName.trim() || !managerName.trim() || !managerEmail.trim() || !managerPhone.trim() || !managerDegree.trim() || !managerLicenseNumber.trim()) {
      setSubmitError("Please fill in all required fields.");
      return;
    }
    const missingDoc = DOCUMENT_FIELDS.find((f) => !requestDocs[f.key]);
    if (missingDoc) {
      setSubmitError(`Please upload the ${missingDoc.label}.`);
      return;
    }

    setSubmitting(true);
    try {
      const payload = new FormData();
      Object.entries(requestForm).forEach(([key, value]) => payload.append(key, value));
      DOCUMENT_FIELDS.forEach((field) => {
        if (requestDocs[field.key]) payload.append(field.key, requestDocs[field.key]);
      });

      await api.post("/branch-requests", payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      showToast({ title: "Branch request submitted — awaiting admin approval", variant: "success" });
      setShowRequestModal(false);
      await fetchMyRequests();
    } catch (err) {
      const msg = err?.response?.data?.message || "Failed to submit branch request";
      setSubmitError(msg);
      showToast({ title: msg, variant: "warning" });
    } finally {
      setSubmitting(false);
    }
  };

  const submitResubmission = async () => {
    if (!resubmitTarget) return;
    if (Object.keys(resubmitDocs).length === 0) {
      showToast({ title: "Please upload at least one document before resubmitting.", variant: "warning" });
      return;
    }
    setResubmitting(true);
    try {
      const payload = new FormData();
      DOCUMENT_FIELDS.forEach((field) => {
        if (resubmitDocs[field.key]) payload.append(field.key, resubmitDocs[field.key]);
      });

      await api.put(`/branch-requests/${resubmitTarget._id}/resubmit`, payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      showToast({ title: "Documents resubmitted. Awaiting admin approval.", variant: "success" });
      setResubmitTarget(null);
      setResubmitDocs({});
      await fetchMyRequests();
    } catch (err) {
      showToast({ title: err?.response?.data?.message || "Failed to resubmit documents. Please try again.", variant: "warning" });
    } finally {
      setResubmitting(false);
    }
  };

  // Requests the admin has sent back — drives the banner below.
  const needsResubmission = myRequests.filter((r) => r.status === "resubmit_required");

  return (
    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      background: "#f0f2f5", minHeight: "100vh", padding: "24px" }}>
      <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
        {/* Same alert pattern the pharmacist sees when their signup documents are
            sent back — one visible, actionable prompt per affected request. */}
        {needsResubmission.length > 0 && (
          <div style={{ background: "#fffbeb", border: "2px solid #fcd34d", borderRadius: "12px",
            padding: "16px 18px", marginBottom: "20px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "9px", fontWeight: 800,
              color: "#92400e", marginBottom: "8px", fontSize: "0.98rem" }}>
              <span style={{ fontSize: "1.2rem" }}>⚠️</span>
              Document resubmission required
            </div>
            {needsResubmission.map((r) => (
              <div key={r._id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                gap: "12px", flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid #fde68a" }}>
                <div style={{ color: "#78350f", fontSize: "0.88rem", flex: "1 1 300px" }}>
                  <strong>{r.branchName}</strong>
                  {r.resubmitNotes ? ` — ${r.resubmitNotes}` : " — the admin needs new documents for this branch."}
                </div>
                <button onClick={() => { setResubmitTarget(r); setResubmitDocs({}); }}
                  style={{ background: "#f59e0b", color: "#fff", border: "none", borderRadius: "9px",
                    padding: "9px 18px", fontWeight: 700, fontSize: "0.86rem", cursor: "pointer" }}>
                  Re-upload Documents
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: "16px", marginBottom: "24px" }}>
          <div>
            <h1 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#111827", margin: 0 }}>My Branches</h1>
            <p style={{ color: "#6b7280", margin: "4px 0 0", fontSize: "0.95rem" }}>Manage your branch managers</p>
          </div>
          <button onClick={openRequestModal}
            style={{ background: "linear-gradient(135deg,#16a34a,#22c55e)", color: "#fff", border: "none",
              borderRadius: "10px", padding: "12px 20px", fontSize: "0.95rem", fontWeight: 700, cursor: "pointer",
              boxShadow: "0 4px 12px rgba(34,197,94,.3)" }}>
            + Add New Branch
          </button>
        </div>

        {/* My Branch Requests */}
        <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb",
          boxShadow: "0 2px 10px rgba(0,0,0,0.04)", marginBottom: "24px", overflow: "hidden" }}>
          <div style={{ padding: "16px 20px", borderBottom: "1px solid #f3f4f6" }}>
            <h3 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#111827", margin: 0 }}>My Branch Requests</h3>
          </div>
          {requestsLoading ? (
            <div style={{ padding: "20px", color: "#9ca3af", fontSize: "0.9rem" }}>Loading…</div>
          ) : myRequests.length === 0 ? (
            <div style={{ padding: "24px 20px", color: "#9ca3af", fontSize: "0.9rem", textAlign: "center" }}>
              No branch requests yet. Click "+ Add New Branch" to submit one.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
                <thead>
                  <tr style={{ background: "#f9fafb", textAlign: "left" }}>
                    <th style={{ padding: "10px 20px", color: "#6b7280", fontWeight: 700 }}>Branch Name</th>
                    <th style={{ padding: "10px 20px", color: "#6b7280", fontWeight: 700 }}>Manager Email</th>
                    <th style={{ padding: "10px 20px", color: "#6b7280", fontWeight: 700 }}>Status</th>
                    <th style={{ padding: "10px 20px", color: "#6b7280", fontWeight: 700 }}>Admin Notes</th>
                    <th style={{ padding: "10px 20px", color: "#6b7280", fontWeight: 700 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {myRequests.map((r) => (
                    <tr key={r._id} style={{ borderTop: "1px solid #f3f4f6" }}>
                      <td style={{ padding: "10px 20px", color: "#111827", fontWeight: 600 }}>{r.branchName}</td>
                      <td style={{ padding: "10px 20px", color: "#374151" }}>{r.managerEmail}</td>
                      <td style={{ padding: "10px 20px" }}>
                        <span style={{ ...statusBadgeStyle(r.status), padding: "3px 10px", borderRadius: "999px",
                          fontSize: "0.75rem", fontWeight: 700, textTransform: "capitalize" }}>
                          {r.status === "approved" ? "Active" : r.status === "resubmit_required" ? "Resubmit Required" : r.status}
                        </span>
                      </td>
                      <td style={{ padding: "10px 20px", color: "#9ca3af" }}>{r.adminNotes || "—"}</td>
                      <td style={{ padding: "10px 20px" }}>
                        {r.status === "resubmit_required" ? (
                          <button onClick={() => { setResubmitTarget(r); setResubmitDocs({}); }}
                            style={{ background: "#f59e0b", color: "#fff", border: "none", borderRadius: "8px",
                              padding: "6px 14px", fontWeight: 700, fontSize: "0.78rem", cursor: "pointer" }}>
                            Re-upload
                          </button>
                        ) : (
                          <span style={{ color: "#d1d5db" }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {loading && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: "16px" }}>
            {[0, 1, 2].map((i) => (
              <div key={i} style={{ background: "#fff", borderRadius: "14px", padding: "20px",
                border: "1px solid #e5e7eb", animation: "ceo-pulse 1.4s ease-in-out infinite" }}>
                <div style={{ height: "18px", background: "#e5e7eb", borderRadius: "6px", width: "60%", marginBottom: "12px" }} />
                <div style={{ height: "12px", background: "#e5e7eb", borderRadius: "6px", width: "80%", marginBottom: "8px" }} />
                <div style={{ height: "12px", background: "#e5e7eb", borderRadius: "6px", width: "50%" }} />
              </div>
            ))}
            <style>{`@keyframes ceo-pulse { 0%,100%{opacity:1} 50%{opacity:.5} }`}</style>
          </div>
        )}

        {!loading && error && (
          <div style={{ background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b",
            borderRadius: "12px", padding: "20px", textAlign: "center" }}>{error}</div>
        )}

        {!loading && !error && branches.length === 0 && (
          <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb",
            padding: "64px 24px", textAlign: "center" }}>
            <div style={{ fontSize: "2.5rem", marginBottom: "12px" }}>🏪</div>
            <div style={{ fontSize: "1.1rem", fontWeight: 700, color: "#374151", marginBottom: "4px" }}>No branches yet</div>
            <div style={{ color: "#9ca3af", fontSize: "0.9rem" }}>Submit a branch request above to get started.</div>
          </div>
        )}

        {!loading && !error && branches.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: "16px" }}>
            {branches.map((m) => (
              <div key={m._id || m.managerId} style={{ background: "#fff", borderRadius: "14px", padding: "20px",
                border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
                opacity: m.isActive === false ? 0.6 : 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "10px" }}>
                  <div>
                    <div style={{ fontWeight: 800, color: "#111827", fontSize: "1.05rem" }}>{m.managerName}</div>
                    <div style={{ fontSize: "0.85rem", color: "#6b7280" }}>{bothNames(m)}</div>
                    <div style={{ fontSize: "0.8rem", color: "#9ca3af", marginTop: "2px" }}>{m.email || "—"}</div>
                  </div>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.8rem",
                    fontWeight: 700, color: m.isActive === false ? "#9ca3af" : "#16a34a" }}>
                    <span style={{ width: "10px", height: "10px", borderRadius: "50%",
                      background: m.isActive === false ? "#9ca3af" : "#22c55e", display: "inline-block" }} />
                    {m.isActive === false ? "Inactive" : "Active"}
                  </span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: "8px", fontSize: "0.85rem",
                  margin: "10px 0", color: "#374151" }}>
                  <div><span style={{ color: "#9ca3af" }}>Joined:</span> {fmtDate(m.createdAt)}</div>
                  <div><span style={{ color: "#9ca3af" }}>Sales:</span> <strong style={{ color: "#22c55e" }}>{fmtRs(m.revenue)}</strong></div>
                  <div><span style={{ color: "#9ca3af" }}>Orders:</span> {m.orders ?? 0}</div>
                  <div><span style={{ color: "#9ca3af" }}>Employees:</span> {m.employeeCount ?? 0}</div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", borderTop: "1px solid #f3f4f6", paddingTop: "12px" }}>
                  <button onClick={() => openTeam(m)}
                    style={{ padding: "7px 12px", borderRadius: "8px", border: "none",
                      background: "linear-gradient(135deg,#16a34a,#22c55e)", color: "#fff",
                      fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}>
                    View Team ({m.employeeCount ?? 0})
                  </button>
                  <button onClick={() => toggleManager(m)} disabled={!!actionLoading[m._id]}
                    style={{ padding: "7px 12px", borderRadius: "8px", border: "1px solid #d1d5db",
                      background: "#fff", color: "#374151", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}>
                    {m.isActive === false ? "Activate" : "Disable"}
                  </button>
                  <button onClick={() => { setResetId(resetId === m._id ? null : m._id); setNewPassword(""); }}
                    style={{ padding: "7px 12px", borderRadius: "8px", border: "1px solid #d1d5db",
                      background: "#fff", color: "#374151", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}>
                    Reset Password
                  </button>
                  <button onClick={() => removeManager(m)} disabled={!!actionLoading[m._id]}
                    style={{ padding: "7px 12px", borderRadius: "8px", border: "1px solid #fecaca",
                      background: "#fef2f2", color: "#dc2626", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}>
                    Remove
                  </button>
                </div>
                {resetId === m._id && (
                  <div style={{ marginTop: "12px", background: "#f8fafc", border: "1px solid #e2e8f0",
                    borderRadius: "8px", padding: "12px" }}>
                    {/* autoComplete="new-password": a bare password field lets Chrome's
                        password manager pair it with the nearest text input on the page
                        and autofill that with the signed-in account. */}
                    <input type="password" placeholder="New password (min 6 chars)" value={newPassword}
                      name="branch-manager-new-password"
                      autoComplete="new-password"
                      onChange={(e) => setNewPassword(e.target.value)}
                      style={{ ...inputStyle, marginBottom: "8px" }} />
                    <div style={{ display: "flex", gap: "8px" }}>
                      <button onClick={() => resetPassword(m)} disabled={!!actionLoading[m._id]}
                        style={{ padding: "7px 12px", borderRadius: "8px", border: "none",
                          background: "linear-gradient(135deg,#16a34a,#22c55e)", color: "#fff",
                          fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}>Save</button>
                      <button onClick={() => setResetId(null)}
                        style={{ padding: "7px 12px", borderRadius: "8px", border: "1px solid #d1d5db",
                          background: "#fff", color: "#374151", fontSize: "0.8rem", cursor: "pointer" }}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {teamManager && (
        <div onClick={closeTeam} style={{ position: "fixed", inset: 0, background: "rgba(17,24,39,0.55)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "20px" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: "16px",
            width: "100%", maxWidth: "560px", maxHeight: "80vh", overflowY: "auto",
            boxShadow: "0 20px 50px rgba(0,0,0,0.25)", padding: "24px",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" }}>
              <div>
                <h3 style={{ fontSize: "1.15rem", fontWeight: 800, color: "#111827", margin: 0 }}>
                  {teamManager.managerName}'s Team
                </h3>
                <div style={{ fontSize: "0.85rem", color: "#6b7280", marginTop: "2px" }}>{teamManager.branchName}</div>
              </div>
              <button onClick={closeTeam} aria-label="Close" style={{ background: "#f3f4f6", border: "none",
                width: "34px", height: "34px", borderRadius: "50%", fontSize: "1.1rem", fontWeight: 700,
                color: "#374151", cursor: "pointer", lineHeight: 1 }}>
                ✕
              </button>
            </div>

            {teamLoading && (
              <div>
                {[0, 1, 2].map((i) => (
                  <div key={i} style={{ display: "flex", gap: "12px", alignItems: "center", padding: "12px 0",
                    borderBottom: "1px solid #f3f4f6", animation: "ceo-pulse 1.4s ease-in-out infinite" }}>
                    <div style={{ width: "38px", height: "38px", borderRadius: "50%", background: "#e5e7eb", flexShrink: 0 }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ height: "13px", background: "#e5e7eb", borderRadius: "6px", width: "45%", marginBottom: "8px" }} />
                      <div style={{ height: "11px", background: "#e5e7eb", borderRadius: "6px", width: "70%" }} />
                    </div>
                  </div>
                ))}
                <style>{`@keyframes ceo-pulse { 0%,100%{opacity:1} 50%{opacity:.5} }`}</style>
              </div>
            )}

            {!teamLoading && teamError && (
              <div style={{ background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b",
                borderRadius: "12px", padding: "20px", textAlign: "center" }}>{teamError}</div>
            )}

            {!teamLoading && !teamError && teamCashiers.length === 0 && (
              <div style={{ textAlign: "center", color: "#9ca3af", padding: "32px 16px" }}>
                <div style={{ fontSize: "2rem", marginBottom: "8px" }}>🧑‍💼</div>
                No cashiers assigned to this branch yet.
              </div>
            )}

            {!teamLoading && !teamError && teamCashiers.length > 0 && (
              <div>
                {teamCashiers.map((c) => (
                  <div key={c._id} style={{ display: "flex", gap: "12px", alignItems: "center",
                    padding: "12px 0", borderBottom: "1px solid #f3f4f6" }}>
                    <div style={{ width: "38px", height: "38px", borderRadius: "50%", flexShrink: 0,
                      display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800,
                      background: "#dcfce7", color: "#16a34a" }}>
                      {(c.name || "C").charAt(0).toUpperCase()}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: "#111827" }}>{c.name}</div>
                      <div style={{ fontSize: "0.8rem", color: "#6b7280" }}>{c.email || "—"}</div>
                      <div style={{ fontSize: "0.78rem", color: "#9ca3af", marginTop: "2px" }}>
                        Joined {fmtDate(c.createdAt)}
                      </div>
                    </div>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.78rem",
                      fontWeight: 700, color: c.isActive === false ? "#9ca3af" : "#16a34a" }}>
                      <span style={{ width: "10px", height: "10px", borderRadius: "50%",
                        background: c.isActive === false ? "#9ca3af" : "#22c55e", display: "inline-block" }} />
                      {c.isActive === false ? "Inactive" : "Active"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Re-upload modal — same document fields as the original branch request,
          so the CEO replaces exactly the files the admin reviewed. */}
      {resubmitTarget && (
        <div onClick={() => !resubmitting && setResubmitTarget(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(17,24,39,0.55)", display: "flex",
            alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "20px" }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: "#fff", borderRadius: "16px", width: "100%", maxWidth: "480px",
              maxHeight: "88vh", overflowY: "auto", boxShadow: "0 20px 50px rgba(0,0,0,0.25)", padding: "24px" }}>
            <h3 style={{ margin: "0 0 6px", fontSize: "1.15rem", fontWeight: 800, color: "#111827" }}>
              Re-upload Documents
            </h3>
            <p style={{ color: "#6b7280", fontSize: "0.9rem", margin: "0 0 14px" }}>
              {resubmitTarget.branchName} — {resubmitTarget.managerEmail}
            </p>

            {resubmitTarget.resubmitNotes && (
              <div style={{ background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: "10px",
                padding: "11px 13px", marginBottom: "16px", color: "#78350f", fontSize: "0.86rem" }}>
                <strong>Admin notes:</strong> {resubmitTarget.resubmitNotes}
              </div>
            )}

            {DOCUMENT_FIELDS.map((field) => (
              <div key={field.key} style={{ marginBottom: "12px" }}>
                <label style={{ display: "block", fontSize: "0.82rem", fontWeight: 700,
                  color: "#374151", marginBottom: "5px" }}>
                  {field.label} <span style={{ color: "#9ca3af", fontWeight: 500 }}>({field.hint})</span>
                </label>
                <input type="file" accept={field.accept}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    setResubmitDocs((prev) => {
                      const next = { ...prev };
                      if (file) next[field.key] = file;
                      else delete next[field.key];
                      return next;
                    });
                  }}
                  style={{ width: "100%", fontSize: "0.85rem" }} />
                {resubmitDocs[field.key] && (
                  <span style={{ fontSize: "0.78rem", color: "#059669", fontWeight: 600 }}>
                    ✓ {resubmitDocs[field.key].name}
                  </span>
                )}
              </div>
            ))}

            <p style={{ color: "#9ca3af", fontSize: "0.78rem", margin: "4px 0 16px" }}>
              Any document you leave empty keeps the file already on record.
            </p>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button onClick={() => setResubmitTarget(null)} disabled={resubmitting}
                style={{ background: "#f3f4f6", color: "#374151", border: "none", borderRadius: "9px",
                  padding: "10px 18px", fontWeight: 700, fontSize: "0.88rem", cursor: "pointer" }}>
                Cancel
              </button>
              <button onClick={submitResubmission} disabled={resubmitting}
                style={{ background: "#f59e0b", color: "#fff", border: "none", borderRadius: "9px",
                  padding: "10px 20px", fontWeight: 700, fontSize: "0.88rem",
                  cursor: resubmitting ? "not-allowed" : "pointer", opacity: resubmitting ? 0.6 : 1 }}>
                {resubmitting ? "Submitting…" : "Resubmit Documents"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRequestModal && (
        <div onClick={closeRequestModal} style={{ position: "fixed", inset: 0, background: "rgba(17,24,39,0.55)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "20px" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: "16px",
            width: "100%", maxWidth: "640px", maxHeight: "88vh", overflowY: "auto",
            boxShadow: "0 20px 50px rgba(0,0,0,0.25)", padding: "24px",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" }}>
              <h3 style={{ fontSize: "1.15rem", fontWeight: 800, color: "#111827", margin: 0 }}>Add New Branch</h3>
              <button onClick={closeRequestModal} aria-label="Close" style={{ background: "#f3f4f6", border: "none",
                width: "34px", height: "34px", borderRadius: "50%", fontSize: "1.1rem", fontWeight: 700,
                color: "#374151", cursor: "pointer", lineHeight: 1 }}>
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmitRequest}>
              <div style={{ fontSize: "0.85rem", fontWeight: 800, color: "#16a34a", textTransform: "uppercase",
                letterSpacing: "0.04em", margin: "0 0 10px" }}>Branch Info</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px,1fr))", gap: "12px", marginBottom: "18px" }}>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Pharmacy Name</label>
                  <input value={user?.pharmacyName || ""} disabled
                    style={{ ...inputStyle, marginTop: "4px", background: "#f3f4f6", color: "#6b7280", cursor: "not-allowed" }} />
                  <div style={{ fontSize: "11px", color: "#9ca3af", marginTop: "3px" }}>
                    Shared by every branch under your account
                  </div>
                </div>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Branch Name *</label>
                  <input name="branchName" value={requestForm.branchName} onChange={handleRequestChange}
                    placeholder="Gulberg Branch" style={{ ...inputStyle, marginTop: "4px" }} required />
                </div>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Branch Address</label>
                  <input name="branchAddress" value={requestForm.branchAddress} onChange={handleRequestChange}
                    placeholder="123 Main St, Lahore" style={{ ...inputStyle, marginTop: "4px" }} />
                </div>
              </div>

              <div style={{ fontSize: "0.85rem", fontWeight: 800, color: "#16a34a", textTransform: "uppercase",
                letterSpacing: "0.04em", margin: "0 0 10px" }}>Manager Credentials</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px,1fr))", gap: "12px", marginBottom: "18px" }}>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Full Name *</label>
                  <input name="managerName" value={requestForm.managerName} onChange={handleRequestChange}
                    placeholder="Manager name" style={{ ...inputStyle, marginTop: "4px" }} required />
                </div>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Email *</label>
                  <input name="managerEmail" type="email" value={requestForm.managerEmail} onChange={handleRequestChange}
                    placeholder="manager@branch.com" style={{ ...inputStyle, marginTop: "4px" }} required />
                </div>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Phone *</label>
                  <input name="managerPhone" type="tel" value={requestForm.managerPhone} onChange={handleRequestChange}
                    placeholder="03XX-XXXXXXX" style={{ ...inputStyle, marginTop: "4px" }} required />
                </div>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>Degree *</label>
                  <input name="managerDegree" value={requestForm.managerDegree} onChange={handleRequestChange}
                    placeholder="Pharm-D" style={{ ...inputStyle, marginTop: "4px" }} required />
                </div>
                <div>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>License Number *</label>
                  <input name="managerLicenseNumber" value={requestForm.managerLicenseNumber} onChange={handleRequestChange}
                    placeholder="PH-12345" style={{ ...inputStyle, marginTop: "4px" }} required />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px,1fr))", gap: "12px", marginBottom: "8px" }}>
                {DOCUMENT_FIELDS.map((field) => {
                  const file = requestDocs[field.key];
                  const isImage = file && file.type.startsWith("image/");
                  const previewUrl = file && isImage ? URL.createObjectURL(file) : null;
                  return (
                    <div key={field.key}>
                      <label style={{ fontSize: "12px", fontWeight: 600, color: "#374151" }}>{field.label} *</label>
                      <div
                        onClick={() => document.getElementById(`branch-doc-${field.key}`)?.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => handleDocDrop(e, field.key)}
                        style={{ marginTop: "4px", border: `1px dashed ${docErrors[field.key] ? "#dc2626" : "#d1d5db"}`,
                          borderRadius: "10px", padding: "14px 10px", textAlign: "center", cursor: "pointer",
                          background: "#f9fafb", fontSize: "0.78rem", color: "#6b7280" }}
                      >
                        <input id={`branch-doc-${field.key}`} type="file" accept={field.accept}
                          style={{ display: "none" }}
                          onChange={(e) => handleDocFile(field.key, e.target.files?.[0])} />
                        {file ? (
                          <div>
                            {previewUrl ? (
                              <img src={previewUrl} alt={field.label} style={{ maxWidth: "100%", maxHeight: "60px", borderRadius: "6px", marginBottom: "4px" }} />
                            ) : (
                              <div style={{ fontSize: "1.4rem" }}>📄</div>
                            )}
                            <div style={{ wordBreak: "break-all" }}>{file.name}</div>
                            <span onClick={(e) => { e.stopPropagation(); handleDocFile(field.key, null); }}
                              style={{ color: "#dc2626", cursor: "pointer", fontWeight: 700 }}>Remove</span>
                          </div>
                        ) : (
                          <div>📤 Click or drag & drop<br />({field.hint} · Max 5MB)</div>
                        )}
                      </div>
                      {docErrors[field.key] && <div style={{ color: "#dc2626", fontSize: "0.75rem", marginTop: "4px" }}>{docErrors[field.key]}</div>}
                    </div>
                  );
                })}
              </div>

              {submitError && <div style={{ color: "#dc2626", fontSize: "0.85rem", marginTop: "10px" }}>{submitError}</div>}

              <button type="submit" disabled={submitting} style={{ marginTop: "16px", width: "100%",
                background: "linear-gradient(135deg,#16a34a,#22c55e)", color: "#fff", border: "none",
                borderRadius: "8px", padding: "12px 18px", fontSize: "0.95rem", fontWeight: 700, cursor: "pointer" }}>
                {submitting ? "Submitting..." : "Submit for Admin Approval"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default CeoBranches;

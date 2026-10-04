import { useEffect, useState } from "react";
import api from "../services/api";
import { showToast } from "../utils/toastStore";

const fmtDate = (d) => {
  if (!d) return "—";
  const date = new Date(d);
  return isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

const daysColor = (n) => {
  const v = Number(n) || 0;
  if (v <= 30) return "#dc2626";
  if (v <= 60) return "#d97706";
  return "#22c55e";
};

const actionFor = (n) => {
  const v = Number(n) || 0;
  if (v <= 15) return "Return";
  if (v <= 30) return "Discount";
  return "Transfer";
};

const SkeletonRows = () => (
  <div>
    {[0, 1, 2, 3].map((i) => (
      <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 0.7fr 1fr 0.8fr 1fr", gap: "12px",
        padding: "14px 8px", borderBottom: "1px solid #f3f4f6", animation: "ceo-pulse 1.4s ease-in-out infinite" }}>
        {[0, 1, 2, 3, 4, 5].map((j) => (
          <div key={j} style={{ height: "12px", background: "#e5e7eb", borderRadius: "6px", width: j === 4 ? "55%" : "85%" }} />
        ))}
      </div>
    ))}
    <style>{`@keyframes ceo-pulse { 0%,100%{opacity:1} 50%{opacity:.5} }`}</style>
  </div>
);

const CeoExpiryAlerts = () => {
  const [days, setDays] = useState(90);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [branches, setBranches] = useState([]);

  const fetchAlerts = async (d) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get(`/ceo/expiry-alerts?days=${d}`);
      setBranches(res.data?.data || []);
    } catch (err) {
      const msg = err?.response?.data?.message || "Failed to load expiry alerts";
      setError(msg);
      showToast({ title: msg, variant: "warning" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAlerts(days); }, []);

  const selectDays = (d) => {
    setDays(d);
    fetchAlerts(d);
  };

  const totalAlerts = branches.reduce((sum, b) => sum + (b.alerts?.length || 0), 0);
return (
    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      background: "#f0f2f5", minHeight: "100vh", padding: "24px" }}>
      <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: "16px", marginBottom: "20px" }}>
          <div>
            <h1 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#111827", margin: 0 }}>Expiry Alerts</h1>
            <p style={{ color: "#6b7280", margin: "4px 0 0", fontSize: "0.95rem" }}>
              Medicines nearing expiry across all branches
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            {[30, 60, 90].map((d) => (
              <button key={d} onClick={() => selectDays(d)}
                style={{ padding: "8px 16px", borderRadius: "999px", border: "none", cursor: "pointer",
                  fontSize: "0.85rem", fontWeight: 700,
                  background: days === d ? "#16a34a" : "#fff",
                  color: days === d ? "#fff" : "#374151",
                  boxShadow: days === d ? "0 2px 8px rgba(22,163,74,.3)" : "0 1px 3px rgba(0,0,0,0.06)" }}>
                {d} Days
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb", padding: "20px" }}>
            <SkeletonRows />
          </div>
        ) : error ? (
          <div style={{ background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b",
            borderRadius: "12px", padding: "20px", textAlign: "center" }}>{error}</div>
        ) : totalAlerts === 0 ? (
          <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb",
            padding: "64px 24px", textAlign: "center" }}>
            <div style={{ fontSize: "2.5rem", marginBottom: "12px" }}>✅</div>
            <div style={{ fontSize: "1.1rem", fontWeight: 700, color: "#374151", marginBottom: "4px" }}>
              No expiry alerts found.
            </div>
            <div style={{ color: "#9ca3af", fontSize: "0.9rem" }}>
              No medicines are expiring within the next {days} days.
            </div>
          </div>
        ) : (
          branches.map((branch) => (
            <div key={branch.branchName} style={{ background: "#fff", borderRadius: "14px",
              border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
              padding: "20px", marginBottom: "20px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                flexWrap: "wrap", gap: "8px", marginBottom: "14px" }}>
                <div>
                  <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: 0 }}>🏪 {branch.branchName}</h3>
                  <div style={{ fontSize: "0.85rem", color: "#6b7280", marginTop: "2px" }}>Manager: {branch.managerName}</div>
                </div>
                <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#16a34a",
                  background: "#dcfce7", padding: "4px 12px", borderRadius: "999px" }}>
                  {branch.alerts.length} alert{branch.alerts.length > 1 ? "s" : ""}
                </span>
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                  <thead>
                    <tr style={{ color: "#6b7280", textAlign: "left", borderBottom: "2px solid #e5e7eb",
                      fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                      <th style={{ padding: "10px 8px" }}>Medicine</th>
                      <th style={{ padding: "10px 8px" }}>Batch</th>
                      <th style={{ padding: "10px 8px" }}>Stock</th>
                      <th style={{ padding: "10px 8px" }}>Expiry Date</th>
                      <th style={{ padding: "10px 8px" }}>Days Left</th>
                      <th style={{ padding: "10px 8px" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branch.alerts.map((a) => (
                      <tr key={a.medicineId} style={{ borderBottom: "1px solid #f3f4f6" }}>
                        <td style={{ padding: "10px 8px", fontWeight: 600, color: "#111827" }}>{a.name}</td>
                        <td style={{ padding: "10px 8px", color: "#374151" }}>{a.batchNumber || "—"}</td>
                        <td style={{ padding: "10px 8px", color: "#374151" }}>{Number(a.stockQuantity) || 0}</td>
                        <td style={{ padding: "10px 8px", color: "#374151" }}>{fmtDate(a.expiryDate)}</td>
                        <td style={{ padding: "10px 8px", fontWeight: 700, color: daysColor(a.daysLeft) }}>
                          {a.daysLeft} days
                        </td>
                        <td style={{ padding: "10px 8px" }}>
                          <span style={{ fontSize: "0.75rem", fontWeight: 700, padding: "3px 10px", borderRadius: "999px",
                            color: "#16a34a", background: "#dcfce7" }}>{actionFor(a.daysLeft)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default CeoExpiryAlerts;

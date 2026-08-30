import { useEffect, useMemo, useState } from "react";
import api from "../services/api";

const fmtDate = (d) => {
  if (!d) return "—";
  const date = new Date(d);
  return isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
const fmtRs = (n) => "Rs " + (Number(n) || 0).toLocaleString();

const stockColor = (q) =>
  Number(q) === 0 ? "#dc2626" : Number(q) < 10 ? "#d97706" : "#22c55e";

const SkeletonRows = () => (
  <div>
    {[0, 1, 2, 3, 4].map((i) => (
      <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1.2fr 1fr 0.7fr 0.8fr 1fr", gap: "12px",
        padding: "14px 8px", borderBottom: "1px solid #f3f4f6", animation: "ceo-pulse 1.4s ease-in-out infinite" }}>
        {[0, 1, 2, 3, 4, 5].map((j) => (
          <div key={j} style={{ height: "12px", background: "#e5e7eb", borderRadius: "6px",
            width: j === 4 ? "55%" : "85%" }} />
        ))}
      </div>
    ))}
    <style>{`@keyframes ceo-pulse { 0%,100%{opacity:1} 50%{opacity:.5} }`}</style>
  </div>
);

const CeoInventory = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [branches, setBranches] = useState([]);
  const [search, setSearch] = useState("");
  const [branchFilter, setBranchFilter] = useState("all");
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const fetchInventory = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get("/ceo/inventory");
      setBranches(res.data?.data || []);
    } catch (err) {
      const msg = err?.response?.data?.message || "Failed to load inventory";
      setError(msg);
      alert(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchInventory(); }, []);

  const branchOptions = useMemo(
    () => [...new Set(branches.map((b) => b.branchName).filter(Boolean))],
    [branches]
  );

  const flatRows = useMemo(() => {
    const rows = [];
    branches.forEach((b) => {
      (b.medicines || []).forEach((med) => {
        rows.push({ ...med, branchName: b.branchName, managerName: b.managerName });
      });
    });
    return rows;
  }, [branches]);

  const filtered = useMemo(() => {
    let rows = flatRows;
    if (branchFilter !== "all") {
      rows = rows.filter((r) => r.branchName === branchFilter);
    }
    if (search.trim()) {
      rows = rows.filter((r) => (r.name || "").toLowerCase().includes(search.trim().toLowerCase()));
    }
    if (lowStockOnly) {
      rows = rows.filter((r) => Number(r.stockQuantity) < 10);
    }
    return rows;
  }, [flatRows, branchFilter, search, lowStockOnly]);

  const branchCounts = useMemo(() => {
    const counts = {};
    flatRows.forEach((r) => {
      counts[r.branchName] = (counts[r.branchName] || 0) + 1;
    });
    return counts;
  }, [flatRows]);
return (
    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      background: "#f0f2f5", minHeight: "100vh", padding: "24px" }}>
      <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: "16px", marginBottom: "20px" }}>
          <div>
            <h1 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#111827", margin: 0 }}>Inventory</h1>
            <p style={{ color: "#6b7280", margin: "4px 0 0", fontSize: "0.95rem" }}>
              Medicine stock across all branches
            </p>
          </div>
        </div>

        <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb",
          boxShadow: "0 2px 10px rgba(0,0,0,0.04)", padding: "20px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "16px", alignItems: "center", marginBottom: "16px" }}>
            <input type="text" placeholder="Search medicines..." value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: "1", minWidth: "220px", padding: "10px 12px", border: "1px solid #e2e8f0",
                borderRadius: "8px", fontSize: "13px", outline: "none" }} />
            <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}
              style={{ padding: "10px 12px", border: "1px solid #e2e8f0", borderRadius: "8px",
                fontSize: "13px", outline: "none", background: "#fff" }}>
              <option value="all">All Branches</option>
              {branchOptions.map((b) => (
                <option key={b} value={b}>{b} ({branchCounts[b] ?? 0})</option>
              ))}
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "0.85rem",
              fontWeight: 600, color: "#374151", cursor: "pointer" }}>
              <input type="checkbox" checked={lowStockOnly}
                onChange={(e) => setLowStockOnly(e.target.checked)}
                style={{ width: "16px", height: "16px", cursor: "pointer" }} />
              Low Stock Only
            </label>
          </div>

          {loading ? (
            <SkeletonRows />
          ) : error ? (
            <div style={{ background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b",
              borderRadius: "12px", padding: "20px", textAlign: "center" }}>{error}</div>
          ) : filtered.length === 0 ? (
            <div style={{ textAlign: "center", color: "#9ca3af", padding: "48px 20px" }}>
              <div style={{ fontSize: "2.4rem", marginBottom: "12px" }}>💊</div>
              <div style={{ fontWeight: 700, color: "#374151", marginBottom: "4px" }}>
                {flatRows.length === 0 ? "No inventory found" : "No medicines match your filters"}
              </div>
              <div style={{ fontSize: "0.9rem" }}>
                {flatRows.length === 0 ? "Medicines added by your branch managers will appear here." : "Try adjusting the search or filters."}
              </div>
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                <thead>
                  <tr style={{ color: "#6b7280", textAlign: "left", borderBottom: "2px solid #e5e7eb",
                    fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                    <th style={{ padding: "10px 8px" }}>Medicine</th>
                    <th style={{ padding: "10px 8px" }}>Branch</th>
                    <th style={{ padding: "10px 8px" }}>Manager</th>
                    <th style={{ padding: "10px 8px" }}>Stock</th>
                    <th style={{ padding: "10px 8px" }}>Price</th>
                    <th style={{ padding: "10px 8px" }}>Expiry</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r._id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                      <td style={{ padding: "10px 8px", fontWeight: 600, color: "#111827" }}>{r.name}</td>
                      <td style={{ padding: "10px 8px", color: "#374151" }}>{r.branchName}</td>
                      <td style={{ padding: "10px 8px", color: "#374151" }}>{r.managerName}</td>
                      <td style={{ padding: "10px 8px", fontWeight: 700, color: stockColor(r.stockQuantity) }}>
                        {Number(r.stockQuantity) || 0}
                      </td>
                      <td style={{ padding: "10px 8px", color: "#374151" }}>{fmtRs(r.price)}</td>
                      <td style={{ padding: "10px 8px", color: "#374151" }}>{fmtDate(r.expiryDate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CeoInventory;
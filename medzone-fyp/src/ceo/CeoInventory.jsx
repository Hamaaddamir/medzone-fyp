import { useEffect, useMemo, useState } from "react";
import api from "../services/api";
import { showToast } from "../utils/toastStore";

const fmtDate = (d) => {
  if (!d) return "—";
  const date = new Date(d);
  return isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
const fmtRs = (n) => "Rs " + (Number(n) || 0).toLocaleString();

// Matches the server's own low-stock threshold (ceo.js's /branches route),
// so the count on a branch card agrees with every other low-stock figure.
const LOW_STOCK_THRESHOLD = 10;
const isLowStock = (q) => Number(q) <= LOW_STOCK_THRESHOLD;
const stockColor = (q) =>
  Number(q) === 0 ? "#dc2626" : isLowStock(q) ? "#d97706" : "#22c55e";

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

const SkeletonCards = () => (
  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: "16px" }}>
    {[0, 1, 2].map((i) => (
      <div key={i} style={{ background: "#fff", borderRadius: "14px", padding: "20px",
        border: "1px solid #e5e7eb", animation: "ceo-pulse 1.4s ease-in-out infinite" }}>
        <div style={{ height: "16px", background: "#e5e7eb", borderRadius: "6px", width: "70%", marginBottom: "10px" }} />
        <div style={{ height: "12px", background: "#e5e7eb", borderRadius: "6px", width: "50%", marginBottom: "14px" }} />
        <div style={{ height: "12px", background: "#e5e7eb", borderRadius: "6px", width: "80%" }} />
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
  const [lowStockOnly, setLowStockOnly] = useState(false);
  // 'grid' (branch cards, default) | 'branch' (one branch's own table) | 'all'
  // (every branch flattened together — today's original view, kept as an
  // option rather than removed).
  const [viewMode, setViewMode] = useState("grid");
  const [selectedManagerId, setSelectedManagerId] = useState(null);

  const fetchInventory = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get("/ceo/inventory");
      setBranches(res.data?.data || []);
    } catch (err) {
      const msg = err?.response?.data?.message || "Failed to load inventory";
      setError(msg);
      showToast({ title: msg, variant: "warning" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchInventory(); }, []);

  // Per-branch summary for the card grid — medicines.length and the low-stock
  // count are already available per branch from GET /ceo/inventory, no extra
  // request needed.
  const branchSummaries = useMemo(
    () => branches.map((b) => ({
      ...b,
      totalMedicines: (b.medicines || []).length,
      lowStockCount: (b.medicines || []).filter((m) => isLowStock(m.stockQuantity)).length,
    })),
    [branches]
  );

  const selectedBranch = useMemo(
    () => branchSummaries.find((b) => String(b.managerId) === String(selectedManagerId)) || null,
    [branchSummaries, selectedManagerId]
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

  // Rows for whichever table is currently showing: the selected branch's own
  // medicines, or every branch's when viewing "All Branches".
  const tableRows = viewMode === "branch" && selectedBranch
    ? (selectedBranch.medicines || []).map((med) => ({ ...med, branchName: selectedBranch.branchName, managerName: selectedBranch.managerName }))
    : flatRows;

  const filtered = useMemo(() => {
    let rows = tableRows;
    if (search.trim()) {
      rows = rows.filter((r) => (r.name || "").toLowerCase().includes(search.trim().toLowerCase()));
    }
    if (lowStockOnly) {
      rows = rows.filter((r) => isLowStock(r.stockQuantity));
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableRows, search, lowStockOnly]);

  const openBranch = (managerId) => {
    setSelectedManagerId(managerId);
    setViewMode("branch");
    setSearch("");
    setLowStockOnly(false);
  };

  const backToGrid = () => {
    setViewMode("grid");
    setSelectedManagerId(null);
    setSearch("");
    setLowStockOnly(false);
  };

  const showAllBranches = () => {
    setViewMode("all");
    setSelectedManagerId(null);
    setSearch("");
    setLowStockOnly(false);
  };

  return (
    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      background: "#f0f2f5", minHeight: "100vh", padding: "24px" }}>
      <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: "16px", marginBottom: "20px" }}>
          <div>
            <h1 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#111827", margin: 0 }}>Inventory</h1>
            <p style={{ color: "#6b7280", margin: "4px 0 0", fontSize: "0.95rem" }}>
              {viewMode === "grid"
                ? "Click a branch to see its medicine stock"
                : viewMode === "branch"
                  ? `${selectedBranch?.pharmacyName ? selectedBranch.pharmacyName + " — " : ""}${selectedBranch?.branchName || ""}`
                  : "Medicine stock across all branches"}
            </p>
          </div>
          {viewMode === "grid" ? (
            <button onClick={showAllBranches}
              style={{ padding: "9px 16px", borderRadius: "9px", border: "1px solid #d1d5db",
                background: "#fff", color: "#374151", fontSize: "0.85rem", fontWeight: 700, cursor: "pointer" }}>
              📋 All Branches
            </button>
          ) : (
            <button onClick={backToGrid}
              style={{ padding: "9px 16px", borderRadius: "9px", border: "1px solid #d1d5db",
                background: "#fff", color: "#374151", fontSize: "0.85rem", fontWeight: 700, cursor: "pointer" }}>
              ← Back to Branches
            </button>
          )}
        </div>

        {loading ? (
          viewMode === "grid" ? <SkeletonCards /> : <SkeletonRows />
        ) : error ? (
          <div style={{ background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b",
            borderRadius: "12px", padding: "20px", textAlign: "center" }}>{error}</div>
        ) : viewMode === "grid" ? (
          branchSummaries.length === 0 ? (
            <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb",
              padding: "48px 20px", textAlign: "center" }}>
              <div style={{ fontSize: "2.4rem", marginBottom: "12px" }}>🏪</div>
              <div style={{ fontWeight: 700, color: "#374151" }}>No branches yet</div>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: "16px" }}>
              {branchSummaries.map((b) => (
                <button key={b.managerId} onClick={() => openBranch(b.managerId)}
                  style={{ background: "#fff", borderRadius: "14px", padding: "20px", textAlign: "left",
                    border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)", cursor: "pointer",
                    fontFamily: "inherit", transition: "transform 0.12s ease, box-shadow 0.12s ease" }}
                  onMouseEnter={(e) => { e.currentTarget.style.transform = "translateY(-2px)"; e.currentTarget.style.boxShadow = "0 6px 18px rgba(0,0,0,0.09)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.transform = "none"; e.currentTarget.style.boxShadow = "0 2px 10px rgba(0,0,0,0.04)"; }}
                >
                  <div style={{ fontWeight: 800, color: "#111827", fontSize: "1.05rem" }}>{b.branchName}</div>
                  {b.pharmacyName && b.pharmacyName !== b.branchName && (
                    <div style={{ fontSize: "0.82rem", color: "#6b7280", marginTop: "2px" }}>{b.pharmacyName}</div>
                  )}
                  <div style={{ fontSize: "0.85rem", color: "#9ca3af", marginTop: "4px" }}>👤 {b.managerName}</div>
                  <div style={{ display: "flex", gap: "16px", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid #f3f4f6" }}>
                    <div>
                      <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#111827" }}>{b.totalMedicines}</div>
                      <div style={{ fontSize: "0.75rem", color: "#9ca3af" }}>Medicines</div>
                    </div>
                    <div>
                      <div style={{ fontSize: "1.2rem", fontWeight: 800, color: b.lowStockCount > 0 ? "#dc2626" : "#22c55e" }}>
                        {b.lowStockCount}
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "#9ca3af" }}>Low Stock</div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        ) : (
          <div style={{ background: "#fff", borderRadius: "14px", border: "1px solid #e5e7eb",
            boxShadow: "0 2px 10px rgba(0,0,0,0.04)", padding: "20px" }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "16px", alignItems: "center", marginBottom: "16px" }}>
              <input type="text" placeholder="Search medicines..." value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ flex: "1", minWidth: "220px", padding: "10px 12px", border: "1px solid #e2e8f0",
                  borderRadius: "8px", fontSize: "13px", outline: "none" }} />
              <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "0.85rem",
                fontWeight: 600, color: "#374151", cursor: "pointer" }}>
                <input type="checkbox" checked={lowStockOnly}
                  onChange={(e) => setLowStockOnly(e.target.checked)}
                  style={{ width: "16px", height: "16px", cursor: "pointer" }} />
                Low Stock Only
              </label>
            </div>

            {filtered.length === 0 ? (
              <div style={{ textAlign: "center", color: "#9ca3af", padding: "48px 20px" }}>
                <div style={{ fontSize: "2.4rem", marginBottom: "12px" }}>💊</div>
                <div style={{ fontWeight: 700, color: "#374151", marginBottom: "4px" }}>
                  {tableRows.length === 0 ? "No inventory found" : "No medicines match your filters"}
                </div>
                <div style={{ fontSize: "0.9rem" }}>
                  {tableRows.length === 0 ? "Medicines added by your branch managers will appear here." : "Try adjusting the search or filters."}
                </div>
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                  <thead>
                    <tr style={{ color: "#6b7280", textAlign: "left", borderBottom: "2px solid #e5e7eb",
                      fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.03em" }}>
                      <th style={{ padding: "10px 8px" }}>Medicine</th>
                      {viewMode === "all" && <th style={{ padding: "10px 8px" }}>Branch</th>}
                      {viewMode === "all" && <th style={{ padding: "10px 8px" }}>Manager</th>}
                      <th style={{ padding: "10px 8px" }}>Stock</th>
                      <th style={{ padding: "10px 8px" }}>Price</th>
                      <th style={{ padding: "10px 8px" }}>Expiry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r) => (
                      <tr key={r._id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                        <td style={{ padding: "10px 8px", fontWeight: 600, color: "#111827" }}>{r.name}</td>
                        {viewMode === "all" && <td style={{ padding: "10px 8px", color: "#374151" }}>{r.branchName}</td>}
                        {viewMode === "all" && <td style={{ padding: "10px 8px", color: "#374151" }}>{r.managerName}</td>}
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
        )}
      </div>
    </div>
  );
};

export default CeoInventory;

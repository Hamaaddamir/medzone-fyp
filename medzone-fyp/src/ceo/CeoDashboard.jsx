import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import analyticsService from "../services/analytics.service";
import customerService from "../services/customer.service";
import { useAuth } from "../context/AuthContext";
import { showToast } from "../utils/toastStore";

const fmtRs = (n) => "Rs " + (Number(n) || 0).toLocaleString();

const Skeletons = () => (
  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
    {[0, 1, 2, 3].map((i) => (
      <div key={i} style={{ background: "#fff", borderRadius: "14px", padding: "24px",
        border: "1px solid #e5e7eb", animation: "ceo-pulse 1.4s ease-in-out infinite" }}>
        <div style={{ height: "14px", background: "#e5e7eb", borderRadius: "6px", width: "60%", marginBottom: "10px" }} />
        <div style={{ height: "26px", background: "#e5e7eb", borderRadius: "6px", width: "40%" }} />
      </div>
    ))}
    <style>{`@keyframes ceo-pulse { 0%,100%{opacity:1} 50%{opacity:.5} }`}</style>
  </div>
);

const Card = ({ label, value, icon, color }) => (
  <div style={{ background: "#fff", borderRadius: "14px", padding: "22px",
    border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)" }}>
    <div style={{ fontSize: "1.6rem", marginBottom: "8px" }}>{icon}</div>
    <div style={{ fontSize: "1.6rem", fontWeight: 800, color }}>{value}</div>
    <div style={{ fontSize: "0.85rem", color: "#6b7280", fontWeight: 600, marginTop: "2px" }}>{label}</div>
  </div>
);

const Empty = ({ text }) => (
  <div style={{ textAlign: "center", padding: "32px", color: "#9ca3af", fontSize: "0.9rem" }}>
    <div style={{ fontSize: "2rem", marginBottom: "8px" }}>🗂️</div>
    {text}
  </div>
);

const CeoDashboard = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState(null);
  const [branches, setBranches] = useState([]);
  const [topEmployees, setTopEmployees] = useState([]);
  const [expiryCount, setExpiryCount] = useState(0);
  const [profitBranches, setProfitBranches] = useState([]);
  const [topMedicines, setTopMedicines] = useState([]);
  // Batch E1 — outstanding udhaar per branch.
  const [creditExposure, setCreditExposure] = useState(null);
  const [activeShifts, setActiveShifts] = useState(0);

  // Active shifts across all branches for the dashboard stat card
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.get("/ceo/shifts");
        const shifts = res.data?.data || [];
        if (!active) return;
        setActiveShifts(shifts.filter((s) => s.isActive).length);
      } catch (err) {
        console.error("Failed to fetch active shifts", err);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [s, b, t] = await Promise.all([
          api.get("/ceo/dashboard"),
          api.get("/ceo/branches"),
          api.get("/ceo/top-employees"),
        ]);
        if (!active) return;
        setSummary(s.data?.data || {});
        setBranches(b.data?.data || []);
        setTopEmployees(t.data?.data || []);
      } catch (err) {
        console.error(err);
        if (active) {
          const msg = err?.response?.data?.message || "Failed to load dashboard data";
          setError(msg);
          showToast({ title: msg, variant: "warning" });
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  // Profit comparison across branches. Its own effect, not folded into the
  // Promise.all above: profit analytics are new and a failure here must not
  // blank the whole dashboard — the cards simply show their empty state.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await analyticsService.getProfitByBranch();
        if (!active) return;
        setProfitBranches(res?.data?.branches || []);
        setTopMedicines(res?.data?.topMedicines || []);
      } catch {
        if (active) {
          setProfitBranches([]);
          setTopMedicines([]);
        }
      }
    })();
    return () => { active = false; };
  }, []);

  // Branch credit exposure. Its own effect so a failure here cannot blank the
  // rest of the dashboard — the card just shows its empty state.
  useEffect(() => {
    let active = true;
    customerService.creditExposure()
      .then((res) => { if (active) setCreditExposure(res?.data || null); })
      .catch(() => { if (active) setCreditExposure(null); });
    return () => { active = false; };
  }, []);

  // Expiry alerts (30-day window) for the dashboard stat card
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.get("/ceo/expiry-alerts?days=30");
        const data = res.data?.data || [];
        if (!active) return;
        const total = data.reduce((sum, b) => sum + (b.alerts?.length || 0), 0);
        setExpiryCount(total);
      } catch (err) {
        console.error("Failed to fetch expiry alerts", err);
      }
    })();
    return () => { active = false; };
  }, []);

  const warnedBranches = branches.filter((b) => (b.warningCount || 0) > 0);

  return (
    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      background: "#f0f2f5", minHeight: "100vh", padding: "24px" }}>
      <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: "16px", marginBottom: "24px" }}>
          <div>
            <h1 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#111827", margin: 0 }}>CEO Dashboard</h1>
            <p style={{ color: "#6b7280", margin: "4px 0 0", fontSize: "0.95rem" }}>
              {user?.pharmacyName || "My Enterprise"} — consolidated performance across all branches
            </p>
          </div>
          <button onClick={() => navigate("/ceo/branches")}
            style={{ background: "linear-gradient(135deg,#16a34a,#22c55e)", color: "#fff", border: "none",
              borderRadius: "10px", padding: "12px 20px", fontSize: "0.95rem", fontWeight: 700,
              cursor: "pointer", boxShadow: "0 4px 12px rgba(34,197,94,.3)" }}>
            Manage Branches →
          </button>
        </div>

        {loading && <Skeletons />}

        {!loading && error && (
          <div style={{ background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b",
            borderRadius: "12px", padding: "20px", textAlign: "center" }}>{error}</div>
        )}

        {!loading && !error && (
          <>
            {/* Secondary to the CEO's own warning banner in CeoLayout — this is
                about branches they oversee, not their own account. */}
            {warnedBranches.length > 0 && (
              <div
                onClick={() => navigate("/ceo/branches")}
                style={{ background: "#fef3c7", border: "1px solid #fcd34d", color: "#92400e",
                  borderRadius: "12px", padding: "14px 18px", marginBottom: "20px", cursor: "pointer",
                  display: "flex", alignItems: "center", gap: "10px", fontSize: "0.92rem", fontWeight: 600 }}
              >
                <span style={{ fontSize: "1.15rem" }}>⚠️</span>
                <span>
                  {warnedBranches.length} branch manager{warnedBranches.length === 1 ? "" : "s"} ha
                  {warnedBranches.length === 1 ? "s" : "ve"} warnings
                  {" — "}
                  {warnedBranches.map((b) => b.branchName || b.managerName).join(", ")}
                </span>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px", marginBottom: "24px" }}>
              <div onClick={() => navigate("/ceo/expiry-alerts")} style={{ background: "#fff", borderRadius: "14px", padding: "22px",
                border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)", cursor: "pointer" }}>
                <div style={{ fontSize: "1.6rem", marginBottom: "8px" }}>⚠️</div>
                <div style={{ fontSize: "1.6rem", fontWeight: 800, color: expiryCount > 0 ? "#ef4444" : "#111827" }}>{expiryCount}</div>
                <div style={{ fontSize: "0.85rem", color: "#6b7280", fontWeight: 600, marginTop: "2px" }}>Expiry Alerts</div>
              </div>
              <Card icon="🕐" label="Active Shifts"
                value={activeShifts}
                color={activeShifts > 0 ? "#22c55e" : "#111827"} />
              <Card icon="🏢" label="Total Branches" value={summary.totalBranches ?? branches.length} color="#111827" />
              <Card icon="👥" label="Total Employees" value={summary.totalEmployees ?? 0} color="#111827" />
              <Card icon="💰" label="Today's Revenue" value={fmtRs(summary.todayRevenue)} color="#22c55e" />
              <Card icon="⚠️" label="Low Stock Alerts"
                value={Array.isArray(summary.lowStockAlerts) ? summary.lowStockAlerts.length : (summary.lowStockAlerts ?? 0)}
                color={summary.lowStockAlerts?.length > 0 ? "#ef4444" : "#111827"} />
            </div>

            {/* Today's revenue split by how the order was fulfilled. Guarded with
                ?? 0 so the page still renders against a backend that predates
                the revenueByType field. */}
            <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: "0 0 14px" }}>
              Revenue by Order Type
            </h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px", marginBottom: "24px" }}>
              <Card icon="💻" label="Online" value={fmtRs(summary.revenueByType?.online ?? 0)} color="#3b82f6" />
              <Card icon="🏪" label="Pickup" value={fmtRs(summary.revenueByType?.pickup ?? 0)} color="#f59e0b" />
              <Card icon="🏬" label="Walk-in" value={fmtRs(summary.revenueByType?.walkin ?? 0)} color="#6b7280" />
            </div>

            <div style={{ background: "#fff", borderRadius: "14px", padding: "20px",
              border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)", marginBottom: "24px" }}>
              <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: "0 0 14px" }}>Branch Performance</h2>
              {branches.length === 0 ? (
                <Empty text="No branches yet. Add your first manager to start tracking performance." />
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                    <thead>
                      <tr style={{ color: "#6b7280", textAlign: "left", borderBottom: "2px solid #e5e7eb" }}>
                        <th style={{ padding: "10px 8px" }}>Branch</th>
                        <th style={{ padding: "10px 8px" }}>Manager</th>
                        <th style={{ padding: "10px 8px" }}>Sales</th>
                        <th style={{ padding: "10px 8px" }}>Orders</th>
                        <th style={{ padding: "10px 8px" }}>Stock Alerts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {branches.map((b) => (
                        <tr key={b._id || b.managerId} style={{ borderBottom: "1px solid #f3f4f6" }}>
                          <td style={{ padding: "10px 8px", fontWeight: 600, color: "#111827" }}>{b.branchName}</td>
                          <td style={{ padding: "10px 8px", color: "#374151" }}>{b.managerName}</td>
                          <td style={{ padding: "10px 8px", color: "#22c55e", fontWeight: 700 }}>{fmtRs(b.revenue)}</td>
                          <td style={{ padding: "10px 8px", color: "#374151" }}>{b.orders ?? 0}</td>
                          <td style={{ padding: "10px 8px", color: b.lowStockCount > 0 ? "#ef4444" : "#374151" }}>
                            {b.lowStockCount ?? 0}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Branch credit exposure — money sold but not yet collected.
                Invisible in revenue: a branch can lead on sales while most of
                them are still sitting unpaid on a khata. */}
            <div style={{ background: "#fff", borderRadius: "14px", padding: "20px", marginBottom: "20px",
              border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)" }}>
              <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: "0 0 4px" }}>
                Branch Credit Exposure
              </h2>
              <p style={{ color: "#6b7280", margin: "0 0 14px", fontSize: "0.85rem" }}>
                Outstanding udhaar owed to each branch by its customers.
              </p>
              {!creditExposure || creditExposure.branches.length === 0 ? (
                <Empty text="No credit customers across any branch yet." />
              ) : (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                    background: creditExposure.totalExposure > 100000 ? "#fef2f2" : creditExposure.totalExposure > 50000 ? "#fffbeb" : "#f9fafb",
                    border: "1px solid #e5e7eb", borderRadius: "10px", padding: "12px 16px", marginBottom: "14px" }}>
                    <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "#6b7280",
                      textTransform: "uppercase", letterSpacing: "0.4px" }}>
                      Total Across All Branches
                    </span>
                    <strong style={{ fontSize: "1.3rem",
                      color: creditExposure.totalExposure > 100000 ? "#b91c1c" : "#111827" }}>
                      {fmtRs(creditExposure.totalExposure)}
                    </strong>
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem", minWidth: "520px" }}>
                      <thead>
                        <tr style={{ color: "#6b7280", textAlign: "left", borderBottom: "2px solid #e5e7eb" }}>
                          <th style={{ padding: "10px 8px" }}>Branch</th>
                          <th style={{ padding: "10px 8px", textAlign: "right" }}>Outstanding</th>
                          <th style={{ padding: "10px 8px", textAlign: "right" }}>Customers Owing</th>
                          <th style={{ padding: "10px 8px", textAlign: "right" }}>Credit Extended</th>
                        </tr>
                      </thead>
                      <tbody>
                        {creditExposure.branches.map((b) => {
                          const highest = b.branchId === creditExposure.highestRiskBranchId;
                          return (
                            <tr key={b.branchId} style={{ borderBottom: "1px solid #f3f4f6",
                              background: highest ? "#fef2f2" : undefined }}>
                              <td style={{ padding: "10px 8px", fontWeight: 600, color: "#111827" }}>
                                {b.branchName}
                                {/* The branch carrying the most unpaid credit —
                                    the one worth a phone call. */}
                                {highest && (
                                  <span style={{ marginLeft: "8px", padding: "1px 8px", borderRadius: "999px",
                                    background: "#fee2e2", color: "#991b1b", fontSize: "0.68rem", fontWeight: 700 }}>
                                    Highest exposure
                                  </span>
                                )}
                              </td>
                              <td style={{ padding: "10px 8px", textAlign: "right", fontWeight: 700,
                                color: b.outstanding > 0 ? "#b91c1c" : "#374151" }}>{fmtRs(b.outstanding)}</td>
                              <td style={{ padding: "10px 8px", textAlign: "right", color: "#374151" }}>{b.customersOwing}</td>
                              <td style={{ padding: "10px 8px", textAlign: "right", color: "#374151" }}>{fmtRs(b.creditLimitTotal)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Profit by branch — real gross profit from recorded purchase
                costs, not revenue. A branch can lead on sales and trail on
                profit, which is exactly what this is here to reveal. */}
            <div style={{ background: "#fff", borderRadius: "14px", padding: "20px", marginBottom: "20px",
              border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)" }}>
              <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: "0 0 4px" }}>Profit by Branch</h2>
              <p style={{ color: "#6b7280", margin: "0 0 14px", fontSize: "0.85rem" }}>
                Gross profit from recorded purchase costs. Revenue is net of discounts.
              </p>
              {profitBranches.length === 0 ? (
                <Empty text="No profit data yet. Receive stock through Purchase Orders to start tracking cost." />
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem", minWidth: "560px" }}>
                    <thead>
                      <tr style={{ color: "#6b7280", textAlign: "left", borderBottom: "2px solid #e5e7eb" }}>
                        <th style={{ padding: "10px 8px" }}>Branch</th>
                        <th style={{ padding: "10px 8px", textAlign: "right" }}>Revenue</th>
                        <th style={{ padding: "10px 8px", textAlign: "right" }}>COGS</th>
                        <th style={{ padding: "10px 8px", textAlign: "right" }}>Profit</th>
                        <th style={{ padding: "10px 8px", textAlign: "right" }}>Margin</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profitBranches.map((b) => (
                        <tr key={b.branchId} style={{ borderBottom: "1px solid #f3f4f6" }}>
                          <td style={{ padding: "10px 8px", fontWeight: 600, color: "#111827" }}>
                            {b.branchName}
                            {b.unknownCostRevenue > 0 && (
                              <span style={{ marginLeft: "8px", padding: "1px 8px", borderRadius: "999px",
                                background: "#fef3c7", color: "#92400e", fontSize: "0.68rem", fontWeight: 700,
                                whiteSpace: "nowrap" }}>
                                {fmtRs(b.unknownCostRevenue)} uncosted
                              </span>
                            )}
                          </td>
                          <td style={{ padding: "10px 8px", textAlign: "right", color: "#374151" }}>{fmtRs(b.revenue)}</td>
                          <td style={{ padding: "10px 8px", textAlign: "right", color: "#374151" }}>
                            {b.costKnown ? fmtRs(b.cogs) : "—"}
                          </td>
                          {/* Dashes stay neutral — green would read as a
                              positive figure rather than as "unknown". */}
                          <td style={{ padding: "10px 8px", textAlign: "right", fontWeight: 700,
                            color: !b.costKnown ? "#9ca3af" : (b.profit < 0 ? "#ef4444" : "#22c55e") }}>
                            {b.costKnown ? fmtRs(b.profit) : "—"}
                          </td>
                          <td style={{ padding: "10px 8px", textAlign: "right",
                            color: !b.costKnown ? "#9ca3af" : (b.profit < 0 ? "#ef4444" : "#374151") }}>
                            {b.costKnown ? `${(b.marginPercent ?? 0).toFixed(1)}%` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Top performing medicines across every branch — ranked on profit
                rather than revenue, so a high-turnover low-margin line doesn't
                crowd out what actually earns. */}
            <div style={{ background: "#fff", borderRadius: "14px", padding: "20px", marginBottom: "20px",
              border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)" }}>
              <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: "0 0 14px" }}>
                Top Performing Medicines
              </h2>
              {topMedicines.length === 0 ? (
                <Empty text="No medicine profit data yet." />
              ) : (
                <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
                  {topMedicines.map((m, i) => (
                    <li key={m.medicineName + i} style={{ display: "flex", alignItems: "center", gap: "12px",
                      padding: "12px 0", borderBottom: "1px solid #f3f4f6" }}>
                      <span style={{ width: "30px", height: "30px", borderRadius: "50%", flexShrink: 0,
                        display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800,
                        background: i < 3 ? "#22c55e" : "#e5e7eb", color: i < 3 ? "#fff" : "#6b7280" }}>
                        {i + 1}
                      </span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, color: "#111827" }}>{m.medicineName}</div>
                        <div style={{ fontSize: "0.8rem", color: "#6b7280" }}>
                          {fmtRs(m.revenue)} revenue · {m.costKnown
                            ? `${(m.marginPercent ?? 0).toFixed(1)}% margin`
                            : "no recorded cost"}
                        </div>
                      </div>
                      {/* Never a profit figure for a medicine whose cost was
                          never recorded — that number would just be revenue. */}
                      <div style={{ textAlign: "right", fontWeight: 800,
                        color: !m.costKnown ? "#92400e" : (m.profit < 0 ? "#ef4444" : "#22c55e") }}>
                        {m.costKnown ? fmtRs(m.profit) : "—"}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {/* Top employees */}
            <div style={{ background: "#fff", borderRadius: "14px", padding: "20px",
              border: "1px solid #e5e7eb", boxShadow: "0 2px 10px rgba(0,0,0,0.04)" }}>
              <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#111827", margin: "0 0 14px" }}>Top Employees This Month</h2>
              {topEmployees.length === 0 ? (
                <Empty text="No employee sales data available yet." />
              ) : (
                <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
                  {topEmployees.map((e, i) => (
                    <li key={e.employeeId || i} style={{ display: "flex", alignItems: "center", gap: "12px",
                      padding: "12px 0", borderBottom: "1px solid #f3f4f6" }}>
                      <span style={{ width: "30px", height: "30px", borderRadius: "50%", flexShrink: 0,
                        display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800,
                        background: i < 3 ? "#22c55e" : "#e5e7eb", color: i < 3 ? "#fff" : "#6b7280" }}>
                        {i + 1}
                      </span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, color: "#111827" }}>{e.name}</div>
                        <div style={{ fontSize: "0.8rem", color: "#6b7280" }}>{e.branchName}</div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontWeight: 800, color: "#22c55e" }}>{fmtRs(e.totalSales ?? e.totalRevenue)}</div>
                        <div style={{ fontSize: "0.8rem", color: "#6b7280" }}>{e.totalOrders ?? 0} orders</div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default CeoDashboard;
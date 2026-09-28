import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import api from "../services/api";
import employeeService from "../services/employee.service";
import customerService from "../services/customer.service";
import { useAuth } from "../context/AuthContext";
import "./pharmacist.css";

function Dashboard() {
  const { user } = useAuth();
  const [leaderboard, setLeaderboard] = useState([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const [cashiers, setCashiers] = useState([]);
  const [cashierLoading, setCashierLoading] = useState(true);
  const [expiryCount, setExpiryCount] = useState(0);
  const [expiryLoading, setExpiryLoading] = useState(true);
  const [pendingOrders, setPendingOrders] = useState(0);
  // Batch E1 — total money owed to this pharmacy on udhaar.
  const [outstandingUdhaar, setOutstandingUdhaar] = useState(0);

  useEffect(() => {
    const fetchLeaderboard = async () => {
      try {
        setLeaderboardLoading(true);
        const res = await api.get("/reviews/top-pharmacies");
        const data = res.data?.data || [];
        setLeaderboard(data.slice(0, 5));
      } catch (err) {
        console.error("Failed to fetch leaderboard:", err);
        setLeaderboard([]);
      } finally {
        setLeaderboardLoading(false);
      }
    };
    fetchLeaderboard();
  }, []);

  // Fetch cashiers to show the My Team active-count stat
  useEffect(() => {
    let active = true;
    const fetchCashiers = async () => {
      try {
        setCashierLoading(true);
        const res = await employeeService.getEmployees();
        if (active) setCashiers(res.data || []);
      } catch (err) {
        console.error("Failed to fetch cashiers:", err);
        if (active) setCashiers([]);
      } finally {
        if (active) setCashierLoading(false);
      }
    };
    fetchCashiers();
    return () => { active = false; };
  }, []);

  // Fetch 30-day expiry alerts for the dashboard stat card
  useEffect(() => {
    let active = true;
    const fetchExpiry = async () => {
      try {
        setExpiryLoading(true);
        const res = await api.get("/medicines/expiry-alerts?days=30");
        if (active) setExpiryCount(res.data?.data?.length || 0);
      } catch (err) {
        console.error("Failed to fetch expiry alerts:", err);
        if (active) setExpiryCount(0);
      } finally {
        if (active) setExpiryLoading(false);
      }
    };
    fetchExpiry();
    return () => { active = false; };
  }, []);

  // Pending-order count for the Orders tile's badge — reuses the same
  // already-computed figure Billing.jsx shows ("pending orders" note).
  useEffect(() => {
    let active = true;
    const fetchPending = async () => {
      try {
        const res = await api.get("/orders/pharmacy/revenue");
        if (active) setPendingOrders(res.data?.data?.pendingOrders || 0);
      } catch {
        if (active) setPendingOrders(0);
      }
    };
    fetchPending();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    customerService.list()
      .then((res) => { if (active) setOutstandingUdhaar(res?.totalOutstanding || 0); })
      // Non-fatal: the card simply reads Rs 0 rather than taking the page down.
      .catch(() => { if (active) setOutstandingUdhaar(0); });
    return () => { active = false; };
  }, []);

  // Thresholds match the Customers page exactly, so the two can never disagree
  // about whether the pharmacy is in trouble.
  const udhaarTone = outstandingUdhaar > 100000 ? 'danger' : outstandingUdhaar > 50000 ? 'warn' : '';

  const activeCashierCount = cashiers.filter((c) => c.isActive !== false).length;
  const hasCashiers = cashiers.length > 0;
  const allActive = hasCashiers && activeCashierCount === cashiers.length;

  // Status dot color: green = all active, amber = some inactive, red = none
  const teamDotClass = !hasCashiers ? "dot-red" : allActive ? "dot-green" : "dot-amber";
  const teamDotLabel = !hasCashiers ? "No cashiers" : allActive ? "All active" : `${activeCashierCount} of ${cashiers.length} active`;

  const rankMedals = ["🥇", "🥈", "🥉"];

  // Check if logged-in pharmacist is in the returned top-5
  const myPharmacyId = user?._id?.toString();
  const myRowIndex = leaderboard.findIndex((item) => item.pharmacyId?.toString() === myPharmacyId);
  const inTopFive = myRowIndex >= 0;

  return (
    <>
      <div className="pharmacist-container">
        <h2>Dashboard</h2>

        <div className="dashboard-grid">
          {/* Batch E1 — outstanding udhaar. Click-through lands on the
              customers page already filtered to people who owe money, which is
              the only list worth opening from here. */}
          <Link to="/pharmacist/customers?owing=true" className={`dashboard-card udhaar-card ${udhaarTone}`}>
            <div className="card-icon">📒</div>
            <h3>Total Outstanding Udhaar</h3>
            <div className="udhaar-amount">
              Rs {Number(outstandingUdhaar).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <p>
              {udhaarTone === 'danger'
                ? 'Well above a comfortable level — chase collections.'
                : udhaarTone === 'warn'
                  ? 'Creeping up. Worth reviewing who owes what.'
                  : 'Money customers owe the pharmacy'}
            </p>
          </Link>

          <Link to="/pharmacist/medicines" className="dashboard-card">
            <div className="card-icon">💊</div>
            <h3>Medicines</h3>
            <p>Manage your medicine inventory</p>
          </Link>

          <Link to="/pharmacist/orders" className="dashboard-card">
            {pendingOrders > 0 && (
              <span className="dashboard-card-badge">{pendingOrders > 99 ? "99+" : pendingOrders}</span>
            )}
            <div className="card-icon">📦</div>
            <h3>Orders</h3>
            <p>View and manage customer orders</p>
            {pendingOrders > 0 && (
              <div className="my-team-stat" style={{ color: "#dc2626" }}>
                {pendingOrders} pending
              </div>
            )}
          </Link>

          <Link to="/pharmacist/employees" className="dashboard-card">
            <div className="card-icon">👥</div>
            <h3>My Team</h3>
            <p>Manage cashiers and view performance</p>
            <div className="my-team-status">
              <span className={`my-team-dot ${teamDotClass}`}></span>
              <span className="my-team-dot-label">{teamDotLabel}</span>
            </div>
            {cashierLoading ? (
              <div className="my-team-stat">…</div>
            ) : hasCashiers ? (
              <div className="my-team-stat">
                {activeCashierCount} Active Cashier{activeCashierCount === 1 ? "" : "s"}
              </div>
            ) : (
              <div className="my-team-stat-empty">No cashiers yet</div>
            )}
            <span className="my-team-cta">Manage Team →</span>
          </Link>

          <Link to="/pharmacist/billing" className="dashboard-card">
            <div className="card-icon">💳</div>
            <h3>Billing</h3>
            <p>Manage subscription and payments</p>
          </Link>

          <Link to="/pharmacist/profile" className="dashboard-card">
            <div className="card-icon">⚙️</div>
            <h3>Profile</h3>
            <p>Update pharmacy information</p>
          </Link>

          <Link to="/pharmacist/chat" className="dashboard-card">
            <div className="card-icon">💬</div>
            <h3>Chat</h3>
            <p>Communicate with customers</p>
          </Link>

          <Link to="/pharmacist/reviews" className="dashboard-card">
            <div className="card-icon">⭐</div>
            <h3>Reviews</h3>
            <p>View customer reviews and ratings</p>
          </Link>

          <Link to="/pharmacist/expiry-alerts" className="dashboard-card">
            <div className="card-icon">⚠️</div>
            <h3>Expiry Alerts</h3>
            <p>Medicines nearing expiry</p>
            <div className="my-team-stat" style={{ color: expiryCount > 0 ? "#dc2626" : "#059669" }}>
              {expiryLoading ? "…" : `${expiryCount} alert${expiryCount === 1 ? "" : "s"}`}
            </div>
            <span className="my-team-cta">View Alerts →</span>
          </Link>
        </div>

        {/* ─── MONTHLY LEADERBOARD ─── */}
        <div className="leaderboard-section">
          <div className="leaderboard-section-header">
            <div>
              <h3>🏆 Monthly Leaderboard</h3>
              <p>Top pharmacies based on customer reviews this month</p>
            </div>
          </div>

          <div className="leaderboard-table-wrap">
            {leaderboardLoading ? (
              <div className="reviews-loading">Loading leaderboard…</div>
            ) : leaderboard.length === 0 ? (
              <div className="leaderboard-empty">
                <span>🏆</span>
                <p>No rankings yet. Start providing excellent service!</p>
              </div>
            ) : (
              <table className="leaderboard-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Pharmacy</th>
                    <th>Rating</th>
                    <th>Reviews</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((item, idx) => {
                    const isMe = item.pharmacyId?.toString() === myPharmacyId;
                    return (
                      <tr key={item.pharmacyId || idx} className={isMe ? "leaderboard-row-highlight" : ""}>
                        <td className="leaderboard-rank-cell">
                          <span className="leaderboard-rank-badge">{rankMedals[idx] || idx + 1}</span>
                        </td>
                        <td>
                          <span className="leaderboard-pharmacy-name">{item.pharmacyName}</span>
                          {isMe && <span className="leaderboard-you-badge">You</span>}
                        </td>
                        <td>
                          <span className="leaderboard-rating-display">
                            <span className="leaderboard-gold-star">⭐</span>
                            <span className="leaderboard-rating-num">{Number(item.averageRating).toFixed(1)}</span>
                          </span>
                        </td>
                        <td className="leaderboard-review-count">{item.reviewCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {!leaderboardLoading && leaderboard.length > 0 && !inTopFive && (
            <div className="current-rank-note">
              Your current rank: <strong>outside the top 5</strong> — keep it up! ⭐
            </div>
          )}
        </div>

        <div className="dashboard-welcome">
          <h3>Welcome to your Pharmacy Management Panel</h3>
          <p>Use the navigation above or the cards to access different sections of your dashboard.</p>
        </div>
      </div>
    </>
  );
}

export default Dashboard;
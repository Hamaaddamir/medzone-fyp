import { Link } from "react-router-dom";
import "./pharmacist.css";

function Dashboard() {
  return (
    <>
      <div className="pharmacist-container">
        <h2>Dashboard</h2>

        <div className="dashboard-grid">
          <Link to="/pharmacist/medicines" className="dashboard-card">
            <div className="card-icon">💊</div>
            <h3>Medicines</h3>
            <p>Manage your medicine inventory</p>
          </Link>

          <Link to="/pharmacist/orders" className="dashboard-card">
            <div className="card-icon">📦</div>
            <h3>Orders</h3>
            <p>View and manage customer orders</p>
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

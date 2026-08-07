import React from "react";
import { BrowserRouter as Router, Routes, Route, useLocation, Navigate, Outlet } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import { SocketProvider } from "./context/SocketContext.jsx";

// Auth Pages
import Login from "./pages/auth/Login";
import Signup from "./pages/auth/Signup";
import AdminLogin from "./pages/auth/AdminLogin";

// User Pages
import Home from "./pages/medzone/home";
import Medicines from "./pages/medzone/medicines";
import Pharmacies from "./pages/medzone/pharmacies";
import PharmacyDetail from "./pages/medzone/PharmacyDetail";
import About from "./pages/medzone/about";
import Emergency from "./pages/medzone/Emergency";
import UserChats from "./pages/medzone/UserChats";
import TrackOrder from "./pages/medzone/trackorder";
import UserNotifications from "./pages/medzone/UserNotifications";
import ExploreMap from "./pages/medzone/ExploreMap";

// Admin Pages
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminStatistics from "./pages/admin/AdminStatistics";
import AdminPharmacies from "./pages/admin/AdminPharmacies";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminPayments from "./pages/admin/Payments";

// Pharmacist Pages
import PharmacistLayout from "./PharmacistUI/PharmacistLayout";
import PharmacistDashboardPage from "./PharmacistUI/Dashboard";
import PharmacistMedicines from "./PharmacistUI/Medicines";
import PharmacistOrders from "./PharmacistUI/Orders";
import PharmacistBilling from "./PharmacistUI/Billing";
import PharmacistChat from "./PharmacistUI/chat";
import PharmacistNotifications from "./PharmacistUI/Notifications";
import PharmacistProfile from "./PharmacistUI/Profile";

// Components
import ChatWidget from "./components/ChatWidget";

function AdminLayout() {
  return (
    <div className="admin-layout">
      <Outlet />
    </div>
  );
}

function PharmacistGuard() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <p>Loading...</p>
      </div>
    );
  }
  if (user?.role !== "pharmacist") {
    return <Navigate to="/medzone" replace />;
  }
  return <PharmacistLayout />;
}

function AdminGuard() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <p>Loading...</p>
      </div>
    );
  }
  if (user?.role !== "admin") {
    return <Navigate to="/medzone" replace />;
  }
  return <AdminLayout />;
}

function AppContent() {
  const location = useLocation();
  const { isAuthenticated, loading } = useAuth();

  const hideChatPages = ["/login", "/signup", "/login-admin", "/admin-login"];
  const hideChatWidget = hideChatPages.includes(location.pathname) ||
    location.pathname.startsWith("/pharmacist") ||
    location.pathname.startsWith("/admin");

  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <p>Loading...</p>
      </div>
    );
  }

  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to="/medzone" replace />} />
        <Route path="/medzone" element={<Home />} />
        <Route path="/medzone/profile" element={<div>User Profile Page</div>} />
        <Route path="/medzone/orders" element={<div>User Orders Page</div>} />
        <Route path="/medzone/subscription" element={<div>Subscription Page</div>} />
        <Route path="/medzone/medicines" element={<Medicines />} />
        <Route path="/medzone/pharmacies" element={<Pharmacies />} />
        <Route path="/medzone/pharmacies/:id" element={<PharmacyDetail />} />
        <Route path="/medzone/about" element={<About />} />
        <Route path="/medzone/emergency" element={<Emergency />} />
        <Route path="/medzone/chats" element={isAuthenticated ? <UserChats /> : <Navigate to="/login" replace />} />
        <Route path="/medzone/track-order" element={isAuthenticated ? <TrackOrder /> : <Navigate to="/login" replace />} />
        <Route path="/medzone/notifications" element={isAuthenticated ? <UserNotifications /> : <Navigate to="/login" replace />} />
        <Route path="/medzone/explore-map" element={<ExploreMap />} />

        {/* FIXED: Login/Signup pages are always reachable — no auth redirect */}
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login-admin" element={<AdminLogin />} />
        <Route path="/admin-login" element={<AdminLogin />} />

        <Route path="/admin" element={<AdminGuard />}>
          <Route path="dashboard" element={<AdminDashboard />} />
          <Route path="statistics" element={<AdminStatistics />} />
          <Route path="pharmacies" element={<AdminPharmacies />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="payments" element={<AdminPayments />} />
          <Route index element={<Navigate to="dashboard" replace />} />
        </Route>

        <Route path="/pharmacist" element={<PharmacistGuard />}>
          <Route path="dashboard" element={<PharmacistDashboardPage />} />
          <Route path="medicines" element={<PharmacistMedicines />} />
          <Route path="orders" element={<PharmacistOrders />} />
          <Route path="billing" element={<PharmacistBilling />} />
          <Route path="chat" element={<PharmacistChat />} />
          <Route path="notifications" element={<PharmacistNotifications />} />
          <Route path="profile" element={<PharmacistProfile />} />
          <Route index element={<Navigate to="dashboard" replace />} />
        </Route>

        <Route path="*" element={<Navigate to="/medzone" replace />} />
      </Routes>
      {!hideChatWidget && <ChatWidget />}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <SocketProvider>
        <Router>
          <AppContent />
        </Router>
      </SocketProvider>
    </AuthProvider>
  );
}
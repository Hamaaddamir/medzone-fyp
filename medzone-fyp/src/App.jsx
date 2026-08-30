import { BrowserRouter as Router, Routes, Route, useLocation, Navigate, Outlet, Link } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import { SocketProvider } from "./context/SocketContext.jsx";
import { CartProvider } from "./context/CartContext.jsx";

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
import PaymentSuccess from "./pages/medzone/PaymentSuccess";
import PaymentCancelled from "./pages/medzone/PaymentCancelled";
import UserLayout from "./pages/medzone/UserLayout";
import CustomerProfile from "./pages/medzone/CustomerProfile";
import CheckoutPage from "./pages/medzone/CheckoutPage";

// Admin Pages
import AdminLayout from "./pages/admin/AdminLayout";
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminStatistics from "./pages/admin/AdminStatistics";
import AdminPharmacies from "./pages/admin/AdminPharmacies";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminReviews from "./pages/admin/AdminReviews";
import AdminPayments from "./pages/admin/Payments";
import BranchRequests from "./pages/admin/BranchRequests";
import PharmacyRecords from "./pages/admin/PharmacyRecords";
import AdminShifts from "./pages/admin/AdminShifts";

// Pharmacist Pages
import PharmacistLayout from "./PharmacistUI/PharmacistLayout";
import PharmacistDashboardPage from "./PharmacistUI/Dashboard";
import PharmacistMedicines from "./PharmacistUI/Medicines";
import PharmacistOrders from "./PharmacistUI/Orders";
import PharmacistEmployees from "./PharmacistUI/Employees";
import PharmacistBilling from "./PharmacistUI/Billing";
import PharmacistSubscription from "./PharmacistUI/Subscription";
import PharmacistChat from "./PharmacistUI/chat";
import PharmacistNotifications from "./PharmacistUI/Notifications";
import PharmacistProfile from "./PharmacistUI/Profile";
import PharmacistExpiryAlerts from "./PharmacistUI/ExpiryAlerts";
import PharmacistReviews from "./PharmacistUI/PharmacistReviews";

// Cashier Pages
import CashierLayout from "./cashier/CashierLayout";
import PosScreen from "./cashier/PosScreen";
import MyOrders from "./cashier/MyOrders";

// CEO Pages
import CeoLayout from "./ceo/CeoLayout";
import CeoDashboard from "./ceo/CeoDashboard";
import CeoSubscription from "./ceo/CeoSubscription";
import CeoBranches from "./ceo/CeoBranches";
import CeoInventory from "./ceo/CeoInventory";
import CeoExpiryAlerts from "./ceo/CeoExpiryAlerts";

// Components
import ChatWidget from "./components/ChatWidget";

// 404 Page
function NotFound() {
  return (
    <div
      style={{
        minHeight: "60vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "40px 20px",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      }}
    >
      <div style={{ fontSize: "3rem", marginBottom: "12px" }}>ðŸ”</div>
      <h1 style={{ fontSize: "1.6rem", fontWeight: 700, color: "#111827", margin: "0 0 8px" }}>
        Page Not Found
      </h1>
      <p style={{ color: "#6b7280", fontSize: "1rem", margin: "0 0 24px" }}>
        The page you're looking for doesn't exist or has been moved.
      </p>
      <Link
        to="/medzone"
        style={{
          background: "#10b981",
          color: "#fff",
          border: "none",
          borderRadius: "8px",
          padding: "12px 24px",
          fontSize: "1rem",
          fontWeight: 600,
          cursor: "pointer",
          textDecoration: "none",
        }}
      >
        Go to Home
      </Link>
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

const AdminGuard = () => {
  const { user, loading } = useAuth();

  if (loading) return <div>Loading...</div>;

  // BLOCK: If not logged in, redirect to ADMIN login only
  if (!user) {
    return <Navigate to="/login-admin" replace />;
  }

  // BLOCK: If logged in but NOT admin role, redirect to home
  if (user.role !== 'admin') {
    return <Navigate to="/medzone" replace />;
  }

  // ALLOW: Real admin user
  return <Outlet />;
};

function CashierGuard() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <p>Loading...</p>
      </div>
    );
  }
  if (user?.role !== "cashier") {
    return <Navigate to="/medzone" replace />;
  }
  return <CashierLayout />;
}

function CeoGuard() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <p>Loading...</p>
      </div>
    );
  }
  if (user?.role !== "ceo") {
    return <Navigate to="/medzone" replace />;
  }
  return <CeoLayout />;
}

function AppContent() {
  const location = useLocation();
  const { isAuthenticated, loading } = useAuth();

  const hideChatPages = ["/login", "/signup", "/login-admin", "/admin-login", "/payment-success", "/payment-cancelled"];
  const hideChatWidget = hideChatPages.includes(location.pathname) ||
    location.pathname.startsWith("/pharmacist") ||
    location.pathname.startsWith("/admin") ||
    location.pathname.startsWith("/ceo");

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

        {/* User pages â€” wrapped in UserLayout for Header + UserNav */}
        <Route element={<UserLayout />}>
          <Route path="/medzone" element={<Home />} />
          <Route path="/medzone/medicines" element={<Medicines />} />
          <Route path="/medzone/pharmacies" element={<Pharmacies />} />
          <Route path="/medzone/pharmacies/:id" element={<PharmacyDetail />} />
          <Route path="/medzone/about" element={<About />} />
          <Route path="/medzone/emergency" element={<Emergency />} />
          <Route path="/medzone/chats" element={isAuthenticated ? <UserChats /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/track-order" element={isAuthenticated ? <TrackOrder /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/notifications" element={isAuthenticated ? <UserNotifications /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/profile" element={isAuthenticated ? <CustomerProfile /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/explore-map" element={<ExploreMap />} />
          <Route path="/checkout/:pharmacyId" element={isAuthenticated ? <CheckoutPage /> : <Navigate to="/login" replace />} />
        </Route>

        {/* Payment pages - standalone, no layout */}
        <Route path="/payment-success" element={<PaymentSuccess />} />
        <Route path="/payment-cancelled" element={<PaymentCancelled />} />

        {/* FIXED: Login/Signup pages are always reachable â€” no auth redirect */}
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login-admin" element={<AdminLogin />} />
        <Route path="/admin-login" element={<AdminLogin />} />

        <Route element={<AdminGuard />}>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="statistics" element={<AdminStatistics />} />
            <Route path="pharmacies" element={<AdminPharmacies />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="reviews" element={<AdminReviews />} />
            <Route path="payments" element={<AdminPayments />} />
            <Route path="branch-requests" element={<BranchRequests />} />
            <Route path="pharmacy-records" element={<PharmacyRecords />} />
            <Route path="shifts" element={<AdminShifts />} />
            <Route index element={<Navigate to="dashboard" replace />} />
          </Route>
        </Route>

        <Route path="/pharmacist" element={<PharmacistGuard />}>
          <Route path="dashboard" element={<PharmacistDashboardPage />} />
          <Route path="medicines" element={<PharmacistMedicines />} />
          <Route path="orders" element={<PharmacistOrders />} />
          <Route path="employees" element={<PharmacistEmployees />} />
          <Route path="billing" element={<PharmacistBilling />} />
          <Route path="chat" element={<PharmacistChat />} />
          <Route path="notifications" element={<PharmacistNotifications />} />
          <Route path="profile" element={<PharmacistProfile />} />
          <Route path="reviews" element={<PharmacistReviews />} />
          <Route path="subscription" element={<PharmacistSubscription />} />
          <Route path="expiry-alerts" element={<PharmacistExpiryAlerts />} />
          <Route index element={<Navigate to="dashboard" replace />} />
        </Route>
        <Route path="/cashier" element={<CashierGuard />}>
          <Route path="pos" element={<PosScreen />} />
          <Route path="orders" element={<MyOrders />} />
          <Route index element={<Navigate to="pos" replace />} />
        </Route>
        <Route path="/ceo" element={<CeoGuard />}>
          <Route path="dashboard" element={<CeoDashboard />} />
          <Route path="branches" element={<CeoBranches />} />
          <Route path="inventory" element={<CeoInventory />} />
          <Route path="expiry-alerts" element={<CeoExpiryAlerts />} />
          <Route path="subscription" element={<CeoSubscription />} />
          <Route index element={<Navigate to="dashboard" replace />} />
        </Route>

        {/* 404 â€” Page not found */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      {!hideChatWidget && <ChatWidget />}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <SocketProvider>
          <Router>
            <AppContent />
          </Router>
        </SocketProvider>
      </CartProvider>
    </AuthProvider>
  );
}


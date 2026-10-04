import { lazy, Suspense } from "react";
import { BrowserRouter as Router, Routes, Route, useLocation, Navigate, Outlet, Link } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import { SocketProvider } from "./context/SocketContext.jsx";
import { CartProvider } from "./context/CartContext.jsx";

// Auth Pages
import Login from "./pages/auth/Login";
import Signup from "./pages/auth/Signup";
import PendingApproval from "./pages/auth/PendingApproval";
import RiderSignup from "./pages/rider/RiderSignup";
import AdminLogin from "./pages/auth/AdminLogin";

// User Pages
import Home from "./pages/medzone/home";
import Medicines from "./pages/medzone/medicines";
import Pharmacies from "./pages/medzone/pharmacies";
import PharmacyDetail from "./pages/medzone/PharmacyDetail";
import MedicineDetail from "./pages/medzone/MedicineDetail";
import About from "./pages/medzone/about";
import Emergency from "./pages/medzone/Emergency";
import UserChats from "./pages/medzone/UserChats";
import TrackOrder from "./pages/medzone/trackorder";
import LiveTracking from "./pages/medzone/LiveTracking";
import UserNotifications from "./pages/medzone/UserNotifications";
import ExploreMap from "./pages/medzone/ExploreMap";
import PaymentSuccess from "./pages/medzone/PaymentSuccess";
import PaymentCancelled from "./pages/medzone/PaymentCancelled";
import UserLayout from "./pages/medzone/UserLayout";
import CustomerProfile from "./pages/medzone/CustomerProfile";
import CheckoutPage from "./pages/medzone/CheckoutPage";

// ─── Staff pages (admin / pharmacist / cashier / CEO) ────────────────────────
// Loaded on demand: each of these is behind a role guard, so a customer — the
// overwhelming majority of traffic — never needs any of this code. Keeping them
// out of the entry bundle is what holds the main chunk under Vite's size budget.
const AdminLayout = lazy(() => import("./pages/admin/AdminLayout"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const AdminPharmacies = lazy(() => import("./pages/admin/AdminPharmacies"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminReviews = lazy(() => import("./pages/admin/AdminReviews"));
const AdminPayments = lazy(() => import("./pages/admin/Payments"));
const BranchRequests = lazy(() => import("./pages/admin/BranchRequests"));
const PharmacyRecords = lazy(() => import("./pages/admin/PharmacyRecords"));
const RiderRecords = lazy(() => import("./pages/admin/RiderRecords"));
const AdminShifts = lazy(() => import("./pages/admin/AdminShifts"));
const TodayRiderPayments = lazy(() => import("./pages/admin/TodayRiderPayments"));
const WeeklySettlement = lazy(() => import("./pages/admin/WeeklySettlement"));
const RiderTrackingMap = lazy(() => import("./pages/admin/RiderTrackingMap"));

const PharmacistLayout = lazy(() => import("./PharmacistUI/PharmacistLayout"));
const PharmacistDashboardPage = lazy(() => import("./PharmacistUI/Dashboard"));
const PharmacistMedicines = lazy(() => import("./PharmacistUI/Medicines"));
const PharmacistOrders = lazy(() => import("./PharmacistUI/Orders"));
const PharmacistPurchases = lazy(() => import("./PharmacistUI/Purchases"));
const PharmacistProfit = lazy(() => import("./PharmacistUI/ProfitDashboard"));
const PharmacistStockAdjustments = lazy(() => import("./PharmacistUI/StockAdjustments"));
const PharmacistControlledDrugs = lazy(() => import("./PharmacistUI/ControlledDrugRegister"));
const PharmacistCustomers = lazy(() => import("./PharmacistUI/Customers"));
const PharmacistEmployees = lazy(() => import("./PharmacistUI/Employees"));
const PharmacistBilling = lazy(() => import("./PharmacistUI/Billing"));
const PharmacistSubscription = lazy(() => import("./PharmacistUI/Subscription"));
const PharmacistNotifications = lazy(() => import("./PharmacistUI/Notifications"));
const PharmacistProfile = lazy(() => import("./PharmacistUI/Profile"));
const PharmacistExpiryAlerts = lazy(() => import("./PharmacistUI/ExpiryAlerts"));
const PharmacistReviews = lazy(() => import("./PharmacistUI/PharmacistReviews"));

const RiderLayout = lazy(() => import("./rider/RiderLayout"));
const RiderHome = lazy(() => import("./rider/RiderHome"));
const RiderOrders = lazy(() => import("./rider/RiderOrders"));
const RiderPayments = lazy(() => import("./rider/RiderPayments"));
const RiderProfile = lazy(() => import("./rider/RiderProfile"));
const RiderSupport = lazy(() => import("./rider/RiderSupport"));
const RiderNotifications = lazy(() => import("./rider/RiderNotifications"));

const CashierLayout = lazy(() => import("./cashier/CashierLayout"));
const PosScreen = lazy(() => import("./cashier/PosScreen"));
const MyOrders = lazy(() => import("./cashier/MyOrders"));
const CashierNotifications = lazy(() => import("./cashier/CashierNotifications"));

const CeoLayout = lazy(() => import("./ceo/CeoLayout"));
const CeoDashboard = lazy(() => import("./ceo/CeoDashboard"));
const CeoSubscription = lazy(() => import("./ceo/CeoSubscription"));
const CeoBranches = lazy(() => import("./ceo/CeoBranches"));
const CeoInventory = lazy(() => import("./ceo/CeoInventory"));
const CeoExpiryAlerts = lazy(() => import("./ceo/CeoExpiryAlerts"));
const CeoNotifications = lazy(() => import("./ceo/CeoNotifications"));
const AdminNotifications = lazy(() => import("./pages/admin/AdminNotifications"));
const ChatPage = lazy(() => import("./chat/ChatPage"));

// Components
import ChatWidget from "./components/ChatWidget";
import ToastContainer from "./components/ToastContainer";
import ConfirmDialog from "./components/ConfirmDialog";
import PromptDialog from "./components/PromptDialog";

// 404 Page
// Shown while a lazily-loaded staff page's chunk is fetched. Deliberately quiet
// — on a warm cache the chunk resolves in a frame or two, and a heavy spinner
// would flash more than it reassures.
function RouteFallback() {
  return (
    <div
      style={{
        minHeight: "60vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#6b7280",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        fontSize: "0.95rem",
      }}
    >
      Loading…
    </div>
  );
}

// Shown while AuthContext resolves the initial session check, before any
// route (and therefore any per-page skeleton) has mounted. Mimics the real
// Header + UserNav + content grid shape so there's no layout jump once auth
// resolves and the actual route takes over.
function AppSkeleton() {
  return (
    <div>
      <div className="skeleton app-skeleton-header"></div>
      <div className="skeleton app-skeleton-nav"></div>
      <div className="app-skeleton-content">
        <div className="skeleton app-skeleton-hero"></div>
        <div className="skeleton-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div className="skeleton-card" key={i}>
              <div className="skeleton-image"></div>
              <div className="skeleton-title"></div>
              <div className="skeleton-line short"></div>
              <div className="skeleton-line medium"></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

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
      <div style={{ fontSize: "3rem", marginBottom: "12px" }}>🔍</div>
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

function RiderGuard() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <p>Loading...</p>
      </div>
    );
  }
  if (user?.role !== "rider") {
    return <Navigate to="/medzone" replace />;
  }
  return <RiderLayout />;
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

  // PharmaBot is a customer feature — symptom advice, OTC suggestions and
  // prescription scanning. It has no place on a staff screen, so every staff
  // area is listed here. /cashier was missing, which is why the bubble showed up
  // over the till.
  // /medzone/explore-map is a full-height map: the floating bubble sits on top of
  // the map controls and the pharmacy list, and there is nothing to ask PharmaBot
  // on a screen whose whole job is picking a pin.
  // PharmaBot does not belong on pages that have their own full-screen content
  // or dedicated communication UI: the chats page is a messaging surface
  // itself, live-tracking/track-order show a map, and notifications is a list
  // — the floating bubble adds clutter on all screen sizes for these.
  const hideChatPages = [
    "/login", "/signup", "/pending-approval", "/rider/signup",
    "/login-admin", "/admin-login",
    "/payment-success", "/payment-cancelled",
    "/medzone/explore-map",
    "/medzone/chats",
    "/medzone/live-tracking",
    "/medzone/track-order",
    "/medzone/notifications",
  ];
  const staffAreas = ["/pharmacist", "/admin", "/ceo", "/cashier", "/rider"];
  const hideChatWidget = hideChatPages.includes(location.pathname) ||
    staffAreas.some((area) => location.pathname.startsWith(area));

  if (loading) {
    return <AppSkeleton />;
  }

  return (
    <>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Navigate to="/medzone" replace />} />

        {/* User pages — wrapped in UserLayout for Header + UserNav */}
        <Route element={<UserLayout />}>
          <Route path="/medzone" element={<Home />} />
          <Route path="/medzone/medicines" element={<Medicines />} />
          <Route path="/medzone/medicines/:id" element={<MedicineDetail />} />
          <Route path="/medzone/pharmacies" element={<Pharmacies />} />
          <Route path="/medzone/pharmacies/:id" element={<PharmacyDetail />} />
          <Route path="/medzone/about" element={<About />} />
          <Route path="/medzone/emergency" element={<Emergency />} />
          <Route path="/medzone/chats" element={isAuthenticated ? <UserChats /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/live-tracking" element={isAuthenticated ? <LiveTracking /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/track-order" element={isAuthenticated ? <TrackOrder /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/notifications" element={isAuthenticated ? <UserNotifications /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/profile" element={isAuthenticated ? <CustomerProfile /> : <Navigate to="/login" replace />} />
          <Route path="/medzone/explore-map" element={<ExploreMap />} />
          <Route path="/checkout/:pharmacyId" element={isAuthenticated ? <CheckoutPage /> : <Navigate to="/login" replace />} />
        </Route>

        {/* Payment pages - standalone, no layout */}
        <Route path="/payment-success" element={<PaymentSuccess />} />
        <Route path="/payment-cancelled" element={<PaymentCancelled />} />

        {/* FIXED: Login/Signup pages are always reachable — no auth redirect */}
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/pending-approval" element={<PendingApproval />} />
        <Route path="/login-admin" element={<AdminLogin />} />
        <Route path="/admin-login" element={<AdminLogin />} />

        {/* One /rider parent: `signup` is public, everything else sits behind the
            guard as a pathless layout route. Declaring the public signup as a
            sibling of a guarded `/rider` parent would leave two routes matching
            /rider/signup with the same specificity. */}
        <Route path="/rider">
          <Route path="signup" element={<RiderSignup />} />
          <Route element={<RiderGuard />}>
            <Route path="home" element={<RiderHome />} />
            <Route path="orders" element={<RiderOrders />} />
            <Route path="payments" element={<RiderPayments />} />
            <Route path="profile" element={<RiderProfile />} />
            <Route path="support" element={<RiderSupport />} />
            <Route path="chat" element={<ChatPage />} />
            <Route path="notifications" element={<RiderNotifications />} />
            <Route index element={<Navigate to="home" replace />} />
          </Route>
        </Route>

        <Route element={<AdminGuard />}>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="pharmacies" element={<AdminPharmacies />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="reviews" element={<AdminReviews />} />
            <Route path="payments" element={<AdminPayments />} />
            <Route path="branch-requests" element={<BranchRequests />} />
            <Route path="pharmacy-records" element={<PharmacyRecords />} />
            <Route path="riders" element={<RiderRecords />} />
            <Route path="rider-payments" element={<TodayRiderPayments />} />
            <Route path="settlements" element={<WeeklySettlement />} />
            <Route path="tracking" element={<RiderTrackingMap />} />
            <Route path="shifts" element={<AdminShifts />} />
            <Route path="notifications" element={<AdminNotifications />} />
            <Route index element={<Navigate to="dashboard" replace />} />
          </Route>
        </Route>

        <Route path="/pharmacist" element={<PharmacistGuard />}>
          <Route path="dashboard" element={<PharmacistDashboardPage />} />
          <Route path="medicines" element={<PharmacistMedicines />} />
          <Route path="orders" element={<PharmacistOrders />} />
          <Route path="purchases" element={<PharmacistPurchases />} />
          <Route path="profit" element={<PharmacistProfit />} />
          <Route path="stock-adjustments" element={<PharmacistStockAdjustments />} />
          <Route path="controlled-drugs" element={<PharmacistControlledDrugs />} />
          <Route path="customers" element={<PharmacistCustomers />} />
          <Route path="employees" element={<PharmacistEmployees />} />
          <Route path="billing" element={<PharmacistBilling />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="notifications" element={<PharmacistNotifications />} />
          {/* Merged into the single Chat tab — keep old bookmarks working. */}
          <Route path="ceo-messages" element={<Navigate to="/pharmacist/chat" replace />} />
          <Route path="team-chat" element={<Navigate to="/pharmacist/chat" replace />} />
          <Route path="profile" element={<PharmacistProfile />} />
          <Route path="reviews" element={<PharmacistReviews />} />
          <Route path="subscription" element={<PharmacistSubscription />} />
          <Route path="expiry-alerts" element={<PharmacistExpiryAlerts />} />
          <Route index element={<Navigate to="dashboard" replace />} />
        </Route>
        <Route path="/cashier" element={<CashierGuard />}>
          <Route path="pos" element={<PosScreen />} />
          <Route path="orders" element={<MyOrders />} />
          <Route path="notifications" element={<CashierNotifications />} />
          <Route path="chat" element={<ChatPage />} />
          {/* Merged into the single Chat tab — keep the old bookmark working. */}
          <Route path="manager-chat" element={<Navigate to="/cashier/chat" replace />} />
          <Route index element={<Navigate to="pos" replace />} />
        </Route>
        <Route path="/ceo" element={<CeoGuard />}>
          <Route path="dashboard" element={<CeoDashboard />} />
          <Route path="branches" element={<CeoBranches />} />
          <Route path="inventory" element={<CeoInventory />} />
          <Route path="expiry-alerts" element={<CeoExpiryAlerts />} />
          <Route path="subscription" element={<CeoSubscription />} />
          <Route path="notifications" element={<CeoNotifications />} />
          <Route path="chat" element={<ChatPage />} />
          {/* Renamed from "Messages" to the unified "Chat" tab — keep the old bookmark working. */}
          <Route path="messages" element={<Navigate to="/ceo/chat" replace />} />
          <Route index element={<Navigate to="dashboard" replace />} />
        </Route>

        {/* 404 — Page not found */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      {!hideChatWidget && <ChatWidget />}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <SocketProvider>
          {/* Outside the Router on purpose: a toast raised during navigation
              must not be unmounted by the route change that triggered it. */}
          <ToastContainer />
          <ConfirmDialog />
          <PromptDialog />
          <Router>
            <AppContent />
          </Router>
        </SocketProvider>
      </CartProvider>
    </AuthProvider>
  );
}


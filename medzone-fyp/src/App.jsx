
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";

/* ===============================
   ENTRY / ROLE SELECTION
   =============================== */
import SelectRole from "./auth/SelectRole";

/* ===============================
   AUTHENTICATION PAGES
   =============================== */
import Login from "./pages/auth/Login";
import Signup from "./pages/auth/Signup";

/* ===============================
   ADMIN MODULE
   =============================== */
import AdminDashboard from "./pages/admin/AdminDashboard";
import Pharmacies from "./pages/admin/Pharmacies";
import Users from "./pages/admin/Users";
import Payments from "./pages/admin/Payments";
import Statistics from "./pages/admin/Statistics";

/* ===============================
   USER MODULE
   =============================== */
import Header from "./components/medzone/header";
import UserLayout from "./pages/medzone/UserLayout";
import SymptomBox from "./components/medzone/symptombox";

import Home from "./pages/medzone/home";
import UserPharmacies from "./pages/medzone/pharmacies";
import Medicines from "./pages/medzone/medicines";
import Emergency from "./pages/medzone/Emergency";
import About from "./pages/medzone/about";
import Recommendations from "./pages/medzone/recommendations";

import TrackOrder from "./pages/medzone/trackorder";

/* ===============================
   PHARMACIST MODULE
   =============================== */
// Note: PharmacistHeader is used internally in pages, not needed here globally for all pharmacist routes
import Register from "./PharmacistUI/Register";
import Pending from "./PharmacistUI/Pending";
import Subscription from "./PharmacistUI/Subscription";
import PharmacistLayout from "./PharmacistUI/PharmacistLayout";

import Dashboard from "./PharmacistUI/Dashboard";
import PharmacistMedicines from "./PharmacistUI/Medicines";
import Orders from "./PharmacistUI/Orders";
import Billing from "./PharmacistUI/Billing";
import Profile from "./PharmacistUI/Profile";
import Chat from "./PharmacistUI/chat";

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Default Route - Redirect or Select Role */}
          <Route path="/" element={<SelectRole />} />

          {/* Auth Routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />

          {/* Admin Routes */}
          <Route path="/admin/dashboard" element={<AdminDashboard />} />
          <Route path="/admin/pharmacies" element={<Pharmacies />} />
          <Route path="/admin/users" element={<Users />} />
          <Route path="/admin/payments" element={<Payments />} />
          <Route path="/admin/statistics" element={<Statistics />} />

          {/* User Routes */}
          {/* User Routes */}
          <Route element={<UserLayout />}>
            <Route
              path="/medzone"
              element={
                <>
                  <SymptomBox />
                  <Home />
                </>
              }
            />
            <Route path="/medzone/pharmacies" element={<UserPharmacies />} />
            <Route path="/medzone/medicines" element={<Medicines />} />
            <Route path="/medzone/emergency" element={<Emergency />} />
            <Route path="/medzone/about" element={<About />} />
            <Route path="/medzone/recommendations" element={<Recommendations />} />
            <Route path="/medzone/track-order" element={<TrackOrder />} />
          </Route>

          {/* Pharmacist Routes */}
          {/* Note: Header/Nav are handled inside these components to avoid double headers */}
          <Route path="/pharmacist/register" element={<Register />} />
          <Route path="/pharmacist/pending" element={<Pending />} />
          <Route path="/pharmacist/subscription" element={<Subscription />} />

          {/* Protected Pharmacist Routes with Layout */}
          <Route element={<PharmacistLayout />}>
            <Route path="/pharmacist/dashboard" element={<Dashboard />} />
            <Route path="/pharmacist/medicines" element={<PharmacistMedicines />} />
            <Route path="/pharmacist/orders" element={<Orders />} />
            <Route path="/pharmacist/billing" element={<Billing />} />
            <Route path="/pharmacist/profile" element={<Profile />} />
            <Route path="/pharmacist/chat" element={<Chat />} />
          </Route>

        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

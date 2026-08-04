# 🧑‍💻 MeDZone FYP — Member 1 Contribution (50%)
### Developer: [Your Name Here]
### Project: MeDZone — Online Pharmacy & Medicine Ordering Platform
### Tech Stack: Node.js · Express.js · MongoDB · React · Vite · Socket.io · Bootstrap

---

## 📌 Overview of My Contribution

I was responsible for **50% of the full project** — covering backend API design, database schema design, the complete admin module (frontend + backend), the user authentication system, the user-facing public pages, and the core React routing architecture. Both my partner and I worked across all three layers: **Frontend, Backend, and Database**.

---

## 🗄️ DATABASE LAYER — MongoDB Schemas I Designed

### 1. `backend/models/User.js` — The Master User Schema

This is the most complex and central database model in the entire project. It handles **three roles**: `user`, `pharmacist`, and `admin` — all in a single collection using conditional fields.

```js
const userSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true, minlength: 6, select: false },
    role: { type: String, enum: ['user', 'pharmacist', 'admin'], default: 'user' },
    isApproved: {
        type: Boolean,
        default: function () {
            return this.role === 'user' || this.role === 'admin'; // pharmacists need manual approval
        }
    },
    pharmacyName: { type: String, required: function() { return this.role === 'pharmacist'; } },
    licenseNumber: { type: String, required: function() { return this.role === 'pharmacist'; } },
    cnic: { type: String, required: function() { return this.role === 'pharmacist'; } },
    address: { type: String, required: function() { return this.role === 'pharmacist'; } },
    subscriptionPlan: { type: String, enum: ['free', 'basic', 'premium'], default: 'free' },
    subscriptionStatus: { type: String, enum: ['active', 'inactive', 'expired', 'pending'], default: 'pending' },
    subscriptionStartDate: Date,
    subscriptionEndDate: Date,
    paymentHistory: [{ amount, plan, status, paymentDate, transactionId }]
}, { timestamps: true });
```

**Key Logic I Implemented:**
- `select: false` on `password` — password is **never returned** in any API response unless explicitly requested with `.select('+password')`. This is a critical security pattern.
- `isApproved` auto-logic: Users and admins are automatically approved on registration. Pharmacists start as `isApproved: false` and require admin review.
- Conditional `required` fields using functions — `pharmacyName`, `licenseNumber`, `cnic`, and `address` are only mandatory when the role is `pharmacist`.
- Embedded `paymentHistory` array: Instead of a separate payments table, pharmacist payment records are stored directly inside their user document for simplicity.
- `timestamps: true` — Mongoose automatically adds `createdAt` and `updatedAt` fields.

**Password Hashing Pre-Hook:**
```js
userSchema.pre('save', async function (next) {
    if (!this.isModified('password')) { next(); }
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});
```
This Mongoose middleware runs **before every save**. It checks if the password field was actually modified (to avoid re-hashing on unrelated updates), then generates a bcrypt salt with cost factor 10 and hashes the password.

**Password Comparison Method:**
```js
userSchema.methods.comparePassword = async function (enteredPassword) {
    return await bcrypt.compare(enteredPassword, this.password);
};
```
This instance method is called during login to compare the plain-text password against the stored hash using bcrypt's constant-time comparison (prevents timing attacks).

---

### 2. `backend/models/Order.js` — Order Schema

```js
const orderSchema = new mongoose.Schema({
    orderId: { type: String, unique: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    customerName: { type: String, required: true },
    pharmacistId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    medicines: [{ medicineId, name, quantity, price }],
    totalAmount: { type: Number, required: true, min: 0 },
    paymentStatus: { type: String, enum: ['Paid', 'COD', 'Pending'], default: 'Pending' },
    orderStatus: { type: String, enum: ['Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected'], default: 'Pending' },
    deliveryAddress: { street, city, state, zipCode },
    contactNumber: String
}, { timestamps: true });
```

**Key Logic:**
- Auto-generated `orderId` using a pre-save hook: `ORD${Date.now()}${count + 1}` — combines a timestamp with a counter to guarantee uniqueness.
- Three separate database indexes: on `pharmacistId`, `customerId`, and `orderStatus` — these make queries significantly faster when filtering orders.
- Embedded `medicines` array with snapshot fields (`name`, `price`) — if the original medicine is deleted or its price changes later, the order record still preserves what the customer actually paid.

---

## 🔧 BACKEND LAYER — API Routes & Middleware I Built

### 3. `backend/routes/auth.js` — Complete Authentication System

**`POST /api/auth/signup`** — User & Pharmacist Registration
```js
router.post('/signup', async (req, res) => {
    const { name, email, password, role, pharmacyName, licenseNumber, cnic, address } = req.body;

    // Validate required fields
    if (!name || !email || !password) return res.status(400).json({ ... });

    // Check for duplicate emails
    const existingUser = await User.findOne({ email });
    if (existingUser) return res.status(400).json({ ... });

    // Additional validation for pharmacists
    if (role === 'pharmacist') {
        if (!pharmacyName || !licenseNumber) return res.status(400).json({ ... });
        if (!cnic) return res.status(400).json({ ... });
        if (!address) return res.status(400).json({ ... });
    }

    const user = await User.create(userData);
    sendTokenResponse(user, 201, res); // Generate JWT and set cookie
});
```
This endpoint handles both regular users and pharmacist registration in a single route. The logic branches based on the `role` field. Pharmacists require extra verification data (CNIC, address, license). The `sendTokenResponse` utility creates a JWT and sets it as an `httpOnly` cookie.

**`POST /api/auth/login`** — Standard Login
```js
router.post('/login', async (req, res) => {
    const user = await User.findOne({ email }).select('+password'); // explicitly include password
    if (!user) return res.status(401).json({ message: 'Invalid credentials' });

    const isMatch = await user.comparePassword(password);
    if (!isMatch) return res.status(401).json({ message: 'Invalid credentials' });

    sendTokenResponse(user, 200, res);
});
```
Note that both "user not found" and "wrong password" return the same `Invalid credentials` message. This is intentional — it prevents attackers from discovering which emails are registered (user enumeration attack prevention).

**`POST /api/auth/admin-login`** — Secure Admin-Only Portal
```js
router.post('/admin-login', async (req, res) => {
    const user = await User.findOne({ email }).select('+password');

    // Block non-admins BEFORE checking password
    if (user.role !== 'admin') {
        return res.status(403).json({ message: 'Access denied. This portal is for administrators only.' });
    }

    const isMatch = await user.comparePassword(password);
    ...
});
```
This is a separate login endpoint only accessible via the hidden `/login-admin` URL (no public link). Even if a user or pharmacist knows the admin URL, they are rejected with a 403 Forbidden before the password is even checked.

**`POST /api/auth/logout`** — Clears the JWT Cookie
```js
router.post('/logout', (req, res) => {
    res.cookie('token', 'none', { expires: new Date(Date.now() + 10 * 1000), httpOnly: true });
    res.status(200).json({ success: true, message: 'Logged out successfully' });
});
```
Overwrites the JWT cookie with the string `'none'` and an expiry of 10 seconds — effectively invalidating it immediately.

**`GET /api/auth/me`** — Get Current Logged-In User
```js
router.get('/me', protect, async (req, res) => {
    const user = await User.findById(req.user.id);
    res.json({ success: true, user: { _id, name, email, role, isApproved } });
});
```
Protected route that returns only safe, non-sensitive fields. Used by the frontend `AuthContext` on every page load to restore the session.

---

### 4. `backend/routes/admin.js` — Full Admin Control Panel API

**`GET /api/admin/pharmacists/pending`** — Pending Approval Queue
```js
router.get('/pharmacists/pending', protect, authorize('admin'), async (req, res) => {
    const pendingPharmacists = await User.find({ role: 'pharmacist', isApproved: false }).select('-password');
    res.json({ success: true, count: pendingPharmacists.length, data: pendingPharmacists });
});
```
Returns all pharmacists awaiting admin approval. `.select('-password')` excludes the password hash from the response.

**`PUT /api/admin/pharmacists/:id/approve`** — Approve a Pharmacist
```js
router.put('/pharmacists/:id/approve', protect, authorize('admin'), async (req, res) => {
    const pharmacist = await User.findById(req.params.id);
    if (pharmacist.role !== 'pharmacist') return res.status(400).json({ ... });
    pharmacist.isApproved = true;
    await pharmacist.save();
    res.json({ success: true, message: 'Pharmacist approved successfully' });
});
```

**`GET /api/admin/stats`** — Dashboard Statistics (aggregated data)
```js
router.get('/stats', protect, authorize('admin'), async (req, res) => {
    const totalUsers = await User.countDocuments({ role: 'user' });
    const totalPharmacists = await User.countDocuments({ role: 'pharmacist' });
    const pendingPharmacists = await User.countDocuments({ role: 'pharmacist', isApproved: false });
    const activeSubscriptions = await User.countDocuments({ role: 'pharmacist', subscriptionStatus: 'active' });

    // Calculate revenue from embedded payment history
    let totalRevenue = 0;
    const pharmacistsWithPayments = await User.find({ role: 'pharmacist', 'paymentHistory.0': { $exists: true } });
    pharmacistsWithPayments.forEach(p => {
        p.paymentHistory.forEach(payment => {
            if (payment.status === 'completed') totalRevenue += payment.amount;
        });
    });
    res.json({ success: true, data: { totalUsers, totalPharmacists, pendingPharmacists, activeSubscriptions, totalRevenue } });
});
```
The `'paymentHistory.0': { $exists: true }` is a MongoDB query trick to only fetch pharmacists who have at least one payment record, avoiding unnecessary data loading.

**`PUT /api/admin/pharmacists/:id/subscription`** — Manage Pharmacist Subscriptions
```js
router.put('/pharmacists/:id/subscription', protect, authorize('admin'), async (req, res) => {
    if (subscriptionStatus === 'active' && subscriptionPlan !== 'free') {
        pharmacist.subscriptionStartDate = new Date();
        const endDate = new Date();
        endDate.setFullYear(endDate.getFullYear() + 1); // 1-year subscription
        pharmacist.subscriptionEndDate = endDate;
        if (amount) {
            pharmacist.paymentHistory.push({ amount, plan, status: 'completed', transactionId: transactionId || `TXN-${Date.now()}` });
        }
    }
    await pharmacist.save();
});
```

---

### 5. `backend/middleware/auth.js` — JWT Protection Middleware

This middleware protects all private routes. Every protected endpoint uses `protect` before executing its main logic.

**How `protect` works:**
1. Reads JWT from the `Authorization: Bearer <token>` header OR the `token` HTTP-only cookie
2. Verifies the token using `jwt.verify(token, process.env.JWT_SECRET)`
3. Decodes the user ID from the payload and attaches the user object to `req.user`
4. If any step fails, returns `401 Unauthorized`

**How `authorize(...roles)` works:**
```js
export const authorize = (...roles) => (req, res, next) => {
    if (!roles.includes(req.user.role)) {
        return res.status(403).json({ message: `Role '${req.user.role}' is not authorized` });
    }
    next();
};
```
A role-based guard that accepts one or more allowed roles and blocks anyone else with a 403 Forbidden.

---

## 🖥️ FRONTEND LAYER — React Pages & Components I Built

### 6. `medzone-fyp/src/App.jsx` — The Application Router

I designed and implemented the complete routing architecture for the entire application. It uses React Router v7 with nested layouts.

```jsx
function App() {
  return (
    <BrowserRouter>
      <AuthProvider>       {/* Global auth state */}
        <SocketProvider>   {/* Global real-time state */}
          <Routes>
            <Route path="/" element={<Navigate to="/medzone" replace />} />

            {/* Auth */}
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/login-admin" element={<AdminLogin />} /> {/* hidden portal */}

            {/* Admin Module — all under AdminLayout */}
            <Route element={<AdminLayout />}>
              <Route path="/admin/dashboard" element={<AdminDashboard />} />
              <Route path="/admin/pharmacies" element={<Pharmacies />} />
              <Route path="/admin/users" element={<Users />} />
              <Route path="/admin/payments" element={<Payments />} />
              <Route path="/admin/statistics" element={<Statistics />} />
            </Route>

            {/* Public User Module — all under UserLayout */}
            <Route element={<UserLayout />}>
              <Route path="/medzone" element={<Home />} />
              <Route path="/medzone/pharmacies" element={<UserPharmacies />} />
              <Route path="/medzone/medicines" element={<Medicines />} />
              <Route path="/medzone/emergency" element={<Emergency />} />
              <Route path="/medzone/about" element={<About />} />
              ...
            </Route>

            {/* Pharmacist Module */}
            <Route element={<PharmacistLayout />}>
              <Route path="/pharmacist/dashboard" element={<Dashboard />} />
              ...
            </Route>
          </Routes>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
```
Key design decision: The app starts at `/medzone` (public home) — no login required to browse. This makes the platform accessible as a **guest**, and authentication is only required for actions like placing orders or chatting.

---

### 7. `medzone-fyp/src/context/AuthContext.jsx` — Global Authentication State

This React Context provides authentication state to the entire application without prop drilling.

```jsx
export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [isAuthenticated, setIsAuthenticated] = useState(false);

    // On app load — check if a valid session cookie exists
    useEffect(() => { checkAuth(); }, []);

    const checkAuth = async () => {
        const response = await authService.getCurrentUser(); // calls GET /api/auth/me
        if (response.success) {
            setUser(response.user);
            setIsAuthenticated(true);
        }
        setLoading(false); // stops the loading spinner
    };

    const login = async (credentials) => {
        const response = await authService.login(credentials);
        setUser(response.user);
        setIsAuthenticated(true);
    };

    const logout = async () => {
        await authService.logout(); // clears cookie server-side
        setUser(null);
        setIsAuthenticated(false);
    };
};
```
The `loading` state is critical — it prevents the app from flashing a "not logged in" state before the auth check completes. All pages wait for `loading === false` before making role-based redirect decisions.

---

### 8. Admin Module Frontend — `medzone-fyp/src/pages/admin/`

I built the complete Admin dashboard with 5 pages:

**`AdminLayout.jsx`** — Persistent sidebar navigation
- Renders the sidebar with links to all admin pages
- Contains the logout button that calls `authService.logout()` then redirects to `/login-admin`
- Wraps all admin pages via React Router's `<Outlet />`

**`AdminDashboard.jsx`** — Statistics overview
- Calls `GET /api/admin/stats` on mount
- Displays cards: Total Users, Total Pharmacists, Pending Approvals, Active Subscriptions, Total Revenue

**`Pharmacies.jsx`** — Pharmacist management panel
- Fetches all pharmacists and pending pharmacists from `GET /api/admin/pharmacists`
- Approve button → calls `PUT /api/admin/pharmacists/:id/approve`
- Reject button → calls `DELETE /api/admin/pharmacists/:id/reject`
- Displays pharmacist details: name, pharmacy name, license number, CNIC, subscription status

**`Users.jsx`** — User management panel
- Fetches all registered users from `GET /api/admin/users`
- Displays user list with registration date

**`Payments.jsx`** — Payment records
- Fetches all payment records from `GET /api/admin/payments`
- Displays transaction history: pharmacist name, plan, amount, status, date

**`Statistics.jsx`** — Visual statistics
- Uses the stats endpoint to display aggregated platform data
- Visual summary of subscriptions and revenue

---

### 9. User Module Public Pages I Built

**`home.jsx` + `home.css`** — The Landing Page
- Hero section with animated headline and call-to-action buttons
- AI Symptom Checker floating widget
- Medicine categories section
- Testimonials/features section
- CSS uses custom variables, gradient backgrounds, smooth hover animations
- `home.css` is 20KB — the largest CSS file in the project, containing all animations, responsive breakpoints, and glassmorphism effects

**`about.jsx` + `about.css`** — About Page
- Team information section
- Project mission and vision
- Responsive hero section with side-by-side image/text layout
- `about.css` (14KB) contains the about page layout, card effects, and responsive grid

**`pharmacies.jsx` + `user-pharmacies.css`** — Pharmacy Listing
- Fetches all approved pharmacies from `GET /api/pharmacies`
- Displays pharmacy cards with name, address, subscription badge
- Search/filter functionality
- Click on a pharmacy card navigates to `/medzone/pharmacies/:id`

**`Emergency.jsx` + `user-emergency.css`** — Emergency Medicines Page
- Fetches from `GET /api/medicines/emergency`
- Shows only medicines with `isEmergency: true` and `stockQuantity > 0`
- Urgent UI styling (red accents, alert styling)
- Direct order placement available

**Auth Pages — `pages/auth/`**
- `Login.jsx` — Login form with role-based redirect after login
- `Signup.jsx` — Registration form with dynamic fields (shows pharmacy fields when role = pharmacist)
- `TermsModal.jsx` — Terms & Conditions modal for pharmacist signup
- `AdminLogin.jsx` — Separate hidden admin login portal

---

## 📦 BACKEND DEPENDENCIES I Used

| Package | Purpose |
|---|---|
| `express` | Web framework — defines all routes and middleware |
| `mongoose` | MongoDB ODM — schema definition, validation, and querying |
| `bcryptjs` | Password hashing (genSalt + hash) and comparison |
| `jsonwebtoken` | Creates and verifies JWT tokens for session management |
| `cookie-parser` | Parses incoming HTTP cookies (reads the JWT cookie on every request) |
| `cors` | Cross-Origin Resource Sharing — allows the React frontend to call the backend |
| `dotenv` | Loads environment variables from `.env` file |
| `nodemon` (dev) | Auto-restarts server on file changes during development |

## 📦 FRONTEND DEPENDENCIES I Used

| Package | Purpose |
|---|---|
| `react` | UI component library |
| `react-dom` | Renders React components into the browser DOM |
| `react-router-dom` | Client-side routing (BrowserRouter, Routes, Route, Navigate) |
| `axios` | HTTP client — makes API calls to the backend |
| `bootstrap` | Pre-built UI components (grid, buttons, modals) |
| `bootstrap-icons` | Icon library used in navigation and buttons |
| `vite` (dev) | Build tool and dev server for the React frontend |

---

## 🔐 Security Patterns I Implemented

1. **HttpOnly JWT Cookies** — Token is never accessible via JavaScript, preventing XSS token theft
2. **Password never returned** — `select: false` on password field in MongoDB schema
3. **Bcrypt with salt rounds** — Cost factor 10 makes brute force impractical
4. **Role-based access control** — Every private route uses `protect` + `authorize()` middleware
5. **User enumeration prevention** — Same error message for "wrong email" and "wrong password"
6. **Admin portal isolation** — Separate login URL with role check, no public links

---

## 📁 Summary of Files I Owned

### Backend
- `backend/routes/auth.js` — Full authentication API (signup, login, admin-login, logout, me)
- `backend/routes/admin.js` — Admin panel API (approve/reject pharmacists, stats, payments, subscriptions)
- `backend/models/User.js` — Master user schema with role logic, subscription, payment history
- `backend/models/Order.js` — Order schema with auto-ID generation and indexes
- `backend/middleware/auth.js` — JWT protect middleware and role-based authorize guard
- `backend/utils/jwt.js` — Token generation and sendTokenResponse utility
- `backend/createAdmin.js` — Script to seed the initial admin account

### Frontend
- `src/App.jsx` — Complete routing architecture
- `src/context/AuthContext.jsx` — Global auth state provider
- `src/pages/auth/Login.jsx` — User login page
- `src/pages/auth/Signup.jsx` — User/Pharmacist registration page
- `src/pages/auth/AdminLogin.jsx` — Hidden admin login portal
- `src/pages/auth/TermsModal.jsx` — Terms & Conditions modal
- `src/pages/admin/AdminLayout.jsx` — Admin sidebar layout
- `src/pages/admin/AdminDashboard.jsx` — Stats dashboard
- `src/pages/admin/Pharmacies.jsx` — Pharmacist approval panel
- `src/pages/admin/Users.jsx` — User management
- `src/pages/admin/Payments.jsx` — Payment records
- `src/pages/admin/Statistics.jsx` — Visual statistics
- `src/pages/admin/AdminDashboard.css` — Admin dashboard styles
- `src/pages/admin/AdminPages.css` — Shared admin page styles
- `src/pages/medzone/home.jsx` + `home.css` — Landing page
- `src/pages/medzone/about.jsx` + `about.css` — About page
- `src/pages/medzone/pharmacies.jsx` + `user-pharmacies.css` — Pharmacy listing
- `src/pages/medzone/Emergency.jsx` + `user-emergency.css` — Emergency medicines
- `src/pages/medzone/page.css` — Shared user page styles
- `src/PharmacistUI/Register.jsx` — Pharmacist registration page
- `src/PharmacistUI/Pending.jsx` — Approval pending screen
- `src/PharmacistUI/Subscription.jsx` — Subscription info page

# 💊 MedZone Project Guide

## 🌟 Project Overview

MedZone is an online medicine-and-pharmacy platform. A customer can find approved pharmacies, compare medicines, place an order, pay online or choose cash on delivery, track its journey, chat with a pharmacist, and rate the pharmacy afterwards. Pharmacists manage their own shop, medicine stock, orders, profile, reviews, and subscription. An administrator checks new pharmacist applications and supervises the platform. Behind the friendly website are three teamwork partners: a React website (what people see), a Node/Express server with MongoDB Atlas (the records and rules), and a Python FastAPI service (the medicine chatbot and prescription reader).

> **Simple vocabulary:** “frontend” means the screens people use; “backend” means the behind-the-scenes worker; “database” is the organised digital filing cabinet; an “API” is a controlled messenger between them.

---

## 🗺️ The Big Picture

- **Frontend — `medzone-fyp/src/` (Vite, normally port 5173):** collects clicks and shows pages.
- **Backend — `backend/` (Express, normally port 5000):** checks rules, stores and retrieves data from MongoDB Atlas, handles payments and live events.
- **AI backend — `ai-backend/` (FastAPI, normally port 8000):** answers medicine questions and reads prescription images.
- **Important correction for a demo:** `main.py` describes a “3-layer architecture”, but the actual flow has **three fast safety/answer checks** (vague symptom, cache, medicine wall), **then** a fourth step: a race between AI providers.

---

# Part 1 — 📁 File-by-File Walkthrough

## 🎨 Frontend: React + Vite

### 📁 `medzone-fyp/src/App.jsx`
- **What it is:** The main route map for the entire website.
- **What it does:** It chooses which page appears for each URL and wraps all pages in login and live-socket providers. It blocks non-admins from admin pages and non-pharmacists from pharmacist pages, and hides the AI widget in areas where it does not belong.
- **Analogy:** Like a building directory and security desk that sends every visitor to the right room.

### 📁 `context/AuthContext.jsx`
- **What it is:** The shared “who is logged in?” memory for React.
- **What it does:** On startup it asks the backend for the current person, then makes login, signup, profile-update, and logout information available everywhere. It also prevents an admin from using the normal customer login screen and clears stored browser login data on logout.
- **Analogy:** Like a wristband desk at an event that remembers whether you are a guest, pharmacist, or organiser.

### 📁 `context/SocketContext.jsx`
- **What it is:** The shared manager for live, instant updates.
- **What it does:** After login it opens a Socket.io connection, keeps the online-user list and unread-notification count, and listens for new chat messages and order-status changes. Pages can react immediately instead of repeatedly asking the server.
- **Analogy:** Like a walkie-talkie system that announces new messages and delivery updates as soon as they happen.

### 📁 `pages/auth/Login.jsx`
- **What it is:** The normal customer/pharmacist sign-in form.
- **What it does:** It checks that email and password look valid, sends them to `/auth/login`, saves the returned user in shared login memory, then sends each role to its correct dashboard. It also allows a visitor to browse public pages as a guest.
- **Analogy:** Like a reception desk that checks a visitor’s details and points them to the correct floor.

### 📁 `pages/auth/Signup.jsx`
- **What it is:** The account-registration screen, including the pharmacist registration wizard.
- **What it does:** Customers can create a normal account; pharmacists complete account, pharmacy, and document steps. It checks fields and document size/type before sending their details and verification files to the backend.
- **Analogy:** Like joining a club, with an extra licence-checking form for people who want to run a pharmacy.

### 📁 `pages/auth/AdminLogin.jsx`
- **What it is:** A separate, protected sign-in page for administrators.
- **What it does:** It validates the form and calls the special `/auth/admin-login` endpoint, which refuses non-admin accounts even if their password is right. A successful admin is sent to the management dashboard.
- **Analogy:** Like a staff-only entrance with a guard who only admits building managers.

### 📁 `pages/medzone/home.jsx`
- **What it is:** The customer-facing landing/home page.
- **What it does:** It introduces MedZone and presents useful entry points such as medicine and pharmacy discovery. It is part of the public customer area, so a visitor can start exploring before creating an account.
- **Analogy:** Like the welcome hall of a shopping centre, showing people where to begin.

### 📁 `pages/medzone/medicines.jsx`
- **What it is:** The customer medicine-browsing and ordering page.
- **What it does:** It fetches listed medicines, lets a user search/filter and build an order, then sends an order request with delivery and payment choices. It surfaces pharmacy stock and medicine information in a customer-friendly layout.
- **Analogy:** Like an online medicine shelf plus a shopping basket.

### 📁 `pages/medzone/pharmacies.jsx`
- **What it is:** The page that lists approved pharmacies.
- **What it does:** It gets pharmacy data from the backend and helps the customer find a shop and open its details. Only approved pharmacist accounts are exposed as public pharmacies.
- **Analogy:** Like a trusted directory of nearby medical shops.

### 📁 `pages/medzone/ExploreMap.jsx`
- **What it is:** The interactive pharmacy-location map page.
- **What it does:** It uses map data to display pharmacies and lets users explore locations and directions. It combines the pharmacy list with the delivery route service when route information is needed.
- **Analogy:** Like a digital city map with pharmacy pins and a route planner.

### 📁 `pages/medzone/PharmacyDetail.jsx`
- **What it is:** The detailed page for one pharmacy.
- **What it does:** It shows a pharmacy’s details and medicines, allows customers to review it, see existing reviews, chat with its pharmacist, or request directions. It stops a customer from submitting more than one review for the same pharmacy.
- **Analogy:** Like opening one shop’s profile in a mall directory, including its products and customer comments.

### 📁 `pages/medzone/trackorder.jsx`
- **What it is:** The customer’s live order-tracking screen.
- **What it does:** It loads that customer’s orders and displays a clear timeline: Pending, Confirmed, Dispatched, Delivered, or Rejected. When Socket.io announces a change, it refreshes automatically and shows a real-time notice.
- **Analogy:** Like tracking a food delivery from “restaurant accepted” to “at your door.”

### 📁 `pages/medzone/PaymentSuccess.jsx`
- **What it is:** The page shown after returning from Stripe payment.
- **What it does:** It reads Stripe’s session ID from the URL and asks the backend to verify the real payment status. It shows the correct result for a medicine order or pharmacist subscription and offers the next sensible page.
- **Analogy:** Like a cashier checking the bank’s receipt before printing “payment successful.”

### 📁 `pages/medzone/PaymentCancelled.jsx`
- **What it is:** The page shown when a Stripe checkout is cancelled.
- **What it does:** It clearly says the payment was not completed and gives safe “try again” or “go home” choices. It does not mark anything as paid.
- **Analogy:** Like leaving a checkout counter before handing over money.

### 📁 `pages/admin/AdminDashboard.jsx`
- **What it is:** The administrator’s summary screen.
- **What it does:** It loads user, review, and subscription-payment information in parallel and turns it into totals, ratings, revenue, pending pharmacists, and recent activity. It redirects people who are not admins.
- **Analogy:** Like a principal’s noticeboard showing what is happening across the whole school.

### 📁 `pages/admin/AdminLayout.jsx`
- **What it is:** The reusable frame around all administrator pages.
- **What it does:** It checks that the logged-in person is an admin, provides the admin side menu, highlights the current page, and provides logout. Its `<Outlet>` is the empty middle area where the chosen admin page appears.
- **Analogy:** Like the locked control-room corridor and its signposted doors.

### 📁 `pages/admin/AdminReviews.jsx`
- **What it is:** The admin review-moderation page.
- **What it does:** It fetches every review, shows totals and star statistics, and lets an administrator remove an inappropriate review after a confirmation prompt. It formats names, comments, dates, and ratings for easy checking.
- **Analogy:** Like a moderator’s desk for checking feedback pinned to a public board.

### 📁 `pages/admin/Payments.jsx`
- **What it is:** The admin view of pharmacy subscriptions and payment history.
- **What it does:** It reads the payment records returned by the admin API, calculates total revenue, and filters records by plan or subscription status. It is about pharmacy subscription payments, not the customer’s individual medicine checkout list.
- **Analogy:** Like an accounts-office spreadsheet for shop membership fees.

### 📁 `PharmacistUI/Dashboard.jsx`
- **What it is:** The pharmacist’s starting dashboard.
- **What it does:** It gives quick links to stock, orders, billing, profile, chat, and reviews. It also requests the public review leaderboard and highlights the pharmacist’s place if they are in the top five.
- **Analogy:** Like a shop owner’s morning dashboard with shortcuts to every daily task.

### 📁 `PharmacistUI/Orders.jsx`
- **What it is:** The pharmacist’s order-management screen.
- **What it does:** It loads incoming orders, filters them by order and payment status, and lets the pharmacist accept, reject, dispatch, or deliver an order. Socket updates refresh the list so its information stays current.
- **Analogy:** Like a pharmacy counter’s order tray, with stamps for accepted, sent, and completed.

### 📁 `PharmacistUI/Billing.jsx`
- **What it is:** The pharmacist’s subscription, payment-history, and revenue page.
- **What it does:** It reads billing details and delivered-order revenue, presents the active plan and expiry date, and can open printable revenue reports and invoices. The “download” behaviour uses a print-ready browser page.
- **Analogy:** Like a shop owner’s membership card, receipt folder, and sales notebook together.

### 📁 `PharmacistUI/Medicines.jsx`
- **What it is:** The pharmacist’s medicine-stock manager.
- **What it does:** It lists the pharmacist’s medicines and provides add, edit, image-preview, and delete actions. It validates price, stock quantity, and image input, then uses `FormData` so image and medicine details travel together.
- **Analogy:** Like a digital stockroom notebook where the owner can add labels and product photos.

### 📁 `PharmacistUI/Profile.jsx`
- **What it is:** The pharmacist profile and location editor.
- **What it does:** It updates shop/contact/opening-hour information and lets the pharmacist choose a map position. It uses reverse geocoding to turn selected map coordinates into a readable address where available.
- **Analogy:** Like updating a shop’s business card and dropping a pin on a map.

### 📁 `PharmacistUI/PharmacistReviews.jsx`
- **What it is:** The pharmacist’s view of feedback about their own pharmacy.
- **What it does:** It gets only that pharmacist’s reviews, calculates an average rating, and shows each reviewer, date, stars, and comment. It does not give pharmacists the power to delete reviews.
- **Analogy:** Like a shop owner reading their own suggestion box.

### 📁 `components/ChatWidget.jsx`
- **What it is:** The floating MedZone chatbot and prescription-upload box.
- **What it does:** It sends normal questions and prescription images to the AI backend. For medicine-shopping questions it first finds nearby best deals through the Node backend, uses browser location when allowed, and formats the top deals locally for speed.
- **Analogy:** Like a small pharmacy helper at the bottom of every public page who can answer questions or read a prescription photo.

### 📁 `components/PharmacyMap.jsx`
- **What it is:** A reusable Leaflet map component.
- **What it does:** It draws pharmacy markers, can centre the map on selected coordinates, and can show a route line and adjust the map to fit it. Its parent page supplies the pharmacy data and decides what to do when a marker is selected.
- **Analogy:** Like a reusable paper map board where different pages place their own pins.

### 📁 `components/PaymentButton.jsx`
- **What it is:** The reusable button that starts Stripe checkout.
- **What it does:** Depending on its mode, it asks the backend to create either an order-payment session or a subscription session, then redirects the browser to Stripe’s secure payment page. It displays an error if checkout cannot start.
- **Analogy:** Like a “pay now” bell that asks the bank to open the right checkout counter.

### 📁 `components/SubscriptionPlans.jsx`
- **What it is:** The pharmacist plan-selection screen.
- **What it does:** It requests available plans from the backend, displays their benefits/prices, and places a `PaymentButton` on each plan. It marks the annual option visually and includes a test-payment reminder for development.
- **Analogy:** Like choosing between different gym membership packages.

### 📁 `components/ErrorBoundary.jsx`
- **What it is:** React’s emergency screen wrapper.
- **What it does:** If a child screen crashes while being displayed, it catches that display error, logs it to the browser console, and shows a calm route back to home instead of a blank broken page. It is a user-experience safety net, not a server security tool.
- **Analogy:** Like an emergency exit sign that appears if a room’s lights fail.

### 📁 `services/api.js`
- **What it is:** The single Axios messenger for React-to-Node requests.
- **What it does:** It uses `http://localhost:5000/api`, includes cookies on requests, and turns network/authentication failures into sensible behaviour. On a 401 error it clears old browser login details and redirects protected screens to login.
- **Analogy:** Like the project’s official courier, always delivering requests to the same backend address with the visitor’s wristband.

### 📁 `index.css`
- **What it is:** Shared site-wide styling rules.
- **What it does:** It establishes common sizing, cards, grids, buttons, loading animations, responsive mobile layouts, and visual fixes for medicine, order, chat, and dashboard screens. It changes appearance only; it does not make business decisions.
- **Analogy:** Like the interior-design rulebook that keeps every room in a building looking consistent.

## 🧩 Other important frontend support files read

- 📁 **`main.jsx`** starts React and loads global styles; it is the website’s on-switch. *Analogy: the main power switch.*
- 📁 **`services/*.service.js`** split API requests by job (auth, medicines, orders, pharmacy, billing, chat, notifications, profile, admin and socket). *Analogy: labelled inbox trays for different departments.*
- 📁 **`pages/medzone/UserLayout.jsx` and `PharmacistUI/PharmacistLayout.jsx`** supply the common navigation frame for each role. *Analogy: each department’s hallway and menu.*
- 📁 **`components/ProtectedRoute.jsx`** is an additional route-guard helper; the main role guards are currently defined in `App.jsx`. *Analogy: a spare security checkpoint.*

## 🖥️ Backend: Node.js + Express + MongoDB Atlas

### 📁 `backend/server.js`
- **What it is:** The backend application’s main on-switch and traffic controller.
- **What it does:** It loads settings, connects MongoDB, permits the frontend through CORS, reads requests/cookies, serves uploads, attaches all route files, exposes Swagger API documentation, and starts Socket.io on port 5000. The Stripe webhook is deliberately mounted before normal JSON parsing so Stripe signatures can be checked correctly.
- **Analogy:** Like the main post office that opens the doors, sends letters to the right department, and keeps the official logbook.

### 📁 `routes/auth.js`
- **What it is:** The account and identity route file.
- **What it does:** It signs up users/pharmacists, accepts pharmacist documents, logs in normal roles, has an admin-only login endpoint, logs out, returns the current user, and supports account updates. Public signup never permits someone to create an admin account.
- **Analogy:** Like HR plus a reception desk that creates ID cards and checks them at entry.

### 📁 `routes/medicine.js`
- **What it is:** The medicine inventory and discovery route file.
- **What it does:** It supports searching, comparing a named medicine across approved pharmacies, calculating best deals, emergency medicine lookup, listing stock, and pharmacist add/edit/delete actions with optional images. Public discovery filters out unapproved pharmacies.
- **Analogy:** Like the warehouse catalogue and price-comparison desk.

### 📁 `routes/order.js`
- **What it is:** The medicine-order workflow route file.
- **What it does:** A customer creates and views their orders; pharmacies view order lists and revenue; pharmacists accept/reject/update status. Each status update sends email and Socket.io events to keep customer and pharmacy screens in sync.
- **Analogy:** Like the order ticket system connecting a customer, kitchen, and delivery rider.

### 📁 `routes/payments.js`
- **What it is:** The secure Stripe checkout and subscription route file.
- **What it does:** It supplies subscription plans, creates Stripe Checkout sessions for medicine orders or pharmacist plans, checks a checkout session, and handles Stripe’s later webhook events. Verified webhook events update order payment status or a pharmacist’s subscription record and payment history.
- **Analogy:** Like a secure bridge to the bank, plus a clerk who records the bank’s final answer.

### 📁 `routes/reviews.js`
- **What it is:** The customer-rating and leaderboard route file.
- **What it does:** Logged-in customers can create one rating/comment per approved pharmacy; anyone can read pharmacy reviews and top pharmacies; pharmacists read their own reviews; admins list and delete all reviews. The data is used for the pharmacist leaderboard.
- **Analogy:** Like a verified customer-feedback counter with a “best shops” board.

### 📁 `routes/pharmacies.js`
- **What it is:** The public pharmacy-directory route file.
- **What it does:** It lists approved pharmacist accounts with their shop information and provides each approved pharmacy’s medicine list. It intentionally excludes pending/unapproved pharmacists from customer discovery.
- **Analogy:** Like publishing only licensed shops in a city guide.

### 📁 `routes/delivery.js`
- **What it is:** The route-calculation route file.
- **What it does:** It accepts start/end longitude-latitude pairs, checks they are valid, asks OpenRouteService for a driving route, and returns distance, time, and route shape. It returns a clear error if directions cannot be calculated.
- **Analogy:** Like asking a navigation desk for driving distance and directions between two pins.

### 📁 `routes/admin.js`
- **What it is:** The administrator-only management route file.
- **What it does:** It lists pending/approved pharmacists, approves or rejects applications, lists normal users, calculates platform statistics, exposes subscription payments, and can update a pharmacist subscription. Every listed route requires the admin role.
- **Analogy:** Like the control room used to approve new shops and inspect platform health.

### 📁 `models/User.js`
- **What it is:** The MongoDB blueprint for every person/account.
- **What it does:** It defines common details, role, pharmacy verification fields/documents, map details, and subscription/payment history. Before saving a changed password it hashes it with bcrypt; users/admins are automatically approved, while pharmacists start unapproved.
- **Analogy:** Like one master registration form with extra sections for shop owners.

### 📁 `models/Order.js`
- **What it is:** The MongoDB blueprint for an order.
- **What it does:** It stores customer, pharmacist, medicine lines, prices, payment method/status, Stripe session, delivery contact/address, and journey status. Before saving, it creates a readable unique `ORD...` number and adds database indexes for quicker common lookups.
- **Analogy:** Like a detailed delivery receipt filed under both the buyer and the pharmacy.

### 📁 `models/Review.js`
- **What it is:** The MongoDB blueprint for a pharmacy review.
- **What it does:** It records customer, pharmacy, 1–5 star rating, limited-length comment, and dates. A unique database rule stops the same customer reviewing the same pharmacy twice.
- **Analogy:** Like a feedback card with a rule of one card per customer per shop.

### 📁 `middleware/auth.js`
- **What it is:** Reusable backend identity/permission guards.
- **What it does:** `protect` reads a JWT from the secure cookie or Bearer header and loads the matching user; `authorize` checks the required role; `checkApproval` stops unapproved pharmacists where used. It returns 401 for no/invalid identity and 403 for a valid person without permission.
- **Analogy:** Like a guard who checks your badge, then checks whether your badge opens this particular door.

### 📁 `middleware/upload.js`
- **What it is:** The controlled file-upload handler.
- **What it does:** It creates upload folders, gives files safe timestamped names, limits files to 5 MB, and accepts only image formats for chats/medicines or image/PDF formats for verification documents. It has separate destinations for chat, medicine, and document files.
- **Analogy:** Like a mailroom that accepts only allowed parcel types, labels them safely, and sends them to the correct shelf.

### 📁 `utils/jwt.js`
- **What it is:** The JSON Web Token helper.
- **What it does:** It creates signed login tokens from a user ID, verifies them later, and sends a successful login response with a HttpOnly cookie. HttpOnly means page JavaScript cannot read the token, reducing damage from certain browser attacks.
- **Analogy:** Like issuing a sealed, time-limited visitor pass that guards can verify but ordinary people cannot rewrite.

### 📁 `utils/email.js`
- **What it is:** The reusable Nodemailer email helper.
- **What it does:** It creates a mail connection from environment settings and sends general emails, order confirmations, and order-status update emails. Order routes call it after important order events.
- **Analogy:** Like the platform’s automatic email clerk who sends receipts and delivery updates.

### 📁 `socket.js`
- **What it is:** The backend Socket.io live-communication server.
- **What it does:** It authenticates socket connections with the login token, puts people into user/pharmacy rooms, tracks online users, and handles live messages, read receipts, typing indicators, and disconnects. Order routes also use it to broadcast order updates to the appropriate rooms.
- **Analogy:** Like a secure telephone exchange connecting only the people involved in a conversation or order.

### 📁 `backend/.env` (represented safely by `.env.example`)
- **What it is:** A private settings file that must never be committed with real secrets.
- **What it does:** It gives the server its port/mode, MongoDB address, JWT secret/lifetime, cookie lifetime, and permitted frontend address. The actual project file may also contain provider keys used by payment, routes, and email; explain names only, never show values.
- **Analogy:** Like a locked key cabinet holding addresses and keys rather than putting them on the reception wall.

| Environment variable | Simple purpose |
|---|---|
| `PORT` | Backend door number; this project defaults to 5000. |
| `NODE_ENV` | Says whether the app is being developed or deployed, affecting cookie security. |
| `MONGO_URI` | Private address/credentials for MongoDB Atlas, the data filing cabinet. |
| `JWT_SECRET` | Secret ink used to sign and verify login passes. |
| `JWT_EXPIRE` | How long a login token remains valid. |
| `COOKIE_EXPIRE` | How many days the browser’s login cookie stays. |
| `FRONTEND_URL` | The permitted React website address for cross-origin requests. |
| `STRIPE_SECRET_KEY` | Private Stripe key used to create payment sessions. |
| `STRIPE_WEBHOOK_SECRET` | Secret used to prove a payment update really came from Stripe. |
| `ORS_API_KEY` | Key for OpenRouteService driving-route calculations. |
| Email settings such as `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM` | The mail-server address, login, and sender identity used by Nodemailer. |

## 🤖 AI Backend: FastAPI

### 📁 `ai-backend/main.py`
- **What it is:** The FastAPI application for PharmaBot and prescription analysis.
- **What it does:** It exposes `/api/chat` and `/api/prescription-scan`, validates input/image size/type, searches pharmacy medicine data through the Node backend, applies guardrails, and returns structured answers. It can use Groq, Gemini, and SambaNova; DeepSeek setup/status is also present, but the main shown chat race launches Groq, Gemini, and SambaNova.
- **Analogy:** Like a specialist pharmacy assistant who first checks safe answer cards, then calls several expert lines at once and listens to the first helpful reply.

#### 🧠 The AI architecture, in plain English

- **Step 1 — vague-symptom check:** Messages such as “I have pain” are too unclear, so the bot asks for useful detail instead of guessing. *Analogy: a doctor asking “where, how long, and how severe?” before replying.*
- **Step 2 — medicine cache:** Exact common questions such as “what is Panadol” can be answered instantly from a built-in set of prepared medical responses. *Analogy: a pharmacist reaching for a ready reference card.*
- **Step 3 — medicine wall:** A keyword check redirects unrelated conversation back to medicine/pharmacy topics. *Analogy: a clinic receptionist keeping the conversation at the health desk.*
- **Step 4 — parallel API race:** For a suitable new question, Groq, Gemini, and SambaNova requests start at the same time; the first useful answer wins and the slower requests are cancelled. *Analogy: ringing three qualified pharmacists and taking the first clear answer.*
- **Pharmacy search:** When the wording asks where to buy/find a medicine, the AI service calls the Node compare endpoint and formats actual stock/price results. *Analogy: checking the real shop inventory before promising availability.*
- **Prescription scan:** Tesseract OCR reads text from a JPG/PNG (up to 5 MB); the AI race tries to structure medicines, warnings, and a summary, with an OCR-only fallback when providers fail. *Analogy: reading a handwritten note, then asking an expert to organise it neatly.*

---

# Part 2 — 🔄 How Everything Connects

## 👤 Story 1: A customer opens MedZone

1. The browser loads React at port 5173; `App.jsx` chooses the public home page and `AuthContext` asks `/api/auth/me` whether a login cookie exists.
2. The customer can browse medicines/pharmacies as a guest. `api.js` sends requests to Express at port 5000 with cookies when available.
3. Express route files query MongoDB Atlas and return approved pharmacy/medicine data; React turns that data into cards and maps.
4. After login, `SocketContext` opens a secure Socket.io connection. Now new notifications, messages, and order updates can appear immediately.

## 💊 Story 2: A pharmacist adds a medicine

1. The pharmacist logs in and `App.jsx` allows the pharmacist-only dashboard.
2. In `PharmacistUI/Medicines.jsx`, they enter name, price, stock, category, expiry/description, and optionally choose an image.
3. The page validates the important values and sends text + image together as `FormData` to `/api/medicines`.
4. `upload.js` accepts only safe allowed image types up to 5 MB and stores a safe filename; `medicine.js` saves the medicine record in MongoDB for that pharmacist.
5. Customers can now discover it only if that pharmacist is approved; comparison/best-deal screens use the new stock and price.

## 🛒 Story 3: Someone places an order

1. A logged-in customer selects medicines and gives contact/delivery details in the medicine page.
2. The frontend asks the protected order API to create an order. MongoDB stores medicine lines, total, customer, pharmacy, payment choice, and initial **Pending** status.
3. For cash on delivery, the order is labelled COD. For online payment, `PaymentButton` asks Express to create a Stripe Checkout session and sends the customer to Stripe.
4. Stripe sends a signed webhook to Express after the bank result; `payments.js` verifies the signature and marks the matching order paid (or handles failure/rejection as coded).
5. The pharmacy sees the order in `Orders.jsx` and accepts/rejects it, then advances it to Dispatched/Delivered. The backend sends an email and a Socket.io `order_update` to both parties.
6. `trackorder.jsx` hears the live event, reloads the customer’s order, and moves the visual timeline without the customer refreshing the page.

## 💬 Story 4: The chatbot answers a question

1. The customer writes in `ChatWidget.jsx`. A “where can I buy…” type request first asks the Node backend for nearby best deals; browser location helps rank them.
2. Other questions go to FastAPI at port 8000. FastAPI validates the message and scans it with safety guardrails.
3. It asks for detail if symptoms are vague, checks the instant cache, blocks unrelated topics with the medicine wall, or searches real pharmacy stock if a medicine-buying question is recognised.
4. Otherwise, Groq, Gemini, and SambaNova run in parallel; the first useful answer is returned and output guardrails check it before the widget displays it.

## 🧑‍⚖️ Story 5: An admin logs in

1. The admin uses the dedicated `AdminLogin.jsx` page; `/auth/admin-login` rejects customer/pharmacist accounts.
2. `AdminGuard` and `AdminLayout` both protect admin URLs, so a non-admin is redirected away.
3. The dashboard shows people, pending pharmacy applications, review statistics, subscription payment revenue, and recent activity.
4. The admin can approve/reject pharmacist applications, view users/statistics, remove reviews when necessary, and inspect/update subscription records through admin-only routes.

---

# Part 3 — 🧱 Major Topic Categories

## 🔒 Category 1: Authentication & Security

### JWT tokens
- **What it is:** A signed, time-limited digital login pass.
- **What it does:** `jwt.js` puts the user ID into a signed token; `auth.js` verifies it on protected requests and loads the user.
- **Why we used it:** It lets the backend recognise a returning user without asking for their password on every click.

### bcrypt password hashing
- **What it is:** A one-way scrambling method for passwords.
- **What it does:** `User.js` turns passwords into bcrypt hashes before saving and compares a login password against the hash later.
- **Why we used it:** A database leak should not reveal people’s original passwords in plain text.

### Role-based access (admin / pharmacist / user)
- **What it is:** Different permissions for different kinds of account.
- **What it does:** The user model records a role; frontend guards and backend `authorize(...)` checks restrict dashboards and actions to the right role.
- **Why we used it:** A customer must not approve pharmacies, and a pharmacist must not manage the entire platform.

### Route guards
- **What it is:** Checkpoints before opening a protected page or API route.
- **What it does:** `App.jsx` guards React routes, while backend `protect`/`authorize` guards the real data routes; admin has a dedicated login endpoint.
- **Why we used it:** Frontend hiding alone is not enough—backend checks protect the actual data too.

### File-upload validation
- **What it is:** Rules for which files can enter the system.
- **What it does:** `upload.js` limits files to 5 MB, permits image extensions for product/chat images and image/PDF for verification documents, and gives safe filenames.
- **Why we used it:** It reduces unsafe/unwanted uploads and keeps storage organised.

### Stripe webhook security
- **What it is:** Verification that a payment result genuinely came from Stripe.
- **What it does:** Express gives the webhook the untouched raw request body; `payments.js` checks Stripe’s signature using `STRIPE_WEBHOOK_SECRET` before changing payment/subscription records.
- **Why we used it:** A browser page alone must never be trusted as proof that money was paid.

## 📡 Category 2: Real-Time Features & Communication

### Socket.io order notifications
- **What it is:** A persistent live connection between browser and server.
- **What it does:** The backend emits `order_update` events to the specific customer/pharmacy rooms when order status changes; React reloads the relevant view.
- **Why we used it:** Customers see delivery progress quickly without manually refreshing.

### Email notifications (Nodemailer)
- **What it is:** Automated email sending from the backend.
- **What it does:** `email.js` sends order confirmations and later status-update emails using configured mail-server credentials.
- **Why we used it:** Email gives customers a record even when they are not currently on the website.

### Live order tracking
- **What it is:** A visual status timeline for each order.
- **What it does:** `trackorder.jsx` maps stored status values to Pending → Confirmed → Dispatched → Delivered, with a clear rejected state and payment badge.
- **Why we used it:** It makes the order process transparent and reduces “where is my order?” uncertainty.

### Customer–pharmacist chat
- **What it is:** Direct private messaging between the buyer and pharmacy.
- **What it does:** Socket handlers manage messages, typing indicators, read markers, online state, and role-specific rooms; chat routes/models support saved conversations/messages.
- **Why we used it:** Customers can clarify availability or an order with the person who manages that pharmacy.

## 🧠 Category 3: Smart Features & AI

### AI chatbot architecture
- **What it is:** A staged safety-and-speed decision process before using external AI.
- **What it does:** It asks for detail on vague symptoms, checks prepared answers, limits scope to medicine topics, then races AI providers for a fresh response.
- **Why we used it:** It aims for quicker, more focused answers and avoids unnecessary AI calls.

### Medicine cache
- **What it is:** A small built-in library of exact common medicine questions and answers.
- **What it does:** `check_cache` normalises the message and returns a saved response immediately when it exactly matches a known question.
- **Why we used it:** It is fast, does not depend on an external AI service, and handles frequent questions consistently.

### Medicine wall
- **What it is:** A domain boundary for the chatbot.
- **What it does:** `is_medical_question` checks for medical/pharmacy keywords and redirects unrelated requests to the intended topic.
- **Why we used it:** MedZone’s bot should stay a medicine helper instead of becoming a general chat service.

### Parallel API race (Groq / Gemini / SambaNova)
- **What it is:** Asking several AI services at the same time.
- **What it does:** Async tasks run concurrently; the first meaningful answer is returned and the others are cancelled. The same idea is used for prescription analysis with a timeout.
- **Why we used it:** One provider can be slow, unavailable, or quota-limited, so the first healthy response improves reliability and speed.

### OCR prescription scanning
- **What it is:** Optical Character Recognition—turning text in an image into selectable digital text.
- **What it does:** The FastAPI endpoint accepts a small image, uses Tesseract OCR, then asks the AI race to identify medicines/warnings/summary; it falls back to OCR-derived information if AI fails.
- **Why we used it:** It helps users understand a prescription image while still telling them to consult a pharmacist.

### Smart medicine ranking (Haversine distance + fuel cost)
- **What it is:** A way to compare the real cost of getting a medicine, not just its shelf price.
- **What it does:** The best-deals flow uses customer/pharmacy coordinates, Haversine straight-line distance, an estimated fuel cost (the chat format states Rs 10/km), price, and estimated travel time to rank offers.
- **Why we used it:** The lowest sticker price may be farther away and cost more to collect.

### Review system with leaderboard
- **What it is:** Customer star ratings/comments plus a pharmacy ranking.
- **What it does:** One review per customer/pharmacy is stored, average/rating counts are calculated, and `/reviews/top-pharmacies` feeds the pharmacist dashboard leaderboard.
- **Why we used it:** It gives customers social proof and gives pharmacies a reason to provide good service.

---

# 🎤 Demo Day Cheat Sheet

1. **“MedZone connects customers, verified pharmacies, and administrators in one platform—finding medicine, ordering it, tracking it, and communicating in real time.”**
2. **“We separate responsibilities: React is the user interface, Express/MongoDB owns the secure records and rules, and FastAPI powers the medical assistant.”**
3. **“Security is layered: passwords are hashed, login uses signed HttpOnly cookies, roles guard both screens and APIs, uploads are validated, and Stripe webhooks verify payment results.”**
4. **“When a pharmacist changes an order, Socket.io and email notify the customer, and the live tracking timeline updates without a manual refresh.”**
5. **“Our chatbot is designed for reliability: quick cached answers when possible, medical-topic limits for safety, real pharmacy-stock lookup, and a race between multiple AI providers for the fastest useful reply.”**

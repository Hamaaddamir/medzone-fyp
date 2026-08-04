# MeDZone FYP Project Documentation

## 1. Project Title
**MeDZone - Online Medicine Ordering, Pharmacy Management, and Real-Time Communication Platform**

## 2. System Overview
MeDZone is a full-stack healthcare web platform that connects three main roles:
- **Users/Customers**: browse medicines, discover approved pharmacies, place and track orders, chat with pharmacists, and receive notifications.
- **Pharmacists**: register and await admin approval, manage medicine inventory, process customer orders, chat with users, and manage profile/billing-facing UI.
- **Admin**: approve/reject pharmacists, monitor users/pharmacists, review payments, and analyze platform statistics.

The system uses:
- A **React + Vite frontend** (`medzone-fyp`) for all user interfaces.
- An **Express + MongoDB backend** (`backend`) for APIs, authentication, and business logic.
- **Socket.IO** for real-time chat and notification push updates.

---

## 3. Functional Requirements

### 3.1 Authentication and Authorization
- User/pharmacist signup with role selection.
- Login/logout using JWT stored in HttpOnly cookie.
- Session persistence via `/api/auth/me`.
- Route protection middleware for private APIs.
- Role-based authorization (`user`, `pharmacist`, `admin`).
- Pharmacist approval gate (unapproved pharmacists can be restricted).

### 3.2 User Module
- View home page and symptom box.
- Search medicines and browse categories.
- View emergency medicines.
- Browse approved pharmacies and pharmacy-specific medicine catalogs.
- Place orders and track own orders.
- Chat with pharmacists.
- Receive and manage notifications.

### 3.3 Pharmacist Module
- Register as pharmacist with pharmacy details.
- Wait for admin approval.
- Manage medicines (create/read/update/delete).
- View and process incoming orders.
- Update order statuses.
- Real-time chat with users.
- View notifications.
- Profile and billing/subscription pages (UI implemented; some backend endpoints pending).

### 3.4 Admin Module
- View dashboard metrics.
- List pending and approved pharmacists.
- Approve/reject pharmacist accounts.
- View user lists.
- View payment records.
- Update pharmacist subscription details.

### 3.5 Communication and Notification
- Real-time messaging between users and pharmacists.
- Typing indicators.
- Online user presence list.
- Notification creation for messages and order lifecycle events.
- Notification unread counts and mark-as-read operations.

---

## 4. Non-Functional Requirements

### 4.1 Security
- Password hashing with `bcryptjs`.
- JWT authentication with secret key.
- HttpOnly cookies to reduce XSS token theft risk.
- SameSite cookie policy for CSRF resistance.
- CORS configured for frontend origins.

### 4.2 Performance
- MongoDB indexes on frequently queried fields:
  - Medicines by pharmacist/category.
  - Orders by pharmacist/customer/status.
  - Conversations/messages and notifications.
- Server-side filtering and sorting on major listings.

### 4.3 Scalability
- Modular backend route structure (auth/admin/orders/etc.).
- Role-based middleware reused across modules.
- Socket.IO event-driven architecture for real-time communication.

### 4.4 Usability
- Role-based UI separation (Admin/User/Pharmacist layouts).
- Bootstrap-based responsive design.
- Clean page routing with React Router.

### 4.5 Reliability and Maintainability
- Clear folder separation (`routes`, `models`, `middleware`, `services`, `pages`).
- Environment-based configuration via `.env`.
- Service-layer abstraction in frontend for API calls.

---

## 5. Hardware Requirements

### 5.1 Development Machine (Recommended)
- CPU: Intel i5 / Ryzen 5 or above
- RAM: 8 GB minimum (16 GB recommended)
- Storage: 5+ GB free space (project + Node modules + MongoDB data)
- Internet: required for dependency installation

### 5.2 Deployment/Runtime (Minimum)
- CPU: 2 vCPU
- RAM: 4 GB
- Storage: SSD recommended for DB performance

---

## 6. Software Requirements
- **OS**: Windows/Linux/macOS
- **Node.js**: v14+ (project typically uses modern Node for ES modules)
- **npm**: included with Node
- **MongoDB**: local or hosted instance
- **Browser**: Chrome/Edge/Firefox
- **IDE**: Cursor/VS Code (recommended)

### 6.1 Frontend Stack
- React 19
- React DOM 19
- React Router DOM 7
- Axios
- Bootstrap + Bootstrap Icons
- Socket.IO Client
- Vite

### 6.2 Backend Stack
- Express
- Mongoose
- JWT (`jsonwebtoken`)
- `bcryptjs`
- `cookie-parser`
- `cors`
- `dotenv`
- Socket.IO
- Nodemon (dev)

---

## 7. Resource Requirements
- Human resources:
  - 1 Full-stack developer (student developer)
  - Optional supervisor/reviewer for QA and acceptance
- Technical resources:
  - Local MongoDB server
  - npm registry access
  - Testing tools (browser dev tools, Postman/Thunder Client optional)

---

## 8. Database Requirement
The system uses **MongoDB** with **Mongoose ODM**.

- Connection string from environment variable: `MONGODB_URI`
- Default development database: `medzone`
- Primary collections:
  - `users`
  - `medicines`
  - `orders`
  - `conversations`
  - `messages`
  - `notifications`

---

## 9. System Architecture

### 9.1 Architectural Style
**Three-tier architecture**:
1. Presentation Layer: React frontend
2. Application Layer: Express API + Socket server
3. Data Layer: MongoDB

### 9.2 Request Flow
1. Frontend calls backend API through Axios instance (`withCredentials: true`).
2. Backend validates JWT from cookie via `protect` middleware.
3. Role checks applied by `authorize(...)`.
4. Route handlers execute business logic and interact with MongoDB models.
5. Response returned as JSON.

### 9.3 Real-Time Flow
1. Frontend socket client connects to backend Socket.IO server.
2. Socket auth validates JWT from cookie.
3. `onlineUsers` map tracks active user socket IDs.
4. Chat/notification events are emitted to target sockets in real time.

---

## 10. Design Methodology
- **Modular design**: features split into modules (auth, admin, medicines, orders, chat, notifications).
- **Role-based design**: clear role separation in routes and UI.
- **Service-oriented frontend**: API calls encapsulated in `src/services/*`.
- **Component-driven UI**: pages + reusable components + layout wrappers.
- **Incremental development approach**:
  - Start with auth + role model
  - Add medicine and pharmacy browsing
  - Add ordering workflow
  - Add admin governance and subscriptions
  - Add chat and notifications

---

## 11. Database Design (Schema-Level)

### 11.1 User Model (`backend/models/User.js`)
Key fields:
- `name`, `email`, `password`, `role`
- `isApproved` (auto-true for user/admin, pending for pharmacist)
- Pharmacist fields: `pharmacyName`, `licenseNumber`
- Subscription fields: `subscriptionPlan`, `subscriptionStatus`, `subscriptionStartDate`, `subscriptionEndDate`
- `paymentHistory[]` with `amount`, `plan`, `status`, `paymentDate`, `transactionId`

Business rules:
- Password hashed in `pre('save')`.
- Email unique + validated.
- Role enum: `user | pharmacist | admin`.

### 11.2 Medicine Model (`backend/models/Medicine.js`)
Key fields:
- `name`, `price`, `stockQuantity`, `prescriptionRequired`
- `category`, `expiryDate`, `description`, `image`, `isEmergency`
- `pharmacistId` (ref to `User`)

Indexes:
- `{ pharmacistId: 1 }`
- `{ category: 1 }`

### 11.3 Order Model (`backend/models/Order.js`)
Key fields:
- `orderId` (auto-generated), `customerId`, `pharmacistId`
- `medicines[]` with item details
- `totalAmount`, `paymentStatus`, `orderStatus`
- `deliveryAddress`, `contactNumber`

Indexes:
- `{ pharmacistId: 1 }`
- `{ customerId: 1 }`
- `{ orderStatus: 1 }`

### 11.4 Conversation Model (`backend/models/Conversation.js`)
- `participants[]` (user IDs)
- `lastMessage`, `lastMessageAt`
- index: `{ participants: 1 }`

### 11.5 Message Model (`backend/models/Message.js`)
- `conversationId`, `sender`, `receiver`, `content`, `read`
- index: `{ conversationId: 1, createdAt: 1 }`

### 11.6 Notification Model (`backend/models/Notification.js`)
- `userId`, `type`, `title`, `body`, `relatedId`, `read`
- types include: `message`, `order_confirmed`, `order_dispatched`, `order_delivered`, `order_rejected`, `order_placed`
- index: `{ userId: 1, read: 1, createdAt: -1 }`

---

## 12. API Design and Backend Functions

### 12.1 Authentication APIs (`/api/auth`)
- `POST /signup` - register user/pharmacist
- `POST /login` - login and set JWT cookie
- `POST /logout` - clear token cookie
- `GET /me` - get authenticated user

Core authentication functions:
- `generateToken(userId)` in `utils/jwt.js`
- `verifyToken(token)`
- `sendTokenResponse(user, statusCode, res)`
- `protect`, `authorize`, `checkApproval` middleware in `middleware/auth.js`

### 12.2 Admin APIs (`/api/admin`)
- Pending pharmacists, all pharmacists, approve/reject pharmacist
- Users list
- Dashboard stats
- Payments listing
- Subscription updates for pharmacists

### 12.3 Medicine APIs (`/api/medicines`)
- Public search
- Public emergency medicine list
- Pharmacist CRUD for own medicines

### 12.4 Order APIs (`/api/orders`)
- User: place order, view own orders
- Pharmacist: list orders, accept/reject, update status
- Integrated stock reduction and customer/pharmacist notifications

### 12.5 Pharmacy APIs (`/api/pharmacies`)
- Public approved pharmacy list
- Public medicines by pharmacy

### 12.6 Chat APIs (`/api/chat`)
- List conversations
- Create/find conversation
- Get messages in conversation
- Mark conversation messages as read

### 12.7 Notification APIs (`/api/notifications`)
- Get notifications
- Unread count
- Mark one read
- Mark all read

---

## 13. Frontend Design and Pages

### 13.1 Routing and Layout
Main routing is defined in `src/App.jsx` with three major sections:
- **Admin routes** under `AdminLayout`
- **User routes** under `UserLayout`
- **Pharmacist routes** under `PharmacistLayout`

### 13.2 Page Inventory

#### Entry & Auth
- `src/auth/SelectRole.jsx`
- `src/pages/auth/Login.jsx`
- `src/pages/auth/Signup.jsx`

#### Admin Pages
- `src/pages/admin/AdminLayout.jsx`
- `src/pages/admin/AdminDashboard.jsx`
- `src/pages/admin/Pharmacies.jsx`
- `src/pages/admin/Users.jsx`
- `src/pages/admin/Payments.jsx`
- `src/pages/admin/Statistics.jsx`

#### User Pages
- `src/pages/medzone/home.jsx`
- `src/pages/medzone/pharmacies.jsx`
- `src/pages/medzone/PharmacyDetail.jsx`
- `src/pages/medzone/medicines.jsx`
- `src/pages/medzone/Emergency.jsx`
- `src/pages/medzone/about.jsx`
- `src/pages/medzone/recommendations.jsx`
- `src/pages/medzone/trackorder.jsx`
- `src/pages/medzone/UserChats.jsx`
- `src/pages/medzone/UserNotifications.jsx`

#### Pharmacist Pages
- `src/PharmacistUI/Register.jsx`
- `src/PharmacistUI/Pending.jsx`
- `src/PharmacistUI/Subscription.jsx`
- `src/PharmacistUI/PharmacistLayout.jsx`
- `src/PharmacistUI/Dashboard.jsx`
- `src/PharmacistUI/Medicines.jsx`
- `src/PharmacistUI/Orders.jsx`
- `src/PharmacistUI/Billing.jsx`
- `src/PharmacistUI/Profile.jsx`
- `src/PharmacistUI/chat.jsx`
- `src/PharmacistUI/Notifications.jsx`

---

## 14. Frontend Service Functions (Business Logic Layer)

### 14.1 Auth Service (`src/services/auth.service.js`)
- `signup(userData)`
- `login(credentials)`
- `logout()`
- `getCurrentUser()`

### 14.2 Admin Service (`src/services/admin.service.js`)
- `getPendingPharmacists()`
- `getAllPharmacists()`
- `approvePharmacist(id)`
- `rejectPharmacist(id)`
- `getAllUsers()`
- `getStatistics()`
- `getPayments()`
- `updateSubscription(id, subscriptionData)`

### 14.3 Medicine Service (`src/services/medicine.service.js`)
- `getMedicines()`
- `searchMedicines(query)`
- `getEmergencyMedicines()`
- `addMedicine(medicineData)`
- `updateMedicine(id, medicineData)`
- `deleteMedicine(id)`

### 14.4 Order Service (`src/services/order.service.js`)
- `placeOrder(orderData)`
- `getMyOrders()`
- `getOrders(filters)`
- `acceptOrder(id)`
- `rejectOrder(id)`
- `updateOrderStatus(id, status)`

### 14.5 Pharmacy Service (`src/services/pharmacy.service.js`)
- `getPharmacies()`
- `getPharmacyMedicines(pharmacyId)`

### 14.6 Chat Service (`src/services/chat.service.js`)
- `getConversations()`
- `createConversation(participantId)`
- `getMessages(conversationId)`
- `markAsRead(conversationId)`

### 14.7 Notification Service (`src/services/notification.service.js`)
- `getNotifications()`
- `getUnreadCount()`
- `markAsRead(id)`
- `markAllAsRead()`

### 14.8 Other Service Modules
- `profile.service.js`: profile, password, and logo methods (currently references backend endpoints not found in current backend routes).
- `billing.service.js`: billing/subscription helper methods (contains placeholder payment endpoint calls not found in current backend routes).
- `api.js`: Axios base client + 401 redirect interceptor logic.
- `socket.js`: socket client singleton (`getSocket`, `connectSocket`, `disconnectSocket`).

---

## 15. Authentication Workflow (Detailed)

1. User submits login/signup form in frontend.
2. Frontend service posts credentials to backend auth route.
3. Backend validates input and credentials against `User` model.
4. On success, backend generates JWT and sets `token` HttpOnly cookie.
5. Frontend calls `/api/auth/me` to restore user state through `AuthContext`.
6. `AuthContext` stores:
   - `user`
   - `isAuthenticated`
   - `loading`
7. Protected backend routes run:
   - `protect` (JWT verification + user load)
   - `authorize` (role validation)

---

## 16. Order Processing Workflow (Detailed)
1. User selects medicines and submits order request.
2. Backend validates stock and medicine existence.
3. Items are grouped by pharmacist, creating one order per pharmacy.
4. Stock is decremented from medicine inventory.
5. Pharmacist notifications are created and sent via socket if online.
6. Pharmacist accepts/rejects/updates status.
7. Customer is notified on each significant status change.

---

## 17. Chat and Notification Workflow (Detailed)

### 17.1 Chat
- Conversation created/reused via REST.
- Messages sent over socket event `sendMessage`.
- Message stored in DB, conversation metadata updated.
- Receiver receives `newMessage` event if online.
- Read receipts supported via `markRead`.

### 17.2 Notification
- Notifications stored in DB for persistence.
- Socket pushes `newNotification` for real-time UX.
- Frontend badge count maintained using unread-count API + socket increments.

---

## 18. File Inventory (Project Files)

### 18.1 Root
- `package.json`
- `package-lock.json`
- `QUICK_REFERENCE.md`

### 18.2 Backend Files (`backend`)
- `backend/server.js`
- `backend/createAdmin.js`
- `backend/package.json`
- `backend/package-lock.json`
- `backend/README.md`
- `backend/.env.example`
- `backend/config/db.js`
- `backend/middleware/auth.js`
- `backend/utils/jwt.js`
- `backend/socket.js`
- `backend/models/User.js`
- `backend/models/Medicine.js`
- `backend/models/Order.js`
- `backend/models/Conversation.js`
- `backend/models/Message.js`
- `backend/models/Notification.js`
- `backend/routes/auth.js`
- `backend/routes/admin.js`
- `backend/routes/medicine.js`
- `backend/routes/order.js`
- `backend/routes/pharmacies.js`
- `backend/routes/chat.js`
- `backend/routes/notification.js`

### 18.3 Frontend Core (`medzone-fyp/src`)
- `medzone-fyp/src/main.jsx`
- `medzone-fyp/src/App.jsx`
- `medzone-fyp/src/App.css`
- `medzone-fyp/src/index.css`

### 18.4 Frontend Pages
- `medzone-fyp/src/pages/auth/Login.jsx`
- `medzone-fyp/src/pages/auth/Signup.jsx`
- `medzone-fyp/src/pages/auth/Auth.css`
- `medzone-fyp/src/pages/admin/AdminLayout.jsx`
- `medzone-fyp/src/pages/admin/AdminDashboard.jsx`
- `medzone-fyp/src/pages/admin/Pharmacies.jsx`
- `medzone-fyp/src/pages/admin/Users.jsx`
- `medzone-fyp/src/pages/admin/Payments.jsx`
- `medzone-fyp/src/pages/admin/Statistics.jsx`
- `medzone-fyp/src/pages/admin/AdminDashboard.css`
- `medzone-fyp/src/pages/admin/AdminPages.css`
- `medzone-fyp/src/pages/medzone/UserLayout.jsx`
- `medzone-fyp/src/pages/medzone/home.jsx`
- `medzone-fyp/src/pages/medzone/pharmacies.jsx`
- `medzone-fyp/src/pages/medzone/PharmacyDetail.jsx`
- `medzone-fyp/src/pages/medzone/medicines.jsx`
- `medzone-fyp/src/pages/medzone/Emergency.jsx`
- `medzone-fyp/src/pages/medzone/about.jsx`
- `medzone-fyp/src/pages/medzone/recommendations.jsx`
- `medzone-fyp/src/pages/medzone/trackorder.jsx`
- `medzone-fyp/src/pages/medzone/UserChats.jsx`
- `medzone-fyp/src/pages/medzone/UserNotifications.jsx`
- `medzone-fyp/src/pages/medzone/page.css`
- `medzone-fyp/src/pages/medzone/user-pharmacies.css`
- `medzone-fyp/src/pages/medzone/user-medicines.css`
- `medzone-fyp/src/pages/medzone/user-emergency.css`
- `medzone-fyp/src/pages/medzone/user-trackorder.css`
- `medzone-fyp/src/pages/medzone/recommendations.css`

### 18.5 Frontend Components
- `medzone-fyp/src/components/PharmacistNav.jsx`
- `medzone-fyp/src/components/PharmacistNav.css`
- `medzone-fyp/src/components/medzone/header.jsx`
- `medzone-fyp/src/components/medzone/header.css`
- `medzone-fyp/src/components/medzone/UserNav.jsx`
- `medzone-fyp/src/components/medzone/UserNav.css`
- `medzone-fyp/src/components/medzone/Pharmacistheader.jsx`
- `medzone-fyp/src/components/medzone/symptombox.jsx`
- `medzone-fyp/src/components/medzone/symptombox.css`
- `medzone-fyp/src/components/medzone/medicinesearch.jsx`

### 18.6 Pharmacist UI
- `medzone-fyp/src/PharmacistUI/Register.jsx`
- `medzone-fyp/src/PharmacistUI/Pending.jsx`
- `medzone-fyp/src/PharmacistUI/Subscription.jsx`
- `medzone-fyp/src/PharmacistUI/PharmacistLayout.jsx`
- `medzone-fyp/src/PharmacistUI/Dashboard.jsx`
- `medzone-fyp/src/PharmacistUI/Medicines.jsx`
- `medzone-fyp/src/PharmacistUI/Orders.jsx`
- `medzone-fyp/src/PharmacistUI/Billing.jsx`
- `medzone-fyp/src/PharmacistUI/Profile.jsx`
- `medzone-fyp/src/PharmacistUI/chat.jsx`
- `medzone-fyp/src/PharmacistUI/Notifications.jsx`
- `medzone-fyp/src/PharmacistUI/pharmacist.css`

### 18.7 Frontend Services/Context/Styles/Auth
- `medzone-fyp/src/services/api.js`
- `medzone-fyp/src/services/auth.service.js`
- `medzone-fyp/src/services/admin.service.js`
- `medzone-fyp/src/services/medicine.service.js`
- `medzone-fyp/src/services/order.service.js`
- `medzone-fyp/src/services/pharmacy.service.js`
- `medzone-fyp/src/services/chat.service.js`
- `medzone-fyp/src/services/notification.service.js`
- `medzone-fyp/src/services/profile.service.js`
- `medzone-fyp/src/services/billing.service.js`
- `medzone-fyp/src/services/socket.js`
- `medzone-fyp/src/context/AuthContext.jsxx`
- `medzone-fyp/src/context/SocketContext.jsx`
- `medzone-fyp/src/auth/SelectRole.jsx`
- `medzone-fyp/src/auth/SelectRole.css`
- `medzone-fyp/src/styles/chat.css`
- `medzone-fyp/src/styles/colors.css`
- `medzone-fyp/src/styles/notifications.css`

---

## 19. Current Gaps / Future Enhancement Points
- `profile.service.js` references endpoints not currently implemented in backend routes:
  - `/auth/updatedetails`
  - `/auth/updatepassword`
  - `/auth/upload-logo`
- `billing.service.js` references placeholder endpoints not currently implemented:
  - `/payments/create-subscription`
  - `/payments/history`
- Possible future enhancements:
  - payment gateway integration
  - prescription upload and verification
  - stronger audit logs and admin activity trails
  - automated testing suite (unit/integration/e2e)

---

## 20. Conclusion
MeDZone demonstrates a complete role-based healthcare commerce platform using modern web technologies. It integrates authentication, medicine management, order workflows, administrative control, and real-time communication into a single system. The architecture is modular and suitable for extension into production-level features such as payment integration, advanced profile management, and cloud deployment.


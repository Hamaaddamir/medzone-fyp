# 🧑‍💻 MeDZone FYP — Member 2 Contribution (50%)
### Developer: [Friend's Name Here]
### Project: MeDZone — Online Pharmacy & Medicine Ordering Platform
### Tech Stack: Node.js · Express.js · MongoDB · React · Vite · Socket.io · Bootstrap

---

## 📌 Overview of My Contribution

I was responsible for **50% of the full project** — covering the real-time Socket.io communication engine, the complete medicine and order management systems, the full pharmacist dashboard (frontend + backend), the chat & notification systems, and advanced user-facing pages. Both my partner and I worked across all three layers: **Frontend, Backend, and Database**.

---

## 🗄️ DATABASE LAYER — MongoDB Schemas I Designed

### 1. `backend/models/Medicine.js` — Medicine Schema

```js
const medicineSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    stockQuantity: { type: Number, required: true, min: 0, default: 0 },
    prescriptionRequired: { type: Boolean, default: false },
    category: {
        type: String,
        required: true,
        enum: ['Pain Relief','Antibiotics','Vitamins','First Aid',
               'Diabetes','Heart','Digestive','Respiratory','Other']
    },
    expiryDate: { type: Date, required: true },
    image: { type: String, default: '' },
    description: { type: String, default: '' },
    isEmergency: { type: Boolean, default: false },
    pharmacistId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

medicineSchema.index({ pharmacistId: 1 });
medicineSchema.index({ category: 1 });
```

**Key Design Decisions:**
- `enum` on `category` — enforces exactly 9 allowed categories at the database level, preventing dirty data.
- `isEmergency` boolean flag — a single field that toggles a medicine into the emergency listing visible on the public emergency page.
- `pharmacistId` reference — every medicine is always linked to its owning pharmacist, enabling per-pharmacy filtering.
- Dual indexes on `pharmacistId` and `category` — dramatically speeds up the two most common queries: "get all medicines by this pharmacist" and "filter by category".
- Image stored as a URL string path (`/uploads/medicines/filename.jpg`) rather than binary — keeps MongoDB documents small and lets Express serve the file statically.

---

### 2. `backend/models/Conversation.js` — Chat Conversation Schema

```js
const conversationSchema = new mongoose.Schema({
    participants: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
    lastMessage: { type: String, default: '' },
    lastMessageAt: { type: Date, default: Date.now }
}, { timestamps: true });

conversationSchema.index({ participants: 1 });
```

**Key Logic:** A conversation is defined by its two `participants` (user + pharmacist). The `lastMessage` and `lastMessageAt` fields are updated on every new message — this powers the "conversation list" view showing preview text without loading all messages.

---

### 3. `backend/models/Message.js` — Individual Message Schema

```js
const messageSchema = new mongoose.Schema({
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    content: { type: String, default: '', trim: true },
    messageType: { type: String, enum: ['text', 'image'], default: 'text' },
    imageUrl: { type: String, default: '' },
    read: { type: Boolean, default: false }
}, { timestamps: true });

messageSchema.index({ conversationId: 1, createdAt: 1 });
```

**Key Logic:** Compound index on `{conversationId, createdAt}` — fetching a conversation's messages in chronological order uses a single efficient index scan. The `read` boolean powers the unread message badge.

---

### 4. `backend/models/Notification.js` — Notification Schema

```js
const notificationSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
        type: String,
        enum: ['message','order_confirmed','order_dispatched','order_delivered','order_rejected','order_placed'],
        required: true
    },
    title: { type: String, required: true },
    body: { type: String, required: true },
    relatedId: { type: String, default: '' },
    read: { type: Boolean, default: false }
}, { timestamps: true });

notificationSchema.index({ userId: 1, read: 1, createdAt: -1 });
```

**Key Logic:** The `type` enum maps to 6 notification events. The compound index `{userId, read, createdAt}` makes the "fetch unread notifications for this user" query instant. `relatedId` stores the order ID or conversation ID so the frontend can deep-link to the relevant item.

---

## 🔧 BACKEND LAYER — API Routes I Built

### 5. `backend/routes/medicine.js` — Complete Medicine CRUD

**`GET /api/medicines/search` — Public search (no auth required)**
```js
router.get('/search', async (req, res) => {
    const { q } = req.query;
    let query = { isEmergency: { $ne: true } }; // never return emergency meds here
    if (q) {
        query.$or = [
            { name: { $regex: q, $options: 'i' } },
            { category: { $regex: q, $options: 'i' } },
            { description: { $regex: q, $options: 'i' } }
        ];
    }
    const medicines = await Medicine.find(query).populate('pharmacistId', 'pharmacyName').sort({ createdAt: -1 });
    res.json({ success: true, count: medicines.length, data: medicines });
});
```
- `$regex` with `$options: 'i'` = case-insensitive search across name, category, and description simultaneously.
- `.populate('pharmacistId', 'pharmacyName')` — replaces the pharmacist ObjectId with just the pharmacy name field.

**`GET /api/medicines/emergency` — Public emergency listing**
```js
router.get('/emergency', async (req, res) => {
    const medicines = await Medicine.find({ isEmergency: true, stockQuantity: { $gt: 0 } })
        .populate('pharmacistId', 'pharmacyName name');
});
```
Only returns medicines where `isEmergency: true` AND stock is greater than 0 — out-of-stock emergency meds are hidden.

**`POST /api/medicines` — Add medicine with image upload**
```js
router.post('/', uploadMedicineImage.single('image'), async (req, res) => {
    const medicineData = {
        name: req.body.name,
        price: Number(req.body.price),
        stockQuantity: Number(req.body.stockQuantity),
        prescriptionRequired: parseBoolean(req.body.prescriptionRequired),
        isEmergency: parseBoolean(req.body.isEmergency),
        category: req.body.category,
        expiryDate: req.body.expiryDate,
        description: req.body.description || '',
        image: req.file ? `/uploads/medicines/${req.file.filename}` : '',
        pharmacistId: req.user.id
    };
    const medicine = await Medicine.create(medicineData);
    res.status(201).json({ success: true, data: medicine });
});
```
The `parseBoolean` helper handles the fact that multipart form data sends booleans as strings (`"true"`/`"false"`), converting them to actual JS booleans before saving to the database.

**`PUT /api/medicines/:id` — Update medicine (preserves image if none uploaded)**
```js
image: req.file ? `/uploads/medicines/${req.file.filename}` : medicine.image
```
If no new image is uploaded, the existing image path is kept. Only updates fields that are actually sent.

**`DELETE /api/medicines/:id`** — Verifies ownership before deleting: `medicine.pharmacistId.toString() !== req.user.id` → 403.

---

### 6. `backend/routes/order.js` — Order Management System

**`POST /api/orders/user` — Place an Order (most complex route)**
```js
router.post('/user', protect, authorize('user'), async (req, res) => {
    const { medicines, deliveryAddress, contactNumber, paymentMethod } = req.body;

    // 1. Validate each medicine and check stock
    for (const item of medicines) {
        const med = await Medicine.findById(item.medicineId);
        if (!med) return res.status(404).json({ message: `Medicine not found` });
        if (med.stockQuantity < item.quantity)
            return res.status(400).json({ message: `Insufficient stock for ${med.name}` });
        medicineItems.push({ ...med, quantity: item.quantity, pharmacistId: med.pharmacistId });
    }

    // 2. Group items by pharmacist — one order per pharmacy
    const byPharmacist = {};
    for (const item of medicineItems) {
        const pid = item.pharmacistId.toString();
        if (!byPharmacist[pid]) byPharmacist[pid] = [];
        byPharmacist[pid].push(item);
    }

    // 3. Create one Order document per pharmacist group
    for (const [pharmacistId, items] of Object.entries(byPharmacist)) {
        const order = await Order.create({ customerId, pharmacistId, medicines: items, totalAmount, ... });

        // 4. Decrement stock for each medicine
        for (const item of items) {
            await Medicine.findByIdAndUpdate(item.medicineId, { $inc: { stockQuantity: -item.quantity } });
        }

        // 5. Send real-time notification to pharmacist
        const notification = await Notification.create({ userId: pharmacistId, type: 'order_placed', ... });
        const pharmacistSocket = onlineUsers.get(pharmacistId);
        if (pharmacistSocket) io.to(pharmacistSocket).emit('newNotification', notification);
    }
});
```

**The key logic here is order splitting:** If a user orders medicines from two different pharmacies in one cart, the system automatically creates two separate orders — one per pharmacist. Stock is decremented atomically using `$inc: { stockQuantity: -quantity }`.

**`PUT /api/orders/:id/accept` — Pharmacist accepts order**
```js
order.orderStatus = 'Confirmed';
await order.save();
// Notify customer in real-time
const notification = await Notification.create({ userId: order.customerId, type: 'order_confirmed', ... });
const customerSocket = onlineUsers.get(order.customerId.toString());
if (customerSocket) io.to(customerSocket).emit('newNotification', notification);
```

**`PUT /api/orders/:id/status` — General status update with notification mapping**
```js
const typeMap = {
    Dispatched: 'order_dispatched',
    Delivered: 'order_delivered',
    Confirmed: 'order_confirmed',
    Rejected: 'order_rejected'
};
```
A map object that translates order status strings into notification type strings — clean and easily extensible.

---

### 7. `backend/socket.js` — Real-Time Communication Engine

This is the most technically advanced file in the project — the entire real-time layer.

**Setup & Authentication:**
```js
export const initSocket = (server) => {
    io = new Server(server, { cors: { origin: [...], credentials: true } });

    // Authenticate every socket connection using the JWT cookie
    io.use(async (socket, next) => {
        const cookieHeader = socket.handshake.headers.cookie;
        const cookies = {}; // manually parse cookie string
        cookieHeader.split(';').forEach(c => {
            const [key, val] = c.trim().split('=');
            cookies[key] = val;
        });
        const decoded = verifyToken(cookies.token);
        const user = await User.findById(decoded.id).select('-password');
        socket.user = user; // attach user to socket instance
        next();
    });
```
Every socket connection goes through JWT verification. Unauthenticated connections are rejected. The user object is stored on the socket instance and available in all event handlers.

**Online Users Map:**
```js
const onlineUsers = new Map(); // userId → socketId
```
An in-memory Map tracking who is currently connected. When a user connects, their `userId → socketId` mapping is stored. When they disconnect, it's removed. This enables direct message delivery.

**`sendMessage` event handler:**
```js
socket.on('sendMessage', async (data) => {
    const { conversationId, receiverId, content } = data;

    // 1. Persist to database
    const message = await Message.create({ conversationId, sender: userId, receiver: receiverId, content });

    // 2. Update conversation preview
    await Conversation.findByIdAndUpdate(conversationId, { lastMessage: content, lastMessageAt: new Date() });

    // 3. Deliver to receiver if online
    const receiverSocketId = onlineUsers.get(receiverId);
    if (receiverSocketId) io.to(receiverSocketId).emit('newMessage', populatedMsg);

    // 4. Confirm to sender
    socket.emit('messageSent', populatedMsg);

    // 5. Create persistent notification
    await Notification.create({ userId: receiverId, type: 'message', title: `New message from ${senderName}`, body: content });
});
```

**Typing Indicators:**
```js
socket.on('typing', ({ conversationId, receiverId }) => {
    const receiverSocketId = onlineUsers.get(receiverId);
    if (receiverSocketId) io.to(receiverSocketId).emit('userTyping', { conversationId, userId });
});
socket.on('stopTyping', ({ conversationId, receiverId }) => { ... });
```
Real-time typing indicators — emitted to the receiver only while the sender is actively typing.

**`markRead` event:**
```js
socket.on('markRead', async ({ conversationId }) => {
    await Message.updateMany(
        { conversationId, receiver: userId, read: false },
        { $set: { read: true } }
    );
});
```
Bulk-marks all unread messages in a conversation as read when the user opens the chat.

---

### 8. `backend/routes/chat.js` — Chat REST API

Handles HTTP requests for chat (before real-time kicks in):
- `POST /api/chat/conversations` — Creates or finds an existing conversation between two users
- `GET /api/chat/conversations` — Lists all conversations for the logged-in user
- `GET /api/chat/conversations/:id/messages` — Fetches all messages in a conversation (paginated)

---

### 9. `backend/routes/notification.js` — Notification API

- `GET /api/notifications` — Fetch all notifications for the logged-in user (newest first)
- `GET /api/notifications/unread-count` — Returns `{ count: N }` — used by the navbar badge
- `PUT /api/notifications/:id/read` — Mark a single notification as read
- `PUT /api/notifications/read-all` — Mark all notifications as read

---

### 10. `backend/middleware/upload.js` — File Upload Middleware

```js
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'uploads/medicines/'),
    filename: (req, file, cb) => {
        const uniqueName = `${Date.now()}-${Math.round(Math.random() * 1E9)}${path.extname(file.originalname)}`;
        cb(null, uniqueName);
    }
});

const fileFilter = (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(null, allowed.includes(file.mimetype)); // reject non-images
};

export const uploadMedicineImage = multer({ storage, fileFilter, limits: { fileSize: 5 * 1024 * 1024 } });
```
- Saves files to `uploads/medicines/` with a unique timestamp-based filename to prevent collisions.
- Only allows JPEG, PNG, WebP — rejects other file types.
- 5MB file size limit.

---

## 🖥️ FRONTEND LAYER — Pharmacist Module & Advanced User Pages

### 11. `medzone-fyp/src/context/SocketContext.jsx` — Global Real-Time State

```jsx
export const SocketProvider = ({ children }) => {
    const { user, isAuthenticated } = useAuth();
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [unreadNotifCount, setUnreadNotifCount] = useState(0);
    const [newMessageFlag, setNewMessageFlag] = useState(null);

    useEffect(() => {
        if (isAuthenticated && user) {
            const socket = connectSocket();

            socket.on('onlineUsers', (users) => setOnlineUsers(users));
            socket.on('newNotification', () => setUnreadNotifCount(prev => prev + 1));
            socket.on('newMessage', (message) => setNewMessageFlag(message));

            // Load initial unread count from DB
            notificationService.getUnreadCount().then(res => setUnreadNotifCount(res.count || 0));

            return () => { socket.off(...); disconnectSocket(); };
        }
    }, [isAuthenticated, user]);
};
```
Socket connects only when authenticated. The `newMessageFlag` state is used to trigger chat UI updates across components. `unreadNotifCount` powers the notification badge in both navbars.

---

### 12. Pharmacist Module — `medzone-fyp/src/PharmacistUI/`

I built the complete pharmacist dashboard — 11 files.

**`PharmacistLayout.jsx`** — Layout wrapper with `<Outlet />` for all pharmacist pages.

**`Dashboard.jsx`** — Pharmacist home with summary stats (total medicines, pending orders).

**`Medicines.jsx`** (13.9KB — largest pharmacist file)
- Full CRUD interface for medicines
- Add medicine form with image upload using `multipart/form-data`
- Edit and delete buttons per medicine
- Toggle `isEmergency` checkbox
- Displays medicine cards with image, price, stock, expiry, category badge

```jsx
const handleAddMedicine = async (formData) => {
    const data = new FormData(); // multipart for image
    data.append('name', formData.name);
    data.append('image', formData.imageFile); // binary file
    ...
    await medicineService.addMedicine(data);
};
```

**`Orders.jsx`** (10.1KB)
- Fetches pharmacist's orders from `GET /api/orders`
- Displays order cards with customer info, medicines list, total, status badge
- Accept/Reject buttons that call the respective API endpoints
- Status dropdown to update order through: Confirmed → Dispatched → Delivered

**`Billing.jsx`** — Subscription plan display showing current plan, status, start/end dates, payment history table.

**`Profile.jsx`** — Pharmacist profile view/edit: pharmacy name, license number, address, CNIC.

**`chat.jsx`** (18.1KB — most complex frontend file)
- Full real-time chat interface
- Conversation list sidebar (left panel)
- Message thread view (right panel)
- Uses Socket.io events: `sendMessage`, `markRead`, `typing`, `stopTyping`
- Typing indicator display: `"User is typing..."` animation
- Auto-scroll to latest message using `useRef`

```jsx
const sendMessage = () => {
    socket.emit('sendMessage', { conversationId, receiverId, content: input });
    setInput('');
};

socket.on('newMessage', (msg) => {
    setMessages(prev => [...prev, msg]);
    scrollToBottom();
});

socket.on('userTyping', ({ conversationId: cid }) => {
    if (cid === activeConversation._id) setIsTyping(true);
});
```

**`Notifications.jsx`** — Lists pharmacist notifications (new orders, messages) with read/unread status and mark-all-read button.

**`pharmacist.css`** (15.3KB) — Complete pharmacist dashboard styling: sidebar nav, data tables, form layouts, responsive breakpoints, card hover effects.

**`components/PharmacistNav.jsx` + `PharmacistNav.css`** — The pharmacist top navigation bar with notification badge showing unread count pulled from `SocketContext`.

---

### 13. Advanced User Pages I Built

**`PharmacyDetail.jsx`** (17.1KB — largest user page)
- Displays full pharmacy info on click
- Tabbed interface: All Medicines / Emergency / About
- Add to cart functionality
- Order placement form (delivery address, contact, payment method)
- Chat initiation button (creates conversation then navigates to chat)

**`medicines.jsx`** (17.9KB)
- Browse all medicines across all pharmacies
- Search bar with live filtering using `GET /api/medicines/search?q=...`
- Category filter chips (Pain Relief, Antibiotics, etc.)
- Medicine cards with pharmacy name, price, stock status

**`UserChats.jsx`** (19.8KB — largest file in the project)
- Full chat UI for users (mirror of pharmacist chat)
- Conversation list + message thread layout
- All Socket.io events: send, receive, typing, markRead
- Real-time delivery with online status indicator

**`UserNotifications.jsx`** — User's notification page (order confirmations, dispatched, delivered alerts).

**`trackorder.jsx`** + `user-trackorder.css` — Order tracking page showing order history with status timeline (Pending → Confirmed → Dispatched → Delivered).

**`recommendations.jsx`** + `recommendations.css` — AI-powered symptom checker / medicine recommendation page.

---

### 14. Services Layer — `medzone-fyp/src/services/`

I built the entire frontend services abstraction layer — all HTTP calls go through these modules.

**`api.js`** — Base Axios instance with interceptors
```js
const api = axios.create({ baseURL: 'http://localhost:5000/api', withCredentials: true });

// Response interceptor — auto-redirect to login on 401
api.interceptors.response.use(response => response, error => {
    if (error.response?.status === 401) {
        const isAuthPage = ['/login', '/signup', '/login-admin', '/'].includes(window.location.pathname);
        const isAuthCheck = error.config?.url?.includes('/auth/me');
        if (!isAuthPage && !isAuthCheck) window.location.href = '/login';
    }
    return Promise.reject(error);
});
```
The interceptor is smart: it only redirects on 401 if the user is NOT already on an auth page and NOT just checking session status — preventing infinite redirect loops.

**`medicine.service.js`** — `getMedicines()`, `addMedicine(formData)`, `updateMedicine(id, data)`, `deleteMedicine(id)`, `searchMedicines(query)`, `getEmergencyMedicines()`

**`order.service.js`** — `placeOrder(orderData)`, `getUserOrders()`, `getPharmacistOrders()`, `acceptOrder(id)`, `rejectOrder(id)`, `updateOrderStatus(id, status)`

**`chat.service.js`** — `getConversations()`, `getMessages(conversationId)`, `createConversation(userId, pharmacistId)`

**`notification.service.js`** — `getNotifications()`, `getUnreadCount()`, `markRead(id)`, `markAllRead()`

**`profile.service.js`** — `getProfile()`, `updateProfile(data)`

**`billing.service.js`** — `getBillingInfo()`, `upgradePlan(planData)`, `getPaymentHistory()`

**`admin.service.js`** — `getStats()`, `getPharmacists()`, `getPendingPharmacists()`, `approvePharmacist(id)`, `rejectPharmacist(id)`, `getUsers()`, `getPayments()`, `updateSubscription(id, data)`

**`socket.js`** — Socket.io client connection manager
```js
let socket;
export const connectSocket = () => {
    socket = io('http://localhost:5000', { withCredentials: true });
    return socket;
};
export const disconnectSocket = () => { if (socket) socket.disconnect(); };
export const getSocket = () => socket;
```

---

### 15. `backend/server.js` — Application Entry Point & Server Bootstrap

I built the main `server.js` that ties the entire backend together:

```js
// 1. Load environment variables
dotenv.config();

// 2. Connect to MongoDB
connectDB();

const app = express();

// 3. Register middleware
app.use(express.json());
app.use(cookieParser());
app.use('/uploads', express.static(path.resolve('uploads'))); // serve medicine images

// 4. CORS configuration — allows React dev server
app.use(cors({ origin: [...allowedOrigins], credentials: true }));

// 5. Swagger API docs at /api-docs
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, { customCss: '...' }));

// 6. Mount all route modules
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/medicines', medicineRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/pharmacies', pharmaciesRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/notifications', notificationRoutes);

// 7. Create HTTP server and attach Socket.io
const server = createServer(app); // must use HTTP server, not app directly
initSocket(server);               // Socket.io attaches to the HTTP server

server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
```
Key insight: Express `app` alone cannot handle WebSocket connections. The `http.createServer(app)` creates a raw HTTP server that both Express and Socket.io share on the same port.

Also integrated **Swagger UI** at `/api-docs` with custom green branding matching the MeDZone theme.

---

## 📦 BACKEND DEPENDENCIES I Used

| Package | Purpose |
|---|---|
| `socket.io` | Real-time bidirectional event communication engine |
| `multer` | Multipart form handling for medicine image file uploads |
| `swagger-jsdoc` | Generates OpenAPI 3.0 spec from JSDoc comments in route files |
| `swagger-ui-express` | Serves interactive Swagger documentation at `/api-docs` |
| `express` | HTTP routing and middleware framework |
| `mongoose` | MongoDB ODM — schema, validation, querying |
| `nodemon` (dev) | Auto-restarts server during development |

## 📦 FRONTEND DEPENDENCIES I Used

| Package | Purpose |
|---|---|
| `socket.io-client` | Connects browser to the Socket.io server for real-time events |
| `axios` | HTTP client — all API calls go through the base `api.js` instance |
| `react-router-dom` | Client-side navigation and nested route layouts |
| `bootstrap` | Grid system, modals, dropdowns, badges used throughout the UI |
| `bootstrap-icons` | Icons for navigation, buttons, and status indicators |
| `vite` (dev) | Fast build tool with HMR (Hot Module Replacement) for development |

---

## 📁 Summary of Files I Owned

### Backend
- `backend/server.js` — App bootstrap, middleware registration, route mounting, Socket.io init
- `backend/socket.js` — Complete Socket.io real-time engine (auth, messaging, typing, notifications)
- `backend/routes/medicine.js` — Medicine CRUD API (search, emergency, add with image, update, delete)
- `backend/routes/order.js` — Order management (place, list, accept, reject, status update + notifications)
- `backend/routes/chat.js` — Chat REST API (conversations, messages)
- `backend/routes/notification.js` — Notification API (fetch, unread count, mark read)
- `backend/routes/pharmacies.js` — Public pharmacies listing
- `backend/models/Medicine.js` — Medicine schema with category enum and indexes
- `backend/models/Conversation.js` — Chat conversation schema
- `backend/models/Message.js` — Individual message schema with read status
- `backend/models/Notification.js` — Notification schema with type enum
- `backend/middleware/upload.js` — Multer image upload middleware
- `backend/swagger.js` — Full Swagger/OpenAPI 3.0 specification
- `backend/config/db.js` — MongoDB connection with Mongoose

### Frontend
- `src/context/SocketContext.jsx` — Global Socket.io state provider
- `src/services/api.js` — Axios base instance with auth interceptor
- `src/services/medicine.service.js` — All medicine API calls
- `src/services/order.service.js` — All order API calls
- `src/services/chat.service.js` — Chat API calls
- `src/services/notification.service.js` — Notification API calls
- `src/services/profile.service.js` — Profile API calls
- `src/services/billing.service.js` — Billing/subscription API calls
- `src/services/admin.service.js` — Admin API calls
- `src/services/socket.js` — Socket.io client connect/disconnect utility
- `src/PharmacistUI/Medicines.jsx` — Pharmacist medicine management CRUD UI
- `src/PharmacistUI/Orders.jsx` — Pharmacist order management UI
- `src/PharmacistUI/chat.jsx` — Pharmacist real-time chat UI
- `src/PharmacistUI/Notifications.jsx` — Pharmacist notification page
- `src/PharmacistUI/Dashboard.jsx` — Pharmacist dashboard home
- `src/PharmacistUI/Billing.jsx` — Billing & subscription info
- `src/PharmacistUI/Profile.jsx` — Pharmacist profile editor
- `src/PharmacistUI/PharmacistLayout.jsx` — Pharmacist layout wrapper
- `src/PharmacistUI/pharmacist.css` — Complete pharmacist dashboard styles
- `src/components/PharmacistNav.jsx` + `PharmacistNav.css` — Top navigation with badge
- `src/pages/medzone/PharmacyDetail.jsx` — Pharmacy detail with tabs and ordering
- `src/pages/medzone/medicines.jsx` + `user-medicines.css` — Medicine browse page
- `src/pages/medzone/UserChats.jsx` — User real-time chat UI
- `src/pages/medzone/UserNotifications.jsx` — User notifications page
- `src/pages/medzone/trackorder.jsx` + `user-trackorder.css` — Order tracking
- `src/pages/medzone/recommendations.jsx` + `recommendations.css` — AI recommendations

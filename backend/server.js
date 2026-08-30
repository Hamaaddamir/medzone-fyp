import express from 'express';
import { createServer } from 'http';
import dotenv from 'dotenv';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import swaggerUi from 'swagger-ui-express';
import connectDB from './config/db.js';
import Order from './models/Order.js';
import { protect } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import medicineRoutes from './routes/medicine.js';
import orderRoutes from './routes/order.js';
import pharmaciesRoutes from './routes/pharmacies.js';
import chatRoutes from './routes/chat.js';
import notificationRoutes from './routes/notification.js';
import deliveryRoutes from './routes/delivery.js'; // 👈 ADDED THIS LINE
import reviewsRoutes from './routes/reviews.js';
import paymentsRouter, { webhookHandler } from './routes/payments.js';
import cashierRoutes from './routes/cashier.js';
import employeesRoutes from './routes/employees.js';
import ceoRoutes from './routes/ceo.js';
import branchRequestsRoutes from './routes/branchRequests.js';
import { initSocket } from './socket.js';
import { startExpiryChecker } from './utils/expiryChecker.js';
import swaggerSpec from './swagger.js';

// Load env vars
dotenv.config();

// Connect to database, then schedule the nightly expiry sweep. connectDB()
// exits the process on failure, so the cron only ever starts against a live
// connection — and only once, since this module is evaluated a single time.
connectDB().then(() => startExpiryChecker());

const app = express();

// ✅ CORS Configuration (MUST be before routes)
const corsOptions = {
    origin: [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:3000',
        process.env.FRONTEND_URL
    ].filter(Boolean),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
};

// Security headers. CSP is disabled because it would need a bespoke policy to
// avoid breaking the Swagger UI page (served by this same app) — the other
// protections (X-Content-Type-Options, X-Frame-Options, HSTS, Referrer-Policy,
// etc.) apply as-is.
//
// crossOriginResourcePolicy is relaxed to 'cross-origin' because the API and the
// React app are served from different origins (:5000 and :5173 in development,
// and separate hosts in deployment). Helmet's default of 'same-origin' makes the
// browser refuse to render every <img> pointing at this server — medicine
// photos, chat images and verification documents all came back 200 with correct
// bytes and were then dropped at the rendering step. This only governs whether
// another origin may EMBED a response; it is not an access-control mechanism,
// so the guarded routes (e.g. /uploads/prescriptions/:filename) still enforce
// their own authentication.
app.use(
    helmet({
        contentSecurityPolicy: false,
        crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
);

app.use(cors(corsOptions));

// Stripe webhook — MUST be raw body, BEFORE express.json()
app.use('/api/webhooks/stripe', express.raw({ type: 'application/json' }), webhookHandler);

// Body parser middleware (registered AFTER webhook route)
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Cookie parser middleware — must come before any route that uses `protect`
// (protect reads req.cookies.token).
app.use(cookieParser());

// Prescription files are private: only the customer who uploaded one, the
// pharmacist who received the order, or an admin may view it. This route is
// registered BEFORE the generic /uploads static mount below so it intercepts
// /uploads/prescriptions/* requests first; everything else under /uploads
// (medicine images, chat images, verification documents) stays publicly
// static, unchanged.
const PRESCRIPTIONS_DIR = path.resolve('uploads', 'prescriptions');
const PRESCRIPTION_CONTENT_TYPES = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.pdf': 'application/pdf',
};
app.get('/uploads/prescriptions/:filename', protect, async (req, res) => {
    try {
        const { filename } = req.params;
        // Filenames come from multer (see middleware/upload.js) and never
        // contain path separators, but reject anything unexpected outright.
        if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|pdf)$/i.test(filename)) {
            return res.status(400).json({ success: false, message: 'Invalid filename' });
        }

        const order = await Order.findOne({ prescriptionUrl: { $regex: `${filename}$` } });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Prescription not found' });
        }

        const userId = req.user.id;
        const isOwner = order.customerId?.toString() === userId;
        const isReceivingPharmacist = req.user.role === 'pharmacist' && order.pharmacistId?.toString() === userId;
        const isAdmin = req.user.role === 'admin';
        if (!isOwner && !isReceivingPharmacist && !isAdmin) {
            return res.status(403).json({ success: false, message: 'Not authorized to view this prescription' });
        }

        const filePath = path.join(PRESCRIPTIONS_DIR, filename);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ success: false, message: 'Prescription file not found' });
        }

        const ext = path.extname(filename).toLowerCase();
        const contentType = PRESCRIPTION_CONTENT_TYPES[ext] || 'application/octet-stream';
        const disposition = ext === '.pdf' ? 'attachment' : 'inline';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
        fs.createReadStream(filePath).pipe(res);
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load prescription', error: error.message });
    }
});

app.use('/uploads', express.static(path.resolve('uploads')));

// ─── Swagger UI ────────────────────────────────────────────────────────────
/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Server health check
 *     tags: [Health]
 *     security: []
 *     responses:
 *       200:
 *         description: API is running
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: MeDZone API is running }
 */
app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec, {
        customSiteTitle: 'MeDZone API Docs',
        customCss: `
            .topbar { background: linear-gradient(135deg, #059669, #10b981) !important; }
            .topbar-wrapper img { content: url(''); }
            .topbar-wrapper::before {
                content: '💊 MeDZone API';
                color: white;
                font-size: 1.4rem;
                font-weight: 800;
                letter-spacing: 0.5px;
            }
            .swagger-ui .info .title { color: #059669; }
            .swagger-ui .btn.execute { background: #059669; border-color: #059669; }
            .swagger-ui .btn.authorize { border-color: #059669; color: #059669; }
            .swagger-ui .btn.authorize svg { fill: #059669; }
        `,
        swaggerOptions: {
            persistAuthorization: true,
            displayRequestDuration: true,
            filter: true,
            tryItOutEnabled: true,
        },
    })
);

// Serve raw JSON spec (useful for Postman import)
app.get('/api-docs.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
});

// ─── Routes ────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/medicines', medicineRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/pharmacies', pharmaciesRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/delivery', deliveryRoutes); // 👈 ADDED THIS LINE
app.use('/api/reviews', reviewsRoutes);
app.use('/api/payments', paymentsRouter);
app.use('/api/cashier', cashierRoutes);
app.use('/api/employees', employeesRoutes);
app.use('/api/ceo', ceoRoutes);
app.use('/api/branch-requests', branchRequestsRoutes);

// ✅ Health check endpoint
app.get('/', (req, res) => {
    res.json({ status: 'Backend running on port 5000', timestamp: new Date() });
});

// Error handler
app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(err.status || 500).json({
        success: false,
        message: err.message || 'Server error',
    });
});

const PORT = process.env.PORT || 5000;

// Create HTTP server and attach Socket.io
const server = createServer(app);
initSocket(server);

server.listen(PORT, () => {
    console.log(`✅ Server running on port ${PORT}`);
    console.log(`✅ CORS enabled for http://localhost:5173`);
});

export default app;
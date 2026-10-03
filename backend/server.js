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
import BranchRequest from './models/BranchRequest.js';
import Conversation from './models/Conversation.js';
import Message from './models/Message.js';
import Order from './models/Order.js';
import User from './models/User.js';
import SettlementRecord from './models/SettlementRecord.js';
import { protect } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import medicineRoutes from './routes/medicine.js';
import masterMedicineRoutes from './routes/masterMedicine.js';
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
import riderRoutes from './routes/rider.js';
import purchasesRoutes from './routes/purchases.js';
import analyticsRoutes from './routes/analytics.js';
import stockAdjustmentRoutes from './routes/stockAdjustments.js';
import missedSaleRoutes from './routes/missedSales.js';
import controlledDrugRoutes from './routes/controlledDrugs.js';
import customerRoutes from './routes/customers.js';
import saltInfoRoutes from './routes/saltInfo.js';
import { creditPaymentsRouter, creditOverrideRouter } from './routes/credit.js';
import bulkImportRoutes from './routes/bulkImport.js';
import { initSocket } from './socket.js';
import { startExpiryChecker } from './utils/expiryChecker.js';
import { startDepositChecker } from './utils/depositChecker.js';
import { startCostSnapshotRetry } from './utils/costSnapshotRetry.js';
import { startCreditOverrideExpiry } from './utils/creditOverrideExpiry.js';
import { startImportSessionCleanup } from './utils/importSessionCleanup.js';
import swaggerSpec from './swagger.js';

// Load env vars
dotenv.config();

// Connect to database, then schedule the nightly expiry sweep. connectDB()
// exits the process on failure, so the cron only ever starts against a live
// connection — and only once, since this module is evaluated a single time.
connectDB().then(() => {
    startExpiryChecker();
    // Reclaims expired rider offers and escalates overdue COD deposits. Both are
    // reconciliations driven by stored timestamps, so starting late or restarting
    // mid-cycle loses nothing.
    startDepositChecker();
    // Repairs cost snapshots the POS could not write at the moment of sale.
    // Runs immediately, then every five minutes. The till never blocks on cost
    // bookkeeping, so this is what keeps the profit report complete anyway.
    startCostSnapshotRetry();
    // Closes out credit override requests nobody answered — a 60-second window
    // that the server may not have been running to see the end of. Runs once
    // now to clear anything the last shutdown stranded, then every 5 minutes.
    startCreditOverrideExpiry();
    // Batch G1 — removes a bulk-import session nobody ever finished
    // reviewing. Runs once now, then every hour.
    startImportSessionCleanup();
});

const app = express();

// Behind a reverse proxy or load balancer every request arrives with the proxy's
// address, so req.ip is the same value for the entire user base — and the auth
// rate limiter keys on it, meaning one attacker's failed logins would lock out
// everybody. 1 = trust exactly one hop, so X-Forwarded-For is read from our own
// proxy rather than from whatever a client chooses to send.
// Render always sits behind a proxy, so this is always on in production.
if (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY_HOPS) {
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 1);
}

// ✅ CORS Configuration (MUST be before routes)
//
// The localhost origins are development conveniences and are dropped in
// production: shipping them means anything able to bind localhost:3000 on a
// user's machine is a permanently trusted credentialed origin.
const devOrigins = process.env.NODE_ENV === 'production'
    ? []
    : ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000'];

const isAllowedOrigin = (origin) => {
    if (!origin) return true; // Non-browser / server-to-server requests
    const cleanOrigin = origin.replace(/\/$/, '');
    const cleanFrontendUrl = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    if (devOrigins.includes(cleanOrigin)) return true;
    if (cleanFrontendUrl && cleanOrigin === cleanFrontendUrl) return true;
    if (cleanOrigin.endsWith('.vercel.app')) return true;
    return false;
};

const corsOptions = {
    origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) {
            callback(null, true);
        } else {
            callback(new Error(`Not allowed by CORS: ${origin}`));
        }
    },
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

// ─── Private uploads ───────────────────────────────────────────────────────
// Three of the four upload folders hold material that is nobody else's business:
// prescriptions, chat images, and pharmacist verification documents (CNIC scans,
// licenses, degrees). All three are guarded below and registered BEFORE the
// generic /uploads static mount, so those requests are intercepted first.
// Only /uploads/medicines stays public — those are catalogue photos.
//
// Filenames are predictable (`<original-name>-<timestamp>.jpg`), so "nobody will
// guess the URL" was never protection.

const UPLOAD_CONTENT_TYPES = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.pdf': 'application/pdf',
};

// Filenames come from multer (see middleware/upload.js) and never contain path
// separators, but reject anything unexpected outright.
const SAFE_UPLOAD_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|pdf)$/i;

/**
 * Stream a file out of one upload folder after an authorisation check has passed.
 * Resolves the path and refuses anything that escapes the intended directory.
 */
const streamUpload = (res, dir, filename) => {
    const filePath = path.resolve(dir, filename);
    if (path.dirname(filePath) !== dir || !fs.existsSync(filePath)) {
        return res.status(404).json({ success: false, message: 'File not found' });
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = UPLOAD_CONTENT_TYPES[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `${ext === '.pdf' ? 'attachment' : 'inline'}; filename="${filename}"`);
    return fs.createReadStream(filePath).pipe(res);
};

/** Shared entry point: validate the filename, then hand off to a checker. */
const guardedUpload = (dir, authorize) => async (req, res) => {
    try {
        const { filename } = req.params;
        if (!SAFE_UPLOAD_FILENAME.test(filename)) {
            return res.status(400).json({ success: false, message: 'Invalid filename' });
        }

        const verdict = await authorize(req, filename);
        if (!verdict.ok) {
            return res.status(verdict.status).json({ success: false, message: verdict.message });
        }

        return streamUpload(res, dir, filename);
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to load file' });
    }
};

const PRESCRIPTIONS_DIR = path.resolve('uploads', 'prescriptions');
const CHAT_DIR = path.resolve('uploads', 'chat');
const DOCUMENTS_DIR = path.resolve('uploads', 'documents');
const SETTLEMENTS_DIR = path.resolve('uploads', 'settlements');

// Prescriptions: the customer who uploaded it, the pharmacist who received the
// order, or an admin.
app.get(
    '/uploads/prescriptions/:filename',
    protect,
    guardedUpload(PRESCRIPTIONS_DIR, async (req, filename) => {
        const order = await Order.findOne({ prescriptionUrl: `/uploads/prescriptions/${filename}` });
        if (!order) return { ok: false, status: 404, message: 'Prescription not found' };

        const userId = req.user.id;
        const isOwner = order.customerId?.toString() === userId;
        const isReceivingPharmacist = req.user.role === 'pharmacist' && order.pharmacistId?.toString() === userId;
        const isAdmin = req.user.role === 'admin';
        return isOwner || isReceivingPharmacist || isAdmin
            ? { ok: true }
            : { ok: false, status: 403, message: 'Not authorized to view this prescription' };
    })
);

// Chat images: only the two participants of the conversation the image was sent
// in. A message retracted with "delete for everyone" has its file removed from
// disk already, so it 404s here naturally.
app.get(
    '/uploads/chat/:filename',
    protect,
    guardedUpload(CHAT_DIR, async (req, filename) => {
        const message = await Message.findOne({ imageUrl: `/uploads/chat/${filename}` }).select('conversationId');
        if (!message) return { ok: false, status: 404, message: 'Image not found' };

        const conversation = await Conversation.findById(message.conversationId).select('participants');
        const isParticipant = conversation?.participants.some((p) => p.toString() === req.user.id);
        return isParticipant
            ? { ok: true }
            : { ok: false, status: 403, message: 'Not authorized to view this image' };
    })
);

// Verification documents: the account they belong to, or an admin. These are
// CNIC scans, pharmacy licenses, degree certificates and rider/guarantor CNICs —
// the most sensitive files the platform stores, and until now the most openly
// served. Rider documents share this folder precisely so they inherit this guard.
app.get(
    '/uploads/documents/:filename',
    protect,
    guardedUpload(DOCUMENTS_DIR, async (req, filename) => {
        if (req.user.role === 'admin') return { ok: true };

        const url = `/uploads/documents/${filename}`;
        const ownsIt = await User.exists({
            _id: req.user.id,
            $or: [
                { 'documents.license': url },
                { 'documents.cnicFront': url },
                { 'documents.cnicBack': url },
                { 'documents.pharmacyPhoto': url },
                { 'documents.degree': url },
                // Rider-only slots. Without these a rider gets a 403 on their own
                // uploads (admins pass via the role check above).
                { 'documents.bikeRegistration': url },
                { 'documents.guarantorCnic': url },
                { 'documents.riderPhoto': url },
            ],
        });
        // A CEO's branch request holds its manager's documents in an array rather
        // than on a User, so that ownership has to be checked separately.
        const inOwnBranchRequest =
            !ownsIt && req.user.role === 'ceo'
                ? await BranchRequest.exists({ ceoId: req.user.id, managerDocuments: url })
                : false;

        return ownsIt || inOwnBranchRequest
            ? { ok: true }
            : { ok: false, status: 403, message: 'Not authorized to view this document' };
    })
);

// Settlement proof screenshots: an admin always sees these; the rider or
// pharmacy the settlement was paid to may see their own.
app.get(
    '/uploads/settlements/:filename',
    protect,
    guardedUpload(SETTLEMENTS_DIR, async (req, filename) => {
        if (req.user.role === 'admin') return { ok: true };

        const url = `/uploads/settlements/${filename}`;
        const ownsIt = await SettlementRecord.exists({ entityId: req.user.id, screenshotUrl: url });
        return ownsIt
            ? { ok: true }
            : { ok: false, status: 403, message: 'Not authorized to view this settlement proof' };
    })
);

// Mounted on the catalogue folder ONLY, never on the whole tree.
//
// The guards above are Express routes, which match one literal path shape;
// express.static is a mount, and serve-static normalises paths the router does
// not. Mounting it at '/uploads' meant `/uploads//prescriptions/<file>.jpg` did
// not match `/uploads/prescriptions/:filename`, fell through, and was then
// normalised back and served with no `protect` at all — handing out
// prescriptions, CNIC scans, licences and settlement proofs. Narrowing the mount
// removes the fall-through path entirely rather than trying to out-normalise it.
app.use('/uploads/medicines', express.static(path.resolve('uploads', 'medicines')));
app.use('/uploads/pharmacy', express.static(path.resolve('uploads', 'pharmacy')));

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
// The docs publish the complete endpoint inventory, request schemas and example
// payloads, with try-it-out enabled. That is a reconnaissance aid in production,
// so it is served only in development unless explicitly switched on.
const apiDocsEnabled = process.env.NODE_ENV !== 'production' || process.env.ENABLE_API_DOCS === 'true';

const requireApiDocsEnabled = (req, res, next) => {
    if (!apiDocsEnabled) {
        return res.status(404).json({ success: false, message: 'Not found' });
    }
    next();
};

app.use(
    '/api-docs',
    requireApiDocsEnabled,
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
app.get('/api-docs.json', requireApiDocsEnabled, (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
});

// ─── Routes ────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/medicines', medicineRoutes);
app.use('/api/master-medicines', masterMedicineRoutes);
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
app.use('/api/rider', riderRoutes);
app.use('/api/purchases', purchasesRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/stock-adjustments', stockAdjustmentRoutes);
app.use('/api/missed-sales', missedSaleRoutes);
app.use('/api/controlled-drugs', controlledDrugRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/salt-info', saltInfoRoutes);
app.use('/api/credit-payments', creditPaymentsRouter);
app.use('/api/credit-override', creditOverrideRouter);
app.use('/api/import', bulkImportRoutes);

// ✅ Health check endpoint
app.get('/', (req, res) => {
    res.json({ status: 'Backend running on port 5000', timestamp: new Date() });
});

// Error handler
app.use((err, req, res, next) => {
    console.error('Error:', err);

    // multer signals a rejected upload (wrong type, over the size limit) with a
    // MulterError, which carries no `.status` — so those surfaced as 500s with
    // the raw message rather than a 400.
    if (err?.name === 'MulterError') {
        const message = err.code === 'LIMIT_FILE_SIZE'
            ? 'That file is too large. The limit is 5MB.'
            : 'That file could not be accepted.';
        return res.status(400).json({ success: false, message });
    }
    if (err?.message === 'Only image files are allowed' || err?.message === 'Only image and PDF files are allowed') {
        return res.status(400).json({ success: false, message: err.message });
    }

    // Anything without an explicit status is unexpected, and its message is a
    // Mongoose/driver internal — collection names, field paths, index names.
    // Logged above, never returned.
    const status = err?.status || 500;
    res.status(status).json({
        success: false,
        message: status === 500 ? 'Server error' : (err.message || 'Request failed'),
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
import express from 'express';
import { createServer } from 'http';
import dotenv from 'dotenv';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import swaggerUi from 'swagger-ui-express';
import connectDB from './config/db.js';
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
import { initSocket } from './socket.js';
import swaggerSpec from './swagger.js';

// Load env vars
dotenv.config();

// Connect to database
connectDB();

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

app.use(cors(corsOptions));

// Stripe webhook — MUST be raw body, BEFORE express.json()
app.use('/api/webhooks/stripe', express.raw({ type: 'application/json' }), webhookHandler);

// Body parser middleware (registered AFTER webhook route)
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.resolve('uploads')));

// Cookie parser middleware
app.use(cookieParser());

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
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
import { initSocket } from './socket.js';
import swaggerSpec from './swagger.js';

// Load env vars
dotenv.config();

// Connect to database
connectDB();

const app = express();

// Body parser middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.resolve('uploads')));

// Cookie parser middleware
app.use(cookieParser());

// CORS middleware
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    process.env.FRONTEND_URL
].filter(Boolean);

app.use(
    cors({
        origin: function (origin, callback) {
            // Allow requests with no origin (like mobile apps or curl requests)
            if (!origin) return callback(null, true);

            if (allowedOrigins.indexOf(origin) !== -1) {
                callback(null, true);
            } else {
                console.log('CORS blocked origin:', origin);
                callback(null, true); // Allow in development
            }
        },
        credentials: true, // Allow cookies to be sent
    })
);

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

// Health check route
app.get('/api/health', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'MeDZone API is running',
    });
});

// Error handler
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({
        success: false,
        message: 'Something went wrong!',
        error: err.message,
    });
});

const PORT = process.env.PORT || 5000;

// Create HTTP server and attach Socket.io
const server = createServer(app);
initSocket(server);

server.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});

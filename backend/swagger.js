import swaggerJSDoc from 'swagger-jsdoc';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const options = {
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'MeDZone API',
            version: '1.0.0',
            description: `
## Pharmacy Management System Backend

**MeDZone** is a full-featured online pharmacy platform connecting patients with verified pharmacies.

### Features
- 🔐 JWT-based authentication (cookie + Bearer token)
- 💊 Medicine catalogue management
- 🏥 Pharmacy management
- 📦 Order placement & tracking
- 💬 Real-time chat via Socket.io
- 🔔 Notification system

### Authentication
Click **Authorize** (🔒) at the top and paste your JWT token to test protected endpoints.
            `,
            contact: {
                name: 'MeDZone Support',
                email: 'support@medzone.pk',
            },
            license: {
                name: 'ISC',
            },
        },
        servers: [
            {
                url: 'http://localhost:5000',
                description: 'Development Server',
            },
        ],
        // ─── Global Security ─────────────────────────────────────────────
        security: [{ bearerAuth: [] }],

        components: {
            // ─── Security Schemes ──────────────────────────────────────
            securitySchemes: {
                bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'JWT',
                    description: 'Enter your JWT token (without "Bearer " prefix)',
                },
            },

            // ─── Reusable Schemas ──────────────────────────────────────
            schemas: {
                // ── User ──────────────────────────────────────────────
                User: {
                    type: 'object',
                    properties: {
                        _id: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d1' },
                        name: { type: 'string', example: 'John Doe' },
                        email: { type: 'string', format: 'email', example: 'john@example.com' },
                        role: { type: 'string', enum: ['user', 'pharmacist', 'admin'], example: 'user' },
                        isApproved: { type: 'boolean', example: true },
                        pharmacyName: { type: 'string', example: 'City Pharmacy', description: 'Pharmacist only' },
                        licenseNumber: { type: 'string', example: 'LIC-2024-001', description: 'Pharmacist only' },
                        createdAt: { type: 'string', format: 'date-time' },
                    },
                },

                // ── Auth Request Bodies ────────────────────────────────
                SignupRequest: {
                    type: 'object',
                    required: ['name', 'email', 'password'],
                    properties: {
                        name: { type: 'string', example: 'John Doe' },
                        email: { type: 'string', format: 'email', example: 'john@example.com' },
                        password: { type: 'string', format: 'password', minLength: 6, example: 'password123' },
                        role: { type: 'string', enum: ['user', 'pharmacist'], default: 'user', example: 'user' },
                        pharmacyName: { type: 'string', example: 'City Pharmacy', description: 'Required when role=pharmacist' },
                        licenseNumber: { type: 'string', example: 'LIC-2024-001', description: 'Required when role=pharmacist' },
                    },
                },
                LoginRequest: {
                    type: 'object',
                    required: ['email', 'password'],
                    properties: {
                        email: { type: 'string', format: 'email', example: 'john@example.com' },
                        password: { type: 'string', format: 'password', example: 'password123' },
                    },
                },

                // ── Medicine ───────────────────────────────────────────
                Medicine: {
                    type: 'object',
                    properties: {
                        _id: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d2' },
                        name: { type: 'string', example: 'Panadol Extra' },
                        price: { type: 'number', format: 'float', example: 120.5 },
                        stockQuantity: { type: 'integer', example: 50 },
                        prescriptionRequired: { type: 'boolean', example: false },
                        isEmergency: { type: 'boolean', example: false },
                        category: {
                            type: 'string',
                            enum: ['Pain Relief', 'Antibiotics', 'Vitamins', 'First Aid', 'Diabetes', 'Heart', 'Digestive', 'Respiratory', 'Other'],
                            example: 'Pain Relief',
                        },
                        expiryDate: { type: 'string', format: 'date', example: '2026-12-31' },
                        description: { type: 'string', example: 'Fast-acting pain reliever with caffeine' },
                        image: { type: 'string', example: '/uploads/medicines/panadol.jpg' },
                        pharmacistId: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d3' },
                        createdAt: { type: 'string', format: 'date-time' },
                    },
                },
                MedicineRequest: {
                    type: 'object',
                    required: ['name', 'price', 'stockQuantity', 'category', 'expiryDate'],
                    properties: {
                        name: { type: 'string', example: 'Panadol Extra' },
                        price: { type: 'number', example: 120.5 },
                        stockQuantity: { type: 'integer', example: 50 },
                        prescriptionRequired: { type: 'boolean', example: false },
                        isEmergency: { type: 'boolean', example: false },
                        category: { type: 'string', example: 'Pain Relief' },
                        expiryDate: { type: 'string', format: 'date', example: '2026-12-31' },
                        description: { type: 'string', example: 'Fast-acting pain reliever' },
                    },
                },

                // ── Order ──────────────────────────────────────────────
                Order: {
                    type: 'object',
                    properties: {
                        _id: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d4' },
                        orderId: { type: 'string', example: 'ORD-20240101-0001' },
                        customerId: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d1' },
                        customerName: { type: 'string', example: 'John Doe' },
                        pharmacistId: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d3' },
                        medicines: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    medicineId: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d2' },
                                    name: { type: 'string', example: 'Panadol Extra' },
                                    quantity: { type: 'integer', example: 2 },
                                    price: { type: 'number', example: 120.5 },
                                },
                            },
                        },
                        totalAmount: { type: 'number', example: 241.0 },
                        orderStatus: {
                            type: 'string',
                            enum: ['Pending', 'Confirmed', 'Assigned', 'Preparing', 'Ready', 'available_for_pickup', 'Dispatched', 'Delivered', 'Rejected', 'ready_for_pickup', 'picked_up'],
                            example: 'Pending',
                        },
                        orderType: {
                            type: 'string',
                            enum: ['online', 'walkin', 'pickup'],
                            example: 'online',
                        },
                        paymentStatus: { type: 'string', enum: ['COD', 'Pending', 'Paid'], example: 'COD' },
                        pickupAddress: {
                            type: 'string',
                            description: 'Counter address, set at creation for pickup orders only',
                            example: 'D-Watson Gulberg Branch — 12 Main Blvd, Lahore',
                        },
                        deliveryAddress: {
                            type: 'object',
                            properties: {
                                street: { type: 'string', example: '123 Main Street' },
                                city: { type: 'string', example: 'Karachi' },
                                state: { type: 'string', example: 'Sindh' },
                                zipCode: { type: 'string', example: '75000' },
                            },
                        },
                        contactNumber: { type: 'string', example: '0300-1234567' },
                        createdAt: { type: 'string', format: 'date-time' },
                    },
                },
                OrderRequest: {
                    type: 'object',
                    required: ['medicines', 'contactNumber'],
                    properties: {
                        medicines: {
                            type: 'array',
                            items: {
                                type: 'object',
                                required: ['medicineId', 'quantity'],
                                properties: {
                                    medicineId: { type: 'string', example: '64f1a2b3c4d5e6f7a8b9c0d2' },
                                    quantity: { type: 'integer', minimum: 1, example: 2 },
                                },
                            },
                        },
                        orderType: {
                            type: 'string',
                            enum: ['online', 'pickup'],
                            default: 'online',
                            description: "'pickup' collects at the counter — deliveryAddress is then ignored and pickupAddress is set server-side",
                        },
                        deliveryAddress: {
                            type: 'object',
                            description: 'Required for orderType "online"; omitted for "pickup"',
                            properties: {
                                street: { type: 'string', example: '123 Main Street' },
                                city: { type: 'string', example: 'Karachi' },
                                state: { type: 'string', example: 'Sindh' },
                                zipCode: { type: 'string', example: '75000' },
                            },
                        },
                        contactNumber: { type: 'string', example: '0300-1234567' },
                        paymentMethod: { type: 'string', enum: ['COD', 'Online'], default: 'COD', example: 'COD' },
                    },
                },

                // ── Shared Responses ───────────────────────────────────
                SuccessResponse: {
                    type: 'object',
                    properties: {
                        success: { type: 'boolean', example: true },
                        message: { type: 'string', example: 'Operation successful' },
                    },
                },
                ErrorResponse: {
                    type: 'object',
                    properties: {
                        success: { type: 'boolean', example: false },
                        message: { type: 'string', example: 'An error occurred' },
                        error: { type: 'string', example: 'Detailed error message' },
                    },
                },
            },

            // ─── Reusable Responses ────────────────────────────────────
            responses: {
                Unauthorized: {
                    description: '**401** — Not authenticated. Provide a valid JWT token.',
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ErrorResponse' },
                            example: { success: false, message: 'Not authorized to access this route' },
                        },
                    },
                },
                Forbidden: {
                    description: '**403** — Forbidden. You do not have the required role.',
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ErrorResponse' },
                            example: { success: false, message: 'User role is not authorized' },
                        },
                    },
                },
                NotFound: {
                    description: '**404** — Resource not found.',
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ErrorResponse' },
                            example: { success: false, message: 'Resource not found' },
                        },
                    },
                },
                ServerError: {
                    description: '**500** — Internal Server Error.',
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/ErrorResponse' },
                            example: { success: false, message: 'Something went wrong!', error: 'Error detail' },
                        },
                    },
                },
            },
        },

        // ─── Tag Descriptions ──────────────────────────────────────────
        tags: [
            { name: 'Auth', description: '🔐 Authentication & user management' },
            { name: 'Medicines', description: '💊 Medicine catalogue (Pharmacist & Public)' },
            { name: 'Orders', description: '📦 Order placement & management' },
            { name: 'Pharmacies', description: '🏥 Pharmacy listings (Public)' },
            { name: 'Admin', description: '⚙️ Admin-only operations' },
            { name: 'Chat', description: '💬 Real-time messaging' },
            { name: 'Notifications', description: '🔔 Notification management' },
            { name: 'Health', description: '✅ Server health check' },
        ],
    },
    // ── Tell swagger-jsdoc where to find JSDoc comments ──────────────────
    apis: [
        join(__dirname, 'routes', '*.js'),
        join(__dirname, 'server.js'),
    ],
};

const swaggerSpec = swaggerJSDoc(options);

export default swaggerSpec;

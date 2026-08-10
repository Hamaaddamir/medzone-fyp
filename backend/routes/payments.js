import dotenv from 'dotenv';
import express from 'express';
import Stripe from 'stripe';
import PaymentOrder from '../models/PaymentOrder.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';

// Load env vars BEFORE Stripe client init (server.js loads dotenv AFTER imports,
// but ES module imports are hoisted — so payments.js must load .env itself)
dotenv.config();

const router = express.Router();

// Initialize Stripe with the secret key from environment
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// ─── PLANS ────────────────────────────────────────────────────────────────────
const PLANS = [
    {
        id: 'basic-monthly',
        name: 'Basic Monthly',
        price: 1000,
        currency: 'pkr',
        priceId: 'price_1U1pFNKEdjlpKLMj1LHRyDl6',
        description: 'For small pharmacies',
        features: [
            'Manage up to 50 medicines',
            'Order management',
            'Real-time chat with customers',
            'Basic analytics',
        ],
    },
    {
        id: 'annual',
        name: 'Annual',
        price: 25000,
        currency: 'pkr',
        priceId: 'price_1U1pJcKEdjlpKLMjr35Fw9W3',
        description: 'Best value for growing pharmacies',
        features: [
            'Unlimited medicines',
            'Priority support',
            'Advanced analytics',
            'All premium features included',
            '2 months free (worth Rs 12000)',
        ],
    },
];

// GET /api/payments/plans
// Returns the available subscription plans (public)
router.get('/plans', (req, res) => {
    res.json({ success: true, data: PLANS });
});

// POST /api/payments/create-checkout-session
// Creates a Stripe Checkout Session for a one-time medicine order (protected)
router.post('/create-checkout-session', protect, async (req, res) => {
    try {
        const { items, pharmacyId, successUrl, cancelUrl } = req.body;

        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Items array is required' });
        }

        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Total amount in PKR — accept from body, else compute from items
        let totalAmount = Number(req.body.totalAmount);
        if (!totalAmount || totalAmount <= 0) {
            totalAmount = items.reduce(
                (sum, item) => sum + (Number(item.unitPrice ?? item.price) || 0) * (Number(item.quantity) || 0),
                0
            );
        }
        if (totalAmount <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid item prices' });
        }

        // Normalize items (support both { unitPrice, totalPrice } and { price })
        const normalizedItems = items.map(item => ({
            medicineId: item.medicineId || undefined,
            name: item.name || 'Medicine',
            quantity: Number(item.quantity) || 1,
            unitPrice: Number(item.unitPrice ?? item.price) || 0,
        }));

        // Ensure the user has a Stripe customer (create if missing)
        let customerId = user.stripeCustomerId;
        if (!customerId) {
            const customer = await stripe.customers.create({
                email: user.email,
                name: user.name,
                metadata: { userId: user._id.toString() },
            });
            customerId = customer.id;
            user.stripeCustomerId = customerId;
            await user.save();
        }

        // Create Stripe Checkout Session
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            customer: customerId,
            line_items: normalizedItems.map(item => ({
                price_data: {
                    currency: 'pkr',
                    product_data: { name: item.name },
                    unit_amount: Math.round(item.unitPrice * 100), // PKR has 2 decimal places
                },
                quantity: item.quantity,
            })),
            mode: 'payment',
            success_url: successUrl || `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: cancelUrl || `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment-cancelled`,
            metadata: {
                userId: req.user.id,
                pharmacyId: pharmacyId ? String(pharmacyId) : '',
                orderType: 'medicine',
            },
        });

        // Create a PENDING Order (confirmed by webhook after payment)
        const order = await Order.create({
            customerId: req.user.id,
            customerName: user.name,
            pharmacistId: pharmacyId || user._id,
            medicines: normalizedItems.map(item => ({
                medicineId: item.medicineId,
                name: item.name,
                quantity: item.quantity,
                price: item.unitPrice,
            })),
            totalAmount,
            paymentStatus: 'Pending',
            paymentMethod: 'online',
            stripeSessionId: session.id,
            deliveryAddress: req.body.deliveryAddress,
            contactNumber: req.body.contactNumber,
        });

        // Reserve stock for the pending order (decremented once at checkout)
        for (const item of normalizedItems) {
            if (item.medicineId) {
                await Medicine.findByIdAndUpdate(item.medicineId, { $inc: { stockQuantity: -item.quantity } });
            }
        }

        // Save the payment order record (for admin/reference) with pending status
        const paymentOrder = await PaymentOrder.create({
            userId: req.user.id,
            pharmacyId: pharmacyId || req.user.id,
            items: normalizedItems.map(item => ({
                name: item.name,
                quantity: item.quantity,
                price: item.unitPrice,
            })),
            totalAmount,
            paymentStatus: 'pending',
            stripeSessionId: session.id,
        });

        res.status(201).json({
            success: true,
            sessionId: session.id,
            url: session.url,
            orderId: order._id,
        });
    } catch (error) {
        console.error('Create checkout session error:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST /api/payments/create-subscription
// Creates a Stripe Checkout Session for a subscription (protected)
router.post('/create-subscription', protect, async (req, res) => {
    try {
        const { priceId } = req.body;

        if (!priceId) {
            return res.status(400).json({ success: false, message: 'priceId is required' });
        }

        // Get the user
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Create a Stripe customer if not already created
        let customerId = user.stripeCustomerId;
        if (!customerId) {
            const customer = await stripe.customers.create({
                email: user.email,
                name: user.name,
                metadata: { userId: user._id.toString() },
            });
            customerId = customer.id;
            user.stripeCustomerId = customerId;
            await user.save();
        }

        // Determine which plan was selected from the priceId
        const selectedPlan = PLANS.find(p => p.priceId === priceId);
        const planId = selectedPlan ? (selectedPlan.id === 'annual' ? 'premium' : 'basic') : 'basic';

        // Create a subscription Checkout Session
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            mode: 'subscription',
            customer: customerId,
            line_items: [
                {
                    price: priceId,
                    quantity: 1,
                },
            ],
            success_url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment-cancelled`,
            metadata: {
                userId: user._id.toString(),
                orderType: 'subscription',
                planId,
            },
        });

        res.status(201).json({
            success: true,
            sessionId: session.id,
            url: session.url,
        });
    } catch (error) {
        console.error('Create subscription error:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /api/payments/session-status
// Retrieves the status of a Stripe Checkout Session (protected)
router.get('/session-status', protect, async (req, res) => {
    try {
        const { session_id } = req.query;

        if (!session_id) {
            return res.status(400).json({ success: false, message: 'session_id query param is required' });
        }

        const session = await stripe.checkout.sessions.retrieve(session_id);

        res.json({
            success: true,
            status: session.payment_status,
            customer_email: session.customer_details?.email || null,
            amount_total: session.amount_total,
            currency: session.currency,
            mode: session.mode,
        });
    } catch (error) {
        console.error('Session status error:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ─── WEBHOOK HANDLER ──────────────────────────────────────────────────────────
// Handles Stripe webhook events. Must be mounted with express.raw() before express.json()
export const webhookHandler = async (req, res) => {
    const sig = req.headers['stripe-signature'];

    let event;
    try {
        event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    } catch (err) {
        console.error('Webhook signature verification failed:', err.message);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    console.log(`📡 Stripe webhook received: ${event.type}`);

    switch (event.type) {
        case 'checkout.session.completed': {
            const session = event.data.object;
            const userId = session.metadata?.userId;
            const orderType = session.metadata?.orderType;

            // Update the payment order to paid
            if (session.id) {
                const paymentOrder = await PaymentOrder.findOneAndUpdate(
                    { stripeSessionId: session.id },
                    { paymentStatus: 'paid' },
                    { new: true }
                );
                if (paymentOrder) console.log(`✅ PaymentOrder ${paymentOrder._id} marked as paid`);
            }

            // Mark the medicine Order as Paid (for 'medicine' checkouts)
            if (orderType === 'medicine' && session.id) {
                const order = await Order.findOneAndUpdate(
                    { stripeSessionId: session.id },
                    { paymentStatus: 'Paid', paidAt: new Date() },
                    { new: true }
                );
                if (order) console.log(`✅ Order ${order._id} marked as Paid`);
            }

            // Activate subscription if it's a subscription checkout
            if (orderType === 'subscription' && userId) {
                const user = await User.findById(userId);
                if (user) {
                    user.isSubscribed = true;
                    user.subscriptionStatus = 'active';
                    user.subscriptionPlan = session.metadata?.planId || 'basic';
                    user.subscriptionId = session.subscription || user.subscriptionId;
                    user.subscriptionStartDate = new Date();
                    // Set expiry based on plan type
                    const now = new Date();
                    let expiry;
                    if (session.metadata?.planId === 'premium') {
                        // Annual plan - 365 days (1 year)
                        expiry = new Date(now.setFullYear(now.getFullYear() + 1));
                    } else {
                        // Monthly plan - 30 days
                        expiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
                    }
                    user.subscriptionExpiry = expiry;
                    user.subscriptionEndDate = expiry;

                    // Record the payment in paymentHistory
                    const amountPaid = session.amount_total ? session.amount_total / 100 : 0;
                    if (amountPaid > 0) {
                        user.paymentHistory.push({
                            amount: amountPaid,
                            plan: session.metadata?.planId || 'basic',
                            status: 'completed',
                            paymentDate: new Date(),
                            transactionId: session.id,
                        });
                        console.log(`💳 Payment recorded for user ${userId}: Rs ${amountPaid} (${user.subscriptionPlan})`);
                    }

                    await user.save();
                    console.log(`✅ Subscription activated for user ${userId} (plan: ${user.subscriptionPlan})`);
                }
            }
            break;
        }
        case 'checkout.session.expired': {
            const session = event.data.object;
            // Keep the Order pending (or mark failed) — payment was not completed
            if (session.id && session.metadata?.orderType === 'medicine') {
                await Order.updateOne(
                    { stripeSessionId: session.id },
                    { paymentStatus: 'Pending', orderStatus: 'Rejected' }
                );
                console.log(`⏳ Checkout session expired for ${session.id} — Order kept pending`);
            }
            break;
        }
        case 'invoice.payment_succeeded': {
            const invoice = event.data.object;
            const customerId = invoice.customer;
            const subscriptionId = invoice.subscription;

            // Renew the subscription for the customer
            const user = await User.findOne({ stripeCustomerId: customerId });
            if (user) {
                user.isSubscribed = true;
                user.subscriptionStatus = 'active';
                user.subscriptionId = subscriptionId || user.subscriptionId;
                // Extend expiry based on plan type
                const now = new Date();
                let expiry;
                if (user.subscriptionPlan === 'premium') {
                    // Annual plan - extend by 1 year
                    expiry = new Date(now.setFullYear(now.getFullYear() + 1));
                } else {
                    // Monthly plan - extend by 30 days
                    expiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
                }
                user.subscriptionExpiry = expiry;
                user.subscriptionEndDate = expiry;

                // Record the renewal payment in paymentHistory
                const amountPaid = invoice.amount_paid ? invoice.amount_paid / 100 : 0;
                if (amountPaid > 0) {
                    user.paymentHistory.push({
                        amount: amountPaid,
                        plan: user.subscriptionPlan || 'basic',
                        status: 'completed',
                        paymentDate: new Date(),
                        transactionId: invoice.id,
                    });
                    console.log(`💳 Renewal payment recorded for user ${user._id}: Rs ${amountPaid}`);
                }

                await user.save();
                console.log(`✅ Subscription renewed for user ${user._id}`);
            }
            break;
        }
        case 'invoice.payment_failed': {
            const invoice = event.data.object;
            const customerId = invoice.customer;

            const user = await User.findOne({ stripeCustomerId: customerId });
            if (user) {
                user.subscriptionStatus = 'past_due';
                user.isSubscribed = false;
                await user.save();
                console.log(`⚠️ Subscription past due for user ${user._id}`);
            }
            break;
        }
        case 'customer.subscription.deleted': {
            const subscription = event.data.object;
            const customerId = subscription.customer;

            const user = await User.findOne({ stripeCustomerId: customerId });
            if (user) {
                user.subscriptionStatus = 'cancelled';
                user.isSubscribed = false;
                await user.save();
                console.log(`🛑 Subscription cancelled for user ${user._id}`);
            }
            break;
        }
        default:
            console.log(`Unhandled event type: ${event.type}`);
    }

    res.json({ received: true });
};

export default router;
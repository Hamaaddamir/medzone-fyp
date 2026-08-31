import dotenv from 'dotenv';
import express from 'express';
import Stripe from 'stripe';
import PaymentOrder from '../models/PaymentOrder.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';
import { isValidQuantity, resolvePickupAddress, restoreOrderStock } from '../utils/orderFlow.js';
import { assertUsablePrescription } from '../utils/prescriptions.js';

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

// ─── ROLE-BASED PLANS ─────────────────────────────────────────────────────────
// Defines plans shown to pharmacists/basic users vs CEOs.
const ROLE_PLANS = {
    pharmacist: [
        { id: 'basic_monthly', name: 'Basic Monthly', price: 2500, stripePriceId: process.env.STRIPE_PRICE_BASIC, period: 'month' },
        { id: 'basic_annual', name: 'Basic Annual', price: 25000, stripePriceId: process.env.STRIPE_PRICE_ANNUAL, period: 'year' }
    ],
    ceo: [
        { id: 'enterprise_monthly', name: 'Enterprise Monthly', price: 4000, stripePriceId: process.env.ENTERPRISE_MONTHLY_PRICE_ID, period: 'month' },
        { id: 'enterprise_annual', name: 'Enterprise Annual', price: 40000, stripePriceId: process.env.ENTERPRISE_ANNUAL_PRICE_ID, period: 'year' }
    ]
};

// GET /api/payments/plans-by-role
// Returns plans based on the logged-in user's role (protected)
router.get('/plans-by-role', protect, async (req, res) => {
    try {
        const role = req.user.role;

        // 'user' (pre-signup / free customer) sees pharmacist plans
        if (role === 'pharmacist' || role === 'user') {
            return res.json({
                success: true,
                data: { role: 'pharmacist', plans: ROLE_PLANS.pharmacist }
            });
        }

        if (role === 'ceo') {
            return res.json({
                success: true,
                data: { role: 'ceo', plans: ROLE_PLANS.ceo }
            });
        }

        // Fallback for other roles: return pharmacist plans
        return res.json({
            success: true,
            data: { role: 'pharmacist', plans: ROLE_PLANS.pharmacist }
        });
    } catch (error) {
        return res.status(500).json({ success: false, error: 'Failed to load plans' });
    }
});

// POST /api/payments/create-checkout-session
// Creates a Stripe Checkout Session for a one-time medicine order (protected)
router.post('/create-checkout-session', protect, async (req, res) => {
    try {
        const { items, successUrl, cancelUrl } = req.body;
        // Fulfilment type for the Order document. Note this is unrelated to the
        // `orderType` in the Stripe session metadata below, which distinguishes
        // 'medicine' from 'subscription' checkouts.
        const fulfilmentType = req.body.orderType === 'pickup' ? 'pickup' : 'online';

        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Items array is required' });
        }

        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Every item must name a medicine. The old code skipped stock reservation
        // for an item with no medicineId but still charged for it, so a free-text
        // line could be added to any basket.
        if (items.some((item) => !item.medicineId)) {
            return res.status(400).json({ success: false, message: 'Every item must reference a medicine' });
        }
        if (!items.every((item) => isValidQuantity(Number(item.quantity)))) {
            return res.status(400).json({ success: false, message: 'Each quantity must be a whole number between 1 and 1000' });
        }

        // Reserve stock atomically before creating the Stripe session — the $gte
        // guard means concurrent checkouts for the same medicine can never both
        // succeed and drive stock negative (mirrors cashier.js's POS sale route).
        // Reserved stock is restored if the session expires unused (see the
        // checkout.session.expired webhook handler below).
        //
        // The document this returns is also the ONLY source of price and name.
        // Both used to be taken from the request body, which let a client name its
        // own price: `unitPrice: 1` on a Rs 5000 medicine charged Stripe Rs 1 and
        // recorded a Rs 1 order. Nothing the client sends about money is trusted.
        const normalizedItems = [];
        const deductedItems = [];
        let needsPrescription = false;
        const restoreDeducted = async () => {
            for (const d of deductedItems) {
                await Medicine.findByIdAndUpdate(d.medicineId, { $inc: { stockQuantity: d.quantity } });
            }
        };
        for (const item of items) {
            const quantity = Number(item.quantity);
            const updated = await Medicine.findOneAndUpdate(
                { _id: item.medicineId, stockQuantity: { $gte: quantity } },
                { $inc: { stockQuantity: -quantity } },
                { new: true }
            );
            if (!updated) {
                await restoreDeducted();
                const existing = await Medicine.findById(item.medicineId).select('name');
                return res.status(409).json({
                    success: false,
                    message: existing ? `Insufficient stock for ${existing.name}` : `Medicine not found: ${item.medicineId}`,
                });
            }
            deductedItems.push({ medicineId: item.medicineId, quantity });
            if (updated.prescriptionRequired) needsPrescription = true;
            normalizedItems.push({
                medicineId: updated._id,
                name: updated.name,
                quantity,
                unitPrice: updated.price,
                requiresPrescription: !!updated.prescriptionRequired,
                pharmacistId: updated.pharmacistId,
            });
        }

        const totalAmount = normalizedItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
        if (totalAmount <= 0) {
            await restoreDeducted();
            return res.status(400).json({ success: false, message: 'Invalid item prices' });
        }

        let prescriptionUrl = '';
        if (needsPrescription) {
            const check = await assertUsablePrescription(req.body.prescriptionUrl, req.user.id);
            if (!check.ok) {
                await restoreDeducted();
                return res.status(400).json({ success: false, message: check.message });
            }
            prescriptionUrl = check.url;
        }

        // The receiving pharmacy is derived from the medicines, never from the
        // request: `pharmacistId: pharmacyId || user._id` previously let a customer
        // attribute an order to any pharmacy — or, via the fallback, to themselves.
        const distinctPharmacists = new Set(normalizedItems.map((i) => i.pharmacistId.toString()));
        if (distinctPharmacists.size > 1) {
            await restoreDeducted();
            return res.status(400).json({ success: false, message: 'All items in an order must be from the same pharmacy' });
        }
        const resolvedPharmacistId = normalizedItems[0].pharmacistId.toString();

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
                pharmacyId: resolvedPharmacistId,
                orderType: 'medicine',
            },
        });

        // Create a PENDING Order (confirmed by webhook after payment)
        const pickupAddress =
            fulfilmentType === 'pickup' ? await resolvePickupAddress(resolvedPharmacistId) : '';

        const order = await Order.create({
            customerId: req.user.id,
            customerName: user.name,
            pharmacistId: resolvedPharmacistId,
            items: normalizedItems.map(item => ({
                medicineId: item.medicineId,
                name: item.name,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                totalPrice: item.unitPrice * item.quantity,
                requiresPrescription: !!item.requiresPrescription,
            })),
            totalAmount,
            paymentStatus: 'Pending',
            paymentMethod: 'online',
            stripeSessionId: session.id,
            orderType: fulfilmentType,
            // A pickup order has no delivery address — the customer collects it.
            deliveryAddress: fulfilmentType === 'pickup' ? undefined : req.body.deliveryAddress,
            pickupAddress,
            contactNumber: req.body.contactNumber,
            prescriptionUrl,
            hasPrescription: !!prescriptionUrl,
        });

        // Save the payment order record (for admin/reference) with pending status
        await PaymentOrder.create({
            userId: req.user.id,
            pharmacyId: resolvedPharmacistId,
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
        const { planId } = req.body;

        // Resolve the correct Stripe Price ID based on the user's role and selected
        // plan. A raw `priceId` from the body is deliberately NOT accepted any more:
        // that legacy path bypassed this role check entirely, so a pharmacist could
        // subscribe to an enterprise price — or to any other price in the Stripe
        // account — simply by naming its id.
        const planSet = req.user.role === 'ceo' ? ROLE_PLANS.ceo : ROLE_PLANS.pharmacist;

        if (!planId) {
            return res.status(400).json({ success: false, message: 'planId is required' });
        }

        const rolePlan = planSet.find((p) => p.id === planId);
        if (!rolePlan) {
            return res.status(400).json({ success: false, message: 'Invalid planId for this account type' });
        }
        const priceId = rolePlan.stripePriceId;
        if (!priceId) {
            return res.status(500).json({ success: false, message: 'This plan is not configured for payment yet' });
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

        // Determine which plan was selected from the resolved priceId (legacy PLANS lookup)
        const selectedPlan = PLANS.find(p => p.priceId === priceId);
        const planIdForMetadata = planId || (selectedPlan ? (selectedPlan.id === 'annual' ? 'premium' : 'basic') : 'basic');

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
                planId: planIdForMetadata,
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

        // Every session this app creates stamps the buyer into metadata. Without
        // this check any logged-in account could read any other customer's email
        // and payment amount just by supplying their session id.
        const belongsToCaller = session.metadata?.userId === req.user.id;
        if (!belongsToCaller && req.user.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Not authorized to view this payment' });
        }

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

    try {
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
                    const planTag = session.metadata?.planId || 'basic';
                    user.subscriptionPlan = (planTag === 'premium' || planTag.includes('annual')) ? 'premium' : 'basic';
                    user.subscriptionId = session.subscription || user.subscriptionId;
                    user.subscriptionStartDate = new Date();
                    // Set expiry based on plan type (annual → 1 year, monthly → 30 days)
                    const now = new Date();
                    const isAnnual = planTag === 'premium' || planTag.includes('annual');
                    let expiry;
                    if (isAnnual) {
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
                            plan: (planTag === 'premium' || planTag.includes('annual')) ? 'premium' : 'basic',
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
            // Payment was not completed — restore the stock that was reserved
            // at checkout-creation time, then reject the order.
            if (session.id && session.metadata?.orderType === 'medicine') {
                const expiredOrder = await Order.findOne({ stripeSessionId: session.id });
                // Skip an order the pharmacist has already rejected: that path now
                // restores stock too, and crediting it a second time here would
                // invent inventory that was never on the shelf.
                if (expiredOrder && expiredOrder.orderStatus !== 'Rejected') {
                    await restoreOrderStock(expiredOrder);
                    expiredOrder.paymentStatus = 'Pending';
                    expiredOrder.orderStatus = 'Rejected';
                    await expiredOrder.save();
                    console.log(`⏳ Checkout session expired for ${session.id} — stock restored, order rejected`);
                }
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
    } catch (error) {
        console.error(`Webhook handler error processing ${event.type}:`, error.message);
        // Still acknowledge receipt — Stripe would otherwise retry indefinitely,
        // and the underlying DB issue needs manual reconciliation, not a retry storm.
    }

    res.json({ received: true });
};

export default router;
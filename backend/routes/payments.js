import dotenv from 'dotenv';
import express from 'express';
import mongoose from 'mongoose';
import Stripe from 'stripe';
import PaymentOrder from '../models/PaymentOrder.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';
import { isValidQuantity, resolvePickupAddress, restoreOrderStock } from '../utils/orderFlow.js';
import { assertUsablePrescription } from '../utils/prescriptions.js';
import { DELIVERY_FEE, MIN_DELIVERY_ORDER, minOrderMessage } from '../utils/riderPay.js';
import { refuseIfControlled } from '../utils/controlledBlock.js';
import { emitTo } from '../socket.js';
import { clearRoute } from '../utils/routeStore.js';
import { notifyBranch, notifyUser } from '../utils/notify.js';
import { normalizeLegacyStock } from '../utils/medicinePricing.js';
import { syncBaseStockFromLegacy } from '../utils/baseUnits.js';
import { resolveLineUnits, resolveLegacyQuantity, deductAndConsume, restoreConsumption, StockRefused } from '../utils/saleConsumption.js';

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
// Defines plans shown to pharmacists/basic users vs CEOs. Price IDs are pinned
// directly (rather than read from env vars that may not be configured in every
// environment) since these are the exact Stripe Price objects this app bills.
const ROLE_PLANS = {
    pharmacist: [
        { id: 'basic_monthly', name: 'Basic Monthly', price: 2500, stripePriceId: 'price_1U1pFNKEdjlpKLMj1LHRyDl6', period: 'month' },
        { id: 'basic_annual', name: 'Basic Annual', price: 25000, stripePriceId: 'price_1U1pJcKEdjlpKLMjr35Fw9W3', period: 'year' }
    ],
    ceo: [
        { id: 'enterprise_monthly', name: 'Enterprise Monthly', price: 4000, stripePriceId: 'price_1U8l12KEdjlpKLMjBS7WAWZj', period: 'month' },
        { id: 'enterprise_annual', name: 'Enterprise Annual', price: 40000, stripePriceId: 'price_1U8lEkKEdjlpKLMjpKuzrkp0', period: 'year' }
    ]
};

// Adds one billing period ('year' or 'month', where a "month" is a flat 30
// days) to a date, without mutating the date passed in.
const addPeriod = (date, period) => {
    const result = new Date(date);
    if (period === 'year') result.setFullYear(result.getFullYear() + 1);
    else result.setDate(result.getDate() + 30);
    return result;
};

// Applies a completed subscription Checkout Session to the buyer's User doc.
// Idempotent — safe to call from both the Stripe webhook (the normal path)
// and GET /session-status (a fallback for setups where the webhook can't
// reach this server, e.g. local dev without the Stripe CLI forwarding).
//
// A brand-new subscription (checkoutKind 'new') is a real recurring Stripe
// subscription (mode: 'subscription'), identified by session.subscription.
// An extension/upgrade is a one-time top-up (mode: 'payment') with no
// subscription object at all, so it's identified by this session's id already
// being recorded in paymentHistory instead.
//
// Reads metadata.checkoutKind ('new' | 'extension' | 'upgrade') stamped by
// POST /create-subscription to decide what date the new expiry is computed
// FROM — an extension/upgrade must extend the previous expiry, never reset to
// "now".
const applySubscriptionCheckout = async (session) => {
    const userId = session.metadata?.userId;
    if (!userId) return;

    const user = await User.findById(userId);
    if (!user) return;

    const meta = session.metadata || {};
    const checkoutKind = meta.checkoutKind || 'new';

    const alreadyApplied = checkoutKind === 'new'
        ? (session.subscription && user.subscriptionId === session.subscription)
        : user.paymentHistory.some((p) => p.transactionId === session.id);
    if (alreadyApplied) return;

    const period = meta.planPeriod === 'year' ? 'year' : 'month';
    const planPeriod = period === 'year' ? 'yearly' : 'monthly';
    const previousSubscriptionId = user.subscriptionId;
    const previousExpiry = user.subscriptionExpiry;

    let base = new Date();
    if (checkoutKind === 'extension' && previousExpiry) {
        base = new Date(previousExpiry);
    } else if (checkoutKind === 'upgrade' && previousExpiry) {
        base = new Date(previousExpiry);
        base.setDate(base.getDate() + 1);
    }
    const expiry = addPeriod(base, period);

    user.isSubscribed = true;
    user.subscriptionStatus = 'active';
    user.subscriptionPlan = planPeriod;
    if (checkoutKind === 'new') {
        user.subscriptionId = session.subscription || user.subscriptionId;
    } else {
        // A one-time top-up creates no Stripe subscription — the previous one
        // (if any) is cancelled below, so nothing should be left on file that
        // Stripe would otherwise keep auto-billing on its own schedule.
        user.subscriptionId = '';
    }
    if (checkoutKind === 'new' || !user.subscriptionStartDate) {
        user.subscriptionStartDate = new Date();
    }
    user.subscriptionExpiry = expiry;
    user.subscriptionEndDate = expiry;

    // mode: 'payment' charges the full price immediately, so amount_total is
    // the real amount paid — this is exactly what closed the "shows Rs 0"
    // symptom of the old trial_end approach.
    const amountPaid = session.amount_total ? session.amount_total / 100 : 0;
    if (amountPaid > 0) {
        user.paymentHistory.push({
            amount: amountPaid,
            plan: planPeriod,
            status: 'completed',
            paymentDate: new Date(),
            transactionId: session.id,
        });
    }

    await user.save();

    // An extension/upgrade is a one-time top-up, not a new recurring
    // subscription — cancel whatever Stripe subscription the user had before,
    // so Stripe's own billing engine doesn't ALSO charge them again on its
    // original schedule on top of what they just paid manually.
    // customer.subscription.deleted guards against this cancellation stomping
    // the just-activated status back down (user.subscriptionId is now '',
    // which never matches the id of the subscription being cancelled).
    if ((checkoutKind === 'extension' || checkoutKind === 'upgrade') && previousSubscriptionId) {
        try {
            await stripe.subscriptions.cancel(previousSubscriptionId);
        } catch (cancelErr) {
            console.error(`Failed to cancel superseded subscription ${previousSubscriptionId}:`, cancelErr.message);
        }
    }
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
    // Named dbSession throughout this route to keep it distinct from the
    // Stripe checkout `session` object created further down.
    const dbSession = await mongoose.startSession();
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

        // ─── Batch F3 — the SAME unit resolver every buy point uses ───────────
        // Before this batch, a card checkout deducted a flat `stockQuantity`
        // with no strip/loose split, no base-unit awareness and no FEFO lot
        // consumption at all — a genuinely separate, more primitive path than
        // the POS or even the COD online order. Now it resolves and deducts
        // exactly the way they do; see utils/saleConsumption.js.
        const medIds = items.map((i) => i.medicineId);
        const medsById = new Map(
            (await Medicine.find({
                _id: { $in: medIds },
                // Stripe checkout is a customer-facing purchase path. Do not
                // let a stale or handcrafted id bypass the review gate.
                needsReview: { $ne: true },
            })
                .select('_id name price prescriptionRequired isControlledDrug unitsPerStrip stripPrice loosePrice '
                    + 'baseUnit packLevels dosageForm packSize pharmacistId'))
                .map((m) => [m._id.toString(), m])
        );
        // Controlled substances are never sold online — delivery or pickup, cash
        // or card. Refused before any payment is initiated or stock reserved.
        if (await refuseIfControlled(req, res, medsById.values())) return;

        const parsedItems = [];
        for (const raw of items) {
            const med = medsById.get(String(raw.medicineId));
            if (!med) {
                return res.status(404).json({ success: false, message: `Medicine not found: ${raw.medicineId}` });
            }
            let baseQty;
            let lineTotalPrice;
            try {
                if (Array.isArray(raw.units) && raw.units.length > 0) {
                    ({ baseQty, lineTotalPrice } = resolveLineUnits(med, raw.units));
                } else if (raw.stripQty !== undefined || raw.looseQty !== undefined) {
                    const stripQty = Number(raw.stripQty) || 0;
                    const looseQty = Number(raw.looseQty) || 0;
                    const baseUnitName = med.packLevels?.[0]?.unitName || med.baseUnit || 'Tablet';
                    ({ baseQty, lineTotalPrice } = resolveLineUnits(med, [
                        { unitName: 'Strip', quantity: stripQty },
                        { unitName: baseUnitName, quantity: looseQty },
                    ]));
                } else {
                    if (!isValidQuantity(Number(raw.quantity))) {
                        return res.status(400).json({ success: false, message: 'Each quantity must be a whole number between 1 and 1000' });
                    }
                    ({ baseQty, lineTotalPrice } = resolveLegacyQuantity(med, Number(raw.quantity)));
                }
            } catch (err) {
                if (err instanceof StockRefused) {
                    return res.status(400).json({ success: false, message: err.message });
                }
                throw err;
            }
            if (baseQty <= 0) {
                return res.status(400).json({ success: false, message: `${med.name}: every item needs a quantity` });
            }
            if (baseQty > 1000) {
                return res.status(400).json({ success: false, message: `${med.name}: line total must be 1000 units or fewer` });
            }
            parsedItems.push({ medicineId: raw.medicineId, med, baseQty, lineTotalPrice, unitsSold: raw.units });
        }

        // Delivery minimum on the medicine subtotal alone — the delivery fee added
        // to the Stripe session below is not counted. Before any stock is reserved.
        if (fulfilmentType === 'online') {
            const subtotal = parsedItems.reduce((sum, i) => sum + i.lineTotalPrice, 0);
            if (subtotal < MIN_DELIVERY_ORDER) {
                return res.status(400).json({
                    success: false,
                    code: 'MIN_ORDER_NOT_MET',
                    message: minOrderMessage(),
                    minimum: MIN_DELIVERY_ORDER,
                    subtotal,
                });
            }
        }

        // The receiving pharmacy is derived from the medicines, never from the
        // request: `pharmacistId: pharmacyId || user._id` previously let a customer
        // attribute an order to any pharmacy — or, via the fallback, to themselves.
        const distinctPharmacists = new Set(parsedItems.map((i) => String(i.med.pharmacistId)));
        if (distinctPharmacists.size > 1) {
            return res.status(400).json({ success: false, message: 'All items in an order must be from the same pharmacy' });
        }
        const resolvedPharmacistId = String(parsedItems[0].med.pharmacistId);

        const pharmacist = await User.findOne({
            _id: resolvedPharmacistId,
            role: 'pharmacist',
            isApproved: true,
        }).select('_id');
        if (!pharmacist) {
            return res.status(404).json({ success: false, message: 'Pharmacy is not available' });
        }

        const needsPrescription = parsedItems.some((i) => i.med.prescriptionRequired);
        // Checked before anything is deducted — a bad prescription now fails
        // fast rather than unwinding a completed deduction.
        let prescriptionUrl = '';
        if (needsPrescription) {
            const check = await assertUsablePrescription(req.body.prescriptionUrl, req.user.id);
            if (!check.ok) {
                return res.status(400).json({ success: false, message: check.message });
            }
            prescriptionUrl = check.url;
        }

        // Reserve stock atomically before creating the Stripe session — the
        // same deduct-and-draw-from-lots function the POS sale and the COD
        // online order both call. Reserved stock (aggregate AND lots) is
        // restored if the session expires unused (checkout.session.expired
        // below, via restoreOrderStock).
        //
        // The document this returns is also the ONLY source of price and
        // name. Both used to be taken from the request body, which let a
        // client name its own price: `unitPrice: 1` on a Rs 5000 medicine
        // charged Stripe Rs 1 and recorded a Rs 1 order. Nothing the client
        // sends about money is trusted.
        const normalizedItems = [];
        try {
            await dbSession.withTransaction(async () => {
                normalizedItems.length = 0;
                await normalizeLegacyStock(Medicine, medIds, dbSession);
                await syncBaseStockFromLegacy(Medicine, medIds, dbSession);
                for (const item of parsedItems) {
                    const result = await deductAndConsume({
                        medicineId: item.medicineId, baseQty: item.baseQty, session: dbSession,
                    });
                    const { updated } = result;
                    const quantity = item.baseQty;
                    const unitPrice = quantity > 0 ? Math.round((item.lineTotalPrice / quantity) * 100) / 100 : 0;
                    normalizedItems.push({
                        medicineId: updated._id,
                        name: updated.name,
                        quantity,
                        unitPrice,
                        totalPrice: item.lineTotalPrice,
                        requiresPrescription: !!updated.prescriptionRequired,
                        isControlledDrug: !!updated.isControlledDrug,
                        stripQty: Math.floor(quantity / (updated.unitsPerStrip || 1)),
                        looseQty: quantity % (updated.unitsPerStrip || 1),
                        unitsSold: item.unitsSold || [],
                        batchConsumption: result.batchConsumption,
                        cogs: result.cogs,
                        costKnown: result.costKnown,
                    });
                }
            });
        } catch (err) {
            if (err instanceof StockRefused) {
                return res.status(err.code === 'INSUFFICIENT_STOCK' ? 409 : 400).json({ success: false, message: err.message });
            }
            throw err;
        } finally {
            await dbSession.endSession();
        }

        const totalAmount = normalizedItems.reduce((sum, item) => sum + item.totalPrice, 0);
        if (totalAmount <= 0) {
            // Reserved stock (this transaction already committed) must be
            // given back — there is no Stripe session yet to expire and do
            // it for us.
            for (const item of normalizedItems) {
                await restoreConsumption({ medicineId: item.medicineId, baseQty: item.quantity, batchConsumption: item.batchConsumption });
            }
            return res.status(400).json({ success: false, message: 'Invalid item prices' });
        }

        // Everything past this point can fail without a transaction to unwind
        // it (a Stripe API call cannot be part of a Mongo transaction), so a
        // failure anywhere below explicitly gives the reserved stock back —
        // previously a Stripe error here left stock deducted with nothing to
        // show for it.
        let session;
        let order;
        try {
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
            session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                customer: customerId,
                // A delivery order charges the customer the medicine total plus a flat
                // delivery fee, as a separate line item so the receipt itemizes it —
                // a pickup order has no rider and is never charged this.
                line_items: [
                    ...normalizedItems.map(item => ({
                        price_data: {
                            currency: 'pkr',
                            product_data: { name: item.name },
                            unit_amount: Math.round(item.unitPrice * 100), // PKR has 2 decimal places
                        },
                        quantity: item.quantity,
                    })),
                    ...(fulfilmentType !== 'pickup' ? [{
                        price_data: {
                            currency: 'pkr',
                            product_data: { name: 'Delivery Fee' },
                            unit_amount: DELIVERY_FEE * 100,
                        },
                        quantity: 1,
                    }] : []),
                ],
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

            order = await Order.create({
                customerId: req.user.id,
                customerName: user.name,
                pharmacistId: resolvedPharmacistId,
                items: normalizedItems.map(item => ({
                    medicineId: item.medicineId,
                    name: item.name,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    totalPrice: item.totalPrice,
                    requiresPrescription: !!item.requiresPrescription,
                    isControlledDrug: !!item.isControlledDrug,
                    stripQty: item.stripQty,
                    looseQty: item.looseQty,
                    unitsSold: item.unitsSold,
                    batchConsumption: item.batchConsumption,
                    cogs: item.cogs,
                    costKnown: item.costKnown,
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
        } catch (postDeductError) {
            for (const item of normalizedItems) {
                await restoreConsumption({ medicineId: item.medicineId, baseQty: item.quantity, batchConsumption: item.batchConsumption });
            }
            throw postDeductError;
        }

        // The Stripe path notified nobody at all — no notifyBranch, no emit — so
        // a card order was completely invisible to the pharmacy until a manual
        // refresh, unlike the COD path which at least raised a toast.
        await notifyBranch(resolvedPharmacistId, {
            type: 'order_placed',
            title: 'New Order Received',
            body: `New order from ${user.name} — Rs. ${totalAmount}`,
            relatedId: order._id,
        });
        emitTo(`pharmacy_${resolvedPharmacistId}`, 'order_update', {
            orderId: order._id,
            status: order.orderStatus,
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
//
// Upgrade/downgrade/extension rules (checked here, BEFORE any Stripe session is
// created, so a blocked or unconfirmed request never reaches Stripe at all):
//   - yearly → monthly is never allowed (DOWNGRADE_NOT_ALLOWED).
//   - monthly → monthly, or yearly → yearly, while the current one is still
//     active requires the caller to confirm first (CONFIRM_EXTENSION), then
//     extends from the CURRENT expiry rather than from today.
//   - monthly → yearly is an upgrade: the yearly period starts the day after
//     the current monthly plan would have expired.
router.post('/create-subscription', protect, async (req, res) => {
    try {
        const { planId, confirmExtension } = req.body;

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
        const newPeriod = rolePlan.period; // 'month' | 'year'

        // Get the user
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const now = new Date();
        const hasActivePlan =
            user.isSubscribed === true &&
            user.subscriptionStatus === 'active' &&
            !!user.subscriptionExpiry &&
            new Date(user.subscriptionExpiry) > now &&
            (user.subscriptionPlan === 'monthly' || user.subscriptionPlan === 'yearly');
        const currentPeriod = hasActivePlan ? (user.subscriptionPlan === 'yearly' ? 'year' : 'month') : null;

        // checkoutKind travels in the Stripe session metadata so the webhook
        // knows how to compute the new expiry once payment is confirmed.
        let checkoutKind = 'new';

        if (currentPeriod === 'year' && newPeriod === 'month') {
            return res.status(400).json({
                success: false,
                code: 'DOWNGRADE_NOT_ALLOWED',
                message: 'Downgrade not allowed. Contact support.',
            });
        }

        if (currentPeriod && currentPeriod === newPeriod) {
            if (!confirmExtension) {
                const planLabel = currentPeriod === 'year' ? 'yearly' : 'monthly';
                return res.status(409).json({
                    success: false,
                    code: 'CONFIRM_EXTENSION',
                    message: `You already have ${planLabel} active until ${new Date(user.subscriptionExpiry).toDateString()}. Continue to extend?`,
                    plan: user.subscriptionPlan,
                    currentExpiry: user.subscriptionExpiry,
                });
            }
            checkoutKind = 'extension';
        } else if (currentPeriod === 'month' && newPeriod === 'year') {
            checkoutKind = 'upgrade';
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

        // An extension or upgrade is a one-time top-up charged in full right
        // now, NOT a new recurring subscription. `subscription_data.trial_end`
        // was tried here before to delay a subscription's first invoice to the
        // right date — but a Stripe trial means the customer isn't charged
        // until the trial ends, so every "extension"/"upgrade" checkout was
        // actually just giving them a free trial instead of billing them.
        // `mode: 'payment'` charges the card immediately for exactly the plan
        // price. A brand-new subscription still uses `mode: 'subscription'`
        // with the real recurring Price so Stripe keeps auto-renewing it.
        const isTopUp = checkoutKind === 'extension' || checkoutKind === 'upgrade';

        const sessionParams = {
            payment_method_types: ['card'],
            mode: isTopUp ? 'payment' : 'subscription',
            customer: customerId,
            line_items: isTopUp
                ? [
                    {
                        price_data: {
                            currency: 'pkr',
                            product_data: { name: rolePlan.name },
                            unit_amount: Math.round(rolePlan.price * 100),
                        },
                        quantity: 1,
                    },
                ]
                : [
                    {
                        price: priceId,
                        quantity: 1,
                    },
                ],
            success_url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment-success?session_id={CHECKOUT_SESSION_ID}&role=${req.user.role}`,
            cancel_url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment-cancelled?role=${req.user.role}`,
            metadata: {
                userId: user._id.toString(),
                orderType: 'subscription',
                planId,
                planPeriod: newPeriod,
                checkoutKind,
            },
        };

        const session = await stripe.checkout.sessions.create(sessionParams);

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

        // Fallback path for the "verify subscription" step: normally the Stripe
        // webhook has already applied this by the time the frontend polls here,
        // but if it hasn't reached this server yet (e.g. local dev without the
        // Stripe CLI forwarding), the success page would otherwise show a stale
        // plan/expiry. applySubscriptionCheckout() is idempotent, so calling it
        // again once the webhook does land is a no-op.
        if (session.metadata?.orderType === 'subscription' && session.status === 'complete') {
            try {
                await applySubscriptionCheckout(session);
            } catch (applyErr) {
                console.error('Fallback subscription apply failed:', applyErr.message);
            }
        }

        res.json({
            success: true,
            status: session.payment_status,
            customer_email: session.customer_details?.email || null,
            amount_total: session.amount_total,
            currency: session.currency,
            mode: session.mode,
            // orderType distinguishes a subscription checkout from a medicine
            // order — both can now be mode: 'payment' (an extension/upgrade is
            // a one-time top-up), so `mode` alone can no longer tell them apart.
            orderType: session.metadata?.orderType || null,
            // 'new' | 'extension' | 'upgrade' — lets the success page show
            // "Subscription Extended" / "Plan Upgraded" instead of a generic
            // "Activated" message.
            checkoutKind: session.metadata?.checkoutKind || null,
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

            // "Completed" is not "paid". Stripe fires this event for sessions
            // that finished with payment_status 'unpaid' (delayed-notification
            // methods) or 'no_payment_required'. Only card payments are enabled
            // today, so this is latent rather than live — but the handler below
            // books the money either way, so it must check.
            if (session.payment_status && session.payment_status !== 'paid') {
                console.log(`↩️  Ignoring completed session ${session.id} — payment_status is ${session.payment_status}`);
                break;
            }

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
                if (order) {
                    console.log(`✅ Order ${order._id} marked as Paid`);
                    // The status flipped silently: the customer's tracking card
                    // kept showing "Pending" payment until they reloaded, and the
                    // pharmacy's board never learned the money had landed.
                    const paidPayload = {
                        orderId: order._id,
                        status: order.orderStatus,
                        paymentStatus: order.paymentStatus,
                    };
                    emitTo(`user_${order.customerId}`, 'order_update', paidPayload);
                    emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', paidPayload);
                }
            }

            // Activate subscription if it's a subscription checkout
            if (orderType === 'subscription' && userId) {
                await applySubscriptionCheckout(session);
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
                    clearRoute(expiredOrder._id);
                    expiredOrder.paymentStatus = 'Pending';
                    expiredOrder.orderStatus = 'Rejected';
                    await expiredOrder.save();
                    console.log(`⏳ Checkout session expired for ${session.id} — stock restored, order rejected`);

                    // An abandoned checkout rejected the order and put the stock
                    // back with no word to either side — the customer's tracking
                    // page still offered to pay, and the pharmacy still showed a
                    // live order it was never going to be paid for.
                    const expiredPayload = {
                        orderId: expiredOrder._id,
                        status: expiredOrder.orderStatus,
                        paymentStatus: expiredOrder.paymentStatus,
                    };
                    emitTo(`user_${expiredOrder.customerId}`, 'order_update', expiredPayload);
                    emitTo(`pharmacy_${expiredOrder.pharmacistId}`, 'order_update', expiredPayload);
                    await notifyUser({
                        userId: expiredOrder.customerId,
                        type: 'order_rejected',
                        title: 'Checkout expired',
                        body: `Order ${expiredOrder.orderId} was cancelled because payment was not completed.`,
                        relatedId: expiredOrder._id,
                    });
                }
            }
            break;
        }
        case 'invoice.payment_succeeded': {
            const invoice = event.data.object;
            const customerId = invoice.customer;
            const subscriptionId = invoice.subscription;

            const user = await User.findOne({ stripeCustomerId: customerId });
            if (user) {
                user.isSubscribed = true;
                user.subscriptionStatus = 'active';
                user.subscriptionId = subscriptionId || user.subscriptionId;

                // The FIRST invoice of a subscription ('subscription_create') fires
                // whether or not it was trial-delayed — including the delayed
                // extension/upgrade trials create-subscription sets up above.
                // checkout.session.completed already computed that expiry correctly
                // from the PREVIOUS plan's expiry, not "now"; only a genuine renewal
                // cycle should push expiry forward again here.
                if (invoice.billing_reason === 'subscription_cycle') {
                    const period = user.subscriptionPlan === 'yearly' ? 'year' : 'month';
                    const expiry = addPeriod(new Date(), period);
                    user.subscriptionExpiry = expiry;
                    user.subscriptionEndDate = expiry;
                }

                // Record the payment in paymentHistory. For a trial-delayed
                // extension/upgrade, this IS the moment the actual charge happens
                // (checkout.session.completed logged Rs 0 for those).
                const amountPaid = invoice.amount_paid ? invoice.amount_paid / 100 : 0;
                // Stripe redelivers a webhook on any non-2xx or timeout, so this
                // handler must be idempotent. Without the transactionId check a
                // retry appended a second row for the same invoice and inflated
                // the platform revenue figure on GET /api/admin/stats — the same
                // guard applySubscriptionCheckout already makes above.
                const alreadyRecorded = user.paymentHistory.some(
                    (payment) => payment.transactionId === invoice.id
                );
                if (amountPaid > 0 && !alreadyRecorded) {
                    user.paymentHistory.push({
                        amount: amountPaid,
                        plan: user.subscriptionPlan === 'yearly' ? 'yearly' : 'monthly',
                        status: 'completed',
                        paymentDate: new Date(),
                        transactionId: invoice.id,
                    });
                }

                await user.save();
            }
            break;
        }
        case 'invoice.payment_failed': {
            const invoice = event.data.object;
            const customerId = invoice.customer;

            const user = await User.findOne({ stripeCustomerId: customerId });
            // Same guard as customer.subscription.deleted above: only a failed
            // invoice on the subscription currently on file should affect status.
            if (user && (!invoice.subscription || user.subscriptionId === invoice.subscription)) {
                user.subscriptionStatus = 'past_due';
                user.isSubscribed = false;
                await user.save();
            }
            break;
        }
        case 'customer.subscription.deleted': {
            const subscription = event.data.object;
            const customerId = subscription.customer;

            const user = await User.findOne({ stripeCustomerId: customerId });
            // Only reflect this if the deleted subscription is still the one on
            // file. An extension/upgrade deliberately cancels the SUPERSEDED
            // subscription in checkout.session.completed above — that delete
            // event must not stomp the new subscription's just-activated status.
            if (user && user.subscriptionId === subscription.id) {
                user.subscriptionStatus = 'cancelled';
                user.isSubscribed = false;
                await user.save();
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

import express from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Order from '../models/Order.js';
import RiderTransaction from '../models/RiderTransaction.js';
import RiderDeposit from '../models/RiderDeposit.js';
import RiderShift from '../models/RiderShift.js';
import { protect, riderOnly, approvedRider } from '../middleware/auth.js';
import { uploadDocuments } from '../middleware/upload.js';
import { authRateLimit } from '../middleware/rateLimit.js';
import { sendTokenResponse } from '../utils/jwt.js';
import { asString, areStrings } from '../utils/sanitize.js';
import { emitTo } from '../socket.js';
import { outstandingCodForRider } from '../utils/riderCod.js';
import { notifyUser, notifyBranch } from '../utils/notify.js';
import { validateTransition, restoreOrderStock } from '../utils/orderFlow.js';
import { getSettlementWeek, getSettlementWeekId } from '../utils/settlementWeek.js';
import { generateOtp, isOtpExpired, otpMatches, otpAttemptsExhausted, OTP_MAX_ATTEMPTS } from '../utils/otp.js';

// Keyed on the rider and the order, not the IP: these are authenticated routes,
// and an IP key behind a proxy would let one rider's guessing lock out every
// other rider on the platform. A second line of defence behind the per-order
// attempt budget, covering the case where the budget is being reset legitimately
// by a customer resend but the guessing continues.
const otpVerifyRateLimit = authRateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyBy: (req) => `otp:${req.user?.id}:${req.params.id}`,
});
import {
    COD_CAP,
    DEPOSIT_WINDOW_MIN,
    MEDZONE_SHARE,
    REVEAL_PHONE_WITHOUT_CONSENT,
    RIDER_SHARE,
    maskPhone,
    medzoneCut,
    riderCut,
} from '../utils/riderPay.js';
import RiderReview from '../models/RiderReview.js';
import { riderRatingStats } from '../utils/riderRating.js';
import { openOrderConversations, closeOrderConversations } from '../utils/chatGuard.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import { resolveOrderEndpoints } from '../utils/geo.js';
import { fetchRoute } from '../utils/osrm.js';
import { getRoute, setRoute, clearRoute } from '../utils/routeStore.js';

const router = express.Router();

// Rider verification uploads. All six are required at signup — a rider handles
// customers' cash, so the guarantor CNIC matters as much as the rider's own.
// `photo` is the form field name; it lands on documents.riderPhoto so it does not
// collide with the pharmacist `pharmacyPhoto` slot.
const riderUploadFields = [
    { name: 'photo', maxCount: 1 },
    { name: 'cnicFront', maxCount: 1 },
    { name: 'cnicBack', maxCount: 1 },
    { name: 'license', maxCount: 1 },
    { name: 'bikeRegistration', maxCount: 1 },
    { name: 'guarantorCnic', maxCount: 1 },
];

// Form field name → the documents.* path it is stored under.
const DOCUMENT_PATHS = {
    photo: 'riderPhoto',
    cnicFront: 'cnicFront',
    cnicBack: 'cnicBack',
    license: 'license',
    bikeRegistration: 'bikeRegistration',
    guarantorCnic: 'guarantorCnic',
};

const TEXT_FIELDS = [
    'name', 'phone', 'email', 'password', 'address',
    'vehicleType', 'zone', 'bankAccount', 'jazzCash', 'easyPaisa', 'guarantorPhone',
];

const VEHICLE_TYPES = ['bike', 'scooter', 'car'];

// Pakistan mobile format, matching the frontend's PHONE_REGEX so a value that
// passes the form cannot then be rejected here.
const PHONE_REGEX = /^03\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Strip spaces and dashes so 0300-1234567 and 03001234567 are one number. */
const normalisePhone = (value) => (value || '').replace(/[\s-]/g, '');

/**
 * @swagger
 * /api/rider/signup:
 *   post:
 *     summary: Register as a delivery rider (pending admin approval)
 *     tags: [Rider]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               phone: { type: string, example: '03001234567' }
 *               email: { type: string }
 *               password: { type: string, minLength: 6 }
 *               address: { type: string }
 *               vehicleType: { type: string, enum: [bike, scooter, car] }
 *               zone: { type: string, example: DHA }
 *               bankAccount: { type: string }
 *               jazzCash: { type: string }
 *               easyPaisa: { type: string }
 *               guarantorPhone: { type: string }
 *               photo: { type: string, format: binary }
 *               cnicFront: { type: string, format: binary }
 *               cnicBack: { type: string, format: binary }
 *               license: { type: string, format: binary }
 *               bikeRegistration: { type: string, format: binary }
 *               guarantorCnic: { type: string, format: binary }
 *     responses:
 *       201:
 *         description: Signup accepted, awaiting admin approval
 *       400:
 *         description: Validation failed
 */
// @route   POST /api/rider/signup  @access Public
router.post(
    '/signup',
    authRateLimit({ windowMs: 15 * 60 * 1000, max: 20 }),
    uploadDocuments.fields(riderUploadFields),
    async (req, res) => {
        try {
            // Reject operator objects before any value reaches a query. Multer has
            // already parsed the multipart body, so req.body is populated here.
            if (!areStrings(req.body, TEXT_FIELDS)) {
                return res.status(400).json({ success: false, message: 'Invalid field values' });
            }

            const name = (asString(req.body.name) || '').trim();
            const email = (asString(req.body.email) || '').trim().toLowerCase();
            const password = asString(req.body.password) || '';
            const phone = normalisePhone(asString(req.body.phone));
            const address = (asString(req.body.address) || '').trim();
            const zone = (asString(req.body.zone) || '').trim();
            const vehicleType = (asString(req.body.vehicleType) || '').trim();
            const guarantorPhone = normalisePhone(asString(req.body.guarantorPhone));
            const bankAccount = (asString(req.body.bankAccount) || '').trim();
            const jazzCash = normalisePhone(asString(req.body.jazzCash));
            const easyPaisa = normalisePhone(asString(req.body.easyPaisa));

            if (!name || !email || !password || !phone) {
                return res.status(400).json({
                    success: false,
                    message: 'Please provide name, phone, email, and password',
                });
            }
            if (name.length < 2) {
                return res.status(400).json({ success: false, message: 'Name must be at least 2 characters' });
            }
            if (!EMAIL_REGEX.test(email)) {
                return res.status(400).json({ success: false, message: 'Please provide a valid email' });
            }
            if (password.length < 6) {
                return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
            }
            if (!PHONE_REGEX.test(phone)) {
                return res.status(400).json({
                    success: false,
                    message: 'Enter a valid Pakistan mobile number (03XXXXXXXXX)',
                });
            }
            if (!address) {
                return res.status(400).json({ success: false, message: 'Address is required' });
            }
            if (!VEHICLE_TYPES.includes(vehicleType)) {
                return res.status(400).json({
                    success: false,
                    message: 'Vehicle type must be bike, scooter, or car',
                });
            }
            if (!zone) {
                return res.status(400).json({ success: false, message: 'Delivery zone is required' });
            }
            if (!guarantorPhone || !PHONE_REGEX.test(guarantorPhone)) {
                return res.status(400).json({
                    success: false,
                    message: 'A valid guarantor phone number is required (03XXXXXXXXX)',
                });
            }

            // At least one payout destination, or there is no way to settle with
            // this rider once they start earning.
            if (!bankAccount && !jazzCash && !easyPaisa) {
                return res.status(400).json({
                    success: false,
                    message: 'Provide at least one payout method: bank account, JazzCash, or EasyPaisa',
                });
            }

            const missingFiles = riderUploadFields
                .map((field) => field.name)
                .filter((fieldName) => !req.files?.[fieldName]?.[0]);
            if (missingFiles.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: `Missing required document(s): ${missingFiles.join(', ')}`,
                });
            }

            if (await User.exists({ email })) {
                return res.status(400).json({
                    success: false,
                    message: 'An account already exists with this email',
                });
            }
            // Scoped to riders: `phone` is not unique platform-wide (every legacy
            // user row carries the empty-string default), so a global check would
            // reject numbers that are free for rider use.
            if (await User.exists({ phone, role: 'rider' })) {
                return res.status(400).json({
                    success: false,
                    message: 'A rider is already registered with this phone number',
                });
            }

            const documents = {};
            for (const [fieldName, documentPath] of Object.entries(DOCUMENT_PATHS)) {
                documents[documentPath] = `/uploads/documents/${req.files[fieldName][0].filename}`;
            }

            // `password` goes in as plaintext on purpose — the pre-save hook in
            // models/User.js hashes it. isApproved defaults to false for any role
            // that is not user/admin, and isActive defaults to false for riders.
            await User.create({
                name,
                email,
                password,
                phone,
                address,
                role: 'rider',
                vehicleType,
                zone,
                guarantorPhone,
                bankAccount,
                jazzCash,
                easyPaisa,
                documents,
            });

            // Deliberately no token: the account cannot be used until an admin
            // approves it, so signing the rider in would only produce a session
            // that fails every guarded call.
            return res.status(201).json({
                success: true,
                message: 'Signup successful. Pending admin approval.',
            });
        } catch (error) {
            // The checks above are deliberately looser than the User schema in
            // places — its email rule only accepts a 2–3 character TLD, for
            // instance — so a value can clear this route and still fail Mongoose.
            // Report that as the 400 it is, with the field message, rather than a
            // 500 that tells the applicant nothing about what to correct.
            if (error.name === 'ValidationError') {
                const firstMessage = Object.values(error.errors)[0]?.message;
                return res.status(400).json({
                    success: false,
                    message: firstMessage || 'Please check the details you entered',
                });
            }
            // Belt and braces: the email index is unique, so a duplicate that
            // slips past the check above under concurrency lands here.
            if (error.code === 11000) {
                return res.status(400).json({
                    success: false,
                    message: 'An account already exists with this email',
                });
            }

            console.error('Rider signup error:', error);
            return res.status(500).json({ success: false, message: 'Server error during signup' });
        }
    }
);

/**
 * @swagger
 * /api/rider/check-phone:
 *   get:
 *     summary: Whether a phone number is free for rider signup
 *     tags: [Rider]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: phone
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Availability result
 */
// @route   GET /api/rider/check-phone  @access Public
//
// Backs the debounced check on the signup form. This is inherently an
// account-existence oracle for rider numbers; the rate limit and the role scope
// are the mitigation, and it reveals nothing the signup endpoint's own duplicate
// error would not.
router.get('/check-phone', authRateLimit({ windowMs: 15 * 60 * 1000, max: 60 }), async (req, res) => {
    try {
        const phone = normalisePhone(asString(req.query.phone));
        if (!phone || !PHONE_REGEX.test(phone)) {
            return res.status(400).json({ success: false, message: 'Provide a valid phone number' });
        }

        const taken = await User.exists({ phone, role: 'rider' });
        return res.status(200).json({ success: true, available: !taken });
    } catch (error) {
        console.error('Rider phone check error:', error);
        return res.status(500).json({ success: false, message: 'Server error' });
    }
});

/**
 * @swagger
 * /api/rider/login:
 *   post:
 *     summary: Rider login (riders only)
 *     tags: [Rider]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email: { type: string }
 *               password: { type: string }
 *     responses:
 *       200: { description: Login successful, JWT set as httpOnly cookie }
 *       401: { description: Invalid credentials }
 *       403: { description: Not a rider, unapproved, suspended, or banned }
 */
// @route   POST /api/rider/login  @access Public (Riders only)
router.post('/login', authRateLimit(), async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password || !areStrings(req.body, ['email', 'password'])) {
            return res.status(400).json({ success: false, message: 'Please provide email and password' });
        }

        const user = await User.findOne({ email }).select('+password');
        if (!user) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        // Password first, then the state gates — the same ordering as
        // /api/auth/login, so an unauthenticated caller cannot probe an address to
        // learn whether it is a rider, or whether that rider is approved or banned.
        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        if (user.role !== 'rider') {
            return res.status(403).json({
                success: false,
                message: 'Access denied. This portal is for riders only.',
            });
        }
        if (user.isBanned) {
            return res.status(403).json({
                success: false,
                message: 'Your account has been permanently banned.',
                error: 'Your account has been permanently banned.',
                reason: user.banReason || '',
                code: 'ACCOUNT_BANNED',
            });
        }
        if (user.isSuspended) {
            return res.status(403).json({
                success: false,
                message: 'Your account has been suspended.',
                error: 'Your account has been suspended.',
                reason: user.suspensionReason || '',
                code: 'ACCOUNT_SUSPENDED',
            });
        }
        if (!user.isApproved) {
            return res.status(403).json({
                success: false,
                message: 'Your rider account is pending admin approval.',
                reason: user.rejectionReason || '',
                code: 'RIDER_PENDING_APPROVAL',
            });
        }

        return sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error('Rider login error:', error);
        return res.status(500).json({ success: false, message: 'Server error during login' });
    }
});

/**
 * What MedZone owes the rider: fees earned, less settlements already paid out.
 */
const sumCommissionOwed = async (riderId) => {
    const rows = await RiderTransaction.aggregate([
        {
            $match: {
                rider_id: riderId,
                type: { $in: ['delivery_fee', 'settlement_paid'] },
            },
        },
        { $group: { _id: '$type', total: { $sum: '$amount' } } },
    ]);

    const byType = rows.reduce((acc, row) => ({ ...acc, [row._id]: row.total }), {});
    const grossFees = byType.delivery_fee || 0;
    const settled = byType.settlement_paid || 0;

    // The ledger stores the GROSS delivery fee, because that is what the fee was.
    // What the rider is owed is their 90% share of it, less anything already paid
    // out. Returning the gross here would promise a rider Rs 100 on a fee that
    // pays them Rs 90 — and would disagree with `totalEarnings`, which is
    // incremented by riderCut() on every delivery.
    return {
        owed: riderCut(grossFees) - settled,
        grossFees,
        riderShare: riderCut(grossFees),
        medzoneCommission: medzoneCut(grossFees),
        settled,
    };
};

/**
 * @swagger
 * /api/rider/me:
 *   get:
 *     summary: The signed-in rider's profile and money cards
 *     tags: [Rider]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Rider profile with orderMoneyCard and commissionCard }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
// @route   GET /api/rider/me  @access Private/Rider
router.get('/me', protect, riderOnly, async (req, res) => {
    try {
        const rider = await User.findById(req.user.id)
            .select('-password')
            .populate('fraudFlags.issuedBy', 'name email');

        if (!rider) {
            return res.status(404).json({ success: false, message: 'Rider not found' });
        }

        const [orderMoneyCard, commission, unconfirmedDeposits] = await Promise.all([
            // One shared definition, also used by the COD cap in the assign
            // route — so the figure a rider is blocked by is the figure they
            // are shown. It counts late and fraud alongside pending: a rider
            // being escalated for undeposited cash must not see Rs 0 owed.
            outstandingCodForRider(rider._id),
            sumCommissionOwed(rider._id),
            RiderDeposit.countDocuments({ rider_id: rider._id, confirmed_by_admin: false }),
        ]);

        return res.status(200).json({
            success: true,
            data: {
                _id: rider._id,
                name: rider.name,
                email: rider.email,
                phone: rider.phone,
                address: rider.address,
                photo: rider.documents?.riderPhoto || null,
                documents: rider.documents || {},
                vehicleType: rider.vehicleType,
                zone: rider.zone,
                bankAccount: rider.bankAccount,
                jazzCash: rider.jazzCash,
                easyPaisa: rider.easyPaisa,
                guarantorPhone: rider.guarantorPhone,
                riderStatus: rider.riderStatus,
                rating: rider.rating,
                totalReviews: rider.totalReviews || 0,
                totalDeliveries: rider.totalDeliveries,
                totalEarnings: rider.totalEarnings,
                isApproved: rider.isApproved,
                isActive: rider.isActive,
                isSuspended: rider.isSuspended || false,
                suspensionReason: rider.suspensionReason || '',
                suspendedUntil: rider.suspendedUntil || null,
                fraudFlags: rider.fraudFlags || [],
                // Service-quality warnings, kept separate from the cash-handling
                // fraud flags above — see the note in models/User.js.
                warnings: rider.warnings || [],
                resubmitRequired: rider.resubmitRequired || false,
                resubmitNotes: rider.resubmitNotes || '',
                // Cash the rider is holding and still owes MedZone.
                orderMoneyCard,
                // What MedZone owes the rider: their share of the fees earned,
                // less anything already settled.
                commissionCard: commission.owed,
                // The breakdown behind that figure, so the Payments page can show
                // the split rather than an unexplained number.
                commissionBreakdown: commission,
                unconfirmedDeposits,
            },
        });
    } catch (error) {
        console.error('Error fetching rider profile:', error);
        return res.status(500).json({ success: false, message: 'Server error' });
    }
});


// ─── Shared rider-order helpers ────────────────────────────────────────────

/**
 * Fetch an order this rider is actually responsible for.
 *
 * Every rider order action funnels through here so "is this my order?" is
 * answered in exactly one place. `deliveryOTP`/`returnOTP` are `select: false`
 * and are deliberately NOT projected back — the rider must obtain the code from
 * the customer or the manager, which is the entire point of it.
 */
const findRiderOrder = (orderId, riderId) =>
    Order.findOne({ _id: orderId, riderId });

/** The active shift for a rider, or null. */
const activeShift = (riderId) => RiderShift.findOne({ riderId, isActive: true });

/**
 * Mirror the emit pair every status change in routes/order.js performs, so a
 * rider-driven change reaches the same listeners as a manager-driven one.
 */
const emitOrderUpdate = (order) => {
    emitTo(`user_${order.customerId}`, 'order_update', {
        orderId: String(order._id),
        status: order.orderStatus,
    });
    emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', {
        orderId: String(order._id),
        status: order.orderStatus,
    });
};

/**
 * The shape the rider app needs for one delivery. Never includes an OTP.
 *
 * `contactNumber` is masked until the customer grants it. That masking is what
 * makes the in-chat "share your number?" prompt mean anything — while the full
 * number was returned unconditionally, asking permission granted access the rider
 * already had. Set REVEAL_PHONE_WITHOUT_CONSENT in utils/riderPay.js to revert.
 */
const riderOrderView = (order, unread = {}) => ({
    _id: order._id,
    orderId: order.orderId,
    orderStatus: order.orderStatus,
    customerName: order.customerName,
    contactNumber:
        REVEAL_PHONE_WITHOUT_CONSENT || order.contactShareStatus === 'granted'
            ? order.contactNumber
            : maskPhone(order.contactNumber),
    contactShareStatus: order.contactShareStatus || 'none',
    contactShared:
        REVEAL_PHONE_WITHOUT_CONSENT || order.contactShareStatus === 'granted',
    customerId: order.customerId,
    pharmacistId: order.pharmacistId,
    deliveryAddress: order.deliveryAddress,
    items: order.items?.length ? order.items : order.medicines,
    totalAmount: order.totalAmount,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    isCod: order.paymentMethod === 'cod',
    deliveryFee: order.deliveryFee,
    // The one true cash figure to collect at the door: medicine cost plus the
    // delivery fee, for a COD order. Zero for a prepaid order — nothing to
    // collect. Never confuse this with `deliveryFee` alone.
    collectAmount: order.paymentMethod === 'cod' ? (order.totalAmount || 0) + (order.deliveryFee || 0) : 0,
    riderEarning: riderCut(order.deliveryFee),
    depositStatus: order.depositStatus,
    settlement_week_id: order.settlement_week_id,
    otpVerified: order.otpVerified,
    // Whether a code has been issued at all — a boolean, never the code itself.
    otpIssued: !!order.otpIssuedAt,
    // The issuance timestamp only, so the rider app can show a countdown to
    // the 15-minute TTL (utils/otp.js's OTP_TTL_MINUTES) — never the code.
    otpIssuedAt: order.otpIssuedAt || null,
    riderOfferExpiresAt: order.riderOfferExpiresAt,
    riderAssignedAt: order.riderAssignedAt,
    riderAcceptedAt: order.riderAcceptedAt,
    riderPickedUpAt: order.riderPickedUpAt,
    riderArrivedAt: order.riderArrivedAt,
    riderDeliveredAt: order.riderDeliveredAt,
    returnedAt: order.returnedAt,
    createdAt: order.createdAt,
    // Only meaningful on the scope=active row — see GET /my-deliveries, which
    // is the only caller that looks up these two order-scoped threads. Every
    // other caller leaves `unread` empty and both fields read 0.
    unreadFromManager: unread.manager || 0,
    unreadFromCustomer: unread.customer || 0,
});

// ─── Shift ─────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/rider/clock-in:
 *   post:
 *     summary: Start a rider shift and go online
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Shift started }
 *       400: { description: Already clocked in, or a deposit is outstanding }
 */
// @route   POST /api/rider/clock-in  @access Private/Rider
router.post('/clock-in', protect, approvedRider, async (req, res) => {
    try {
        const existing = await activeShift(req.user.id);
        if (existing) {
            return res.status(400).json({ success: false, message: 'Already clocked in' });
        }

        const shift = await RiderShift.create({
            riderId: req.user.id,
            shiftStart: new Date(),
            isActive: true,
        });

        await User.updateOne({ _id: req.user.id }, { $set: { riderStatus: 'online' } });

        res.status(201).json({ success: true, data: shift });
    } catch (error) {
        // A concurrent clock-in won the race and already created the active
        // shift — the unique partial index rejects this one. Same friendly 400.
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'Already clocked in' });
        }
        console.error('Rider clock-in error:', error);
        res.status(500).json({ success: false, message: 'Failed to clock in' });
    }
});

/**
 * @swagger
 * /api/rider/clock-out:
 *   post:
 *     summary: End the shift, total up COD, and start the deposit deadline
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Shift closed }
 *       400: { description: No active shift, or a delivery is still in progress }
 */
// @route   POST /api/rider/clock-out  @access Private/Rider
router.post('/clock-out', protect, approvedRider, async (req, res) => {
    try {
        const shift = await activeShift(req.user.id);
        if (!shift) {
            return res.status(400).json({ success: false, message: 'No active shift' });
        }

        // A rider must not walk away mid-delivery: the order would sit assigned to
        // someone who is off duty, and its COD would never be counted.
        const live = await Order.countDocuments({
            riderId: req.user.id,
            orderStatus: { $in: ['Ready', 'Dispatched'] },
        });
        if (live > 0) {
            return res.status(400).json({
                success: false,
                message: 'Finish or return your active delivery before clocking out',
            });
        }

        const now = new Date();

        // Totals are computed here rather than incremented per delivery, matching
        // how routes/cashier.js closes a cashier shift — one query at the end
        // cannot drift out of step with reality the way running counters can.
        const delivered = await Order.find({
            riderId: req.user.id,
            orderStatus: 'Delivered',
            riderDeliveredAt: { $gte: shift.shiftStart, $lte: now },
        }).select('totalAmount deliveryFee paymentMethod depositStatus');

        // Full cash owed — medicine cost plus delivery fee — matching
        // outstandingCodForRider's math so this notification never understates it.
        const codCollected = delivered
            .filter((o) => o.paymentMethod === 'cod' && o.depositStatus !== 'deposited')
            .reduce((sum, o) => sum + (o.totalAmount || 0) + (o.deliveryFee || 0), 0);

        shift.shiftEnd = now;
        shift.isActive = false;
        shift.ordersCompleted = delivered.length;
        shift.codCollected = codCollected;
        // Only a shift that actually collected cash gets a deadline; otherwise the
        // sweep would chase a rider who owes nothing.
        if (codCollected > 0) {
            shift.depositDeadline = new Date(now.getTime() + DEPOSIT_WINDOW_MIN * 60 * 1000);
            shift.depositStatus = 'pending';
        } else {
            shift.depositStatus = 'none';
        }
        await shift.save();

        await User.updateOne({ _id: req.user.id }, { $set: { riderStatus: 'offline' } });

        await notifyUser({
            userId: req.user.id,
            type: codCollected > 0 ? 'rider_deposit_due' : 'shift_ended',
            title: 'Shift ended',
            body: codCollected > 0
                ? `${delivered.length} deliveries. Deposit Rs ${codCollected} within ${DEPOSIT_WINDOW_MIN} minutes.`
                : `${delivered.length} deliveries. No cash to deposit.`,
            relatedId: shift._id,
        });

        res.json({ success: true, data: shift });
    } catch (error) {
        console.error('Rider clock-out error:', error);
        res.status(500).json({ success: false, message: 'Failed to clock out' });
    }
});

/**
 * @swagger
 * /api/rider/my-shifts:
 *   get:
 *     summary: Shift history with COD and deposit status
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: active
 *         schema: { type: string, enum: ['true', 'false'] }
 *     responses:
 *       200: { description: List of shifts }
 */
// @route   GET /api/rider/my-shifts  @access Private/Rider
router.get('/my-shifts', protect, riderOnly, async (req, res) => {
    try {
        const query = { riderId: req.user.id };
        if (asString(req.query.active) === 'true') query.isActive = true;

        const shifts = await RiderShift.find(query).sort({ shiftStart: -1 }).limit(50);
        res.json({ success: true, count: shifts.length, data: shifts });
    } catch (error) {
        console.error('Error fetching rider shifts:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch shifts' });
    }
});

/**
 * @swagger
 * /api/rider/status:
 *   patch:
 *     summary: Go online or offline
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Status updated }
 *       400: { description: Invalid status, or a delivery is in progress }
 */
// @route   PATCH /api/rider/status  @access Private/Rider
router.patch('/status', protect, approvedRider, async (req, res) => {
    try {
        const status = asString(req.body.riderStatus);
        // 'on-delivery' is intentionally not settable by the client: it is a
        // consequence of holding an order, and letting a rider claim it directly
        // would let them hide from the dispatcher while staying "online".
        if (!['online', 'offline'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Status must be online or offline',
            });
        }

        if (status === 'offline') {
            const live = await Order.countDocuments({
                riderId: req.user.id,
                orderStatus: { $in: ['Ready', 'Dispatched'] },
            });
            if (live > 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Finish or return your active delivery before going offline',
                });
            }
        }

        if (status === 'online') {
            const shift = await activeShift(req.user.id);
            if (!shift) {
                return res.status(400).json({
                    success: false,
                    message: 'Clock in before going online',
                });
            }
        }

        await User.updateOne({ _id: req.user.id }, { $set: { riderStatus: status } });
        res.json({ success: true, data: { riderStatus: status } });
    } catch (error) {
        console.error('Error updating rider status:', error);
        res.status(500).json({ success: false, message: 'Failed to update status' });
    }
});


// ─── Deliveries ────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/rider/my-deliveries:
 *   get:
 *     summary: The rider's deliveries, with a weekly summary
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: week
 *         schema: { type: string, example: '2026-W35' }
 *         description: Settlement week id. Omit for today.
 *       - in: query
 *         name: scope
 *         schema: { type: string, enum: [today, week, active] }
 *     responses:
 *       200: { description: Deliveries plus summary }
 */
// @route   GET /api/rider/my-deliveries  @access Private/Rider
router.get('/my-deliveries', protect, riderOnly, async (req, res) => {
    try {
        const week = asString(req.query.week);
        const scope = asString(req.query.scope) || (week ? 'week' : 'today');

        const query = { riderId: req.user.id };

        if (scope === 'active') {
            query.orderStatus = { $in: ['Ready', 'Dispatched'] };
        } else if (scope === 'week' && week) {
            query.settlement_week_id = week;
        } else {
            const startOfDay = new Date();
            startOfDay.setHours(0, 0, 0, 0);
            query.createdAt = { $gte: startOfDay };
        }

        // deliveryOTP / returnOTP are select:false, so they are absent here by
        // default. Nothing in this handler re-adds them.
        const orders = await Order.find(query).sort({ createdAt: -1 }).limit(200);

        const completed = orders.filter((o) => o.orderStatus === 'Delivered');
        const feeTotal = completed.reduce((sum, o) => sum + (o.deliveryFee || 0), 0);

        // Chat unread counts: only worth computing for the active delivery (at
        // most one, by the one-delivery-at-a-time rule) — the Chat page's
        // Manager/Customer cards read these to badge themselves without a
        // separate round trip.
        let unreadByOrder = new Map();
        if (scope === 'active' && orders.length) {
            const orderIds = orders.map((o) => o._id);
            const conversations = await Conversation.find({
                orderId: { $in: orderIds },
                scope: { $in: ['order_manager', 'order_customer'] },
            }).select('_id orderId scope');

            const counts = await Promise.all(
                conversations.map((conv) =>
                    Message.countDocuments({
                        conversationId: conv._id,
                        receiver: req.user.id,
                        read: false,
                        // Matches the chat endpoints. Without it a message the
                        // rider deleted for themselves stayed counted forever:
                        // the history fetch filters the row out, so they can
                        // never open it to clear the badge.
                        deletedForMe: { $ne: req.user.id },
                    }).then((n) => ({ conv, n }))
                )
            );

            for (const { conv, n } of counts) {
                const key = String(conv.orderId);
                const entry = unreadByOrder.get(key) || {};
                entry[conv.scope === 'order_manager' ? 'manager' : 'customer'] = n;
                unreadByOrder.set(key, entry);
            }
        }

        res.json({
            success: true,
            count: orders.length,
            data: orders.map((o) => riderOrderView(o, unreadByOrder.get(String(o._id)))),
            summary: {
                settlementWeekId: week || getSettlementWeekId(new Date()),
                deliveries: completed.length,
                returned: orders.filter((o) => o.orderStatus === 'Returned').length,
                grossFees: feeTotal,
                riderEarnings: riderCut(feeTotal),
                medzoneCommission: medzoneCut(feeTotal),
                codCollected: completed
                    .filter((o) => o.paymentMethod === 'cod')
                    .reduce((sum, o) => sum + (o.totalAmount || 0) + (o.deliveryFee || 0), 0),
            },
        });
    } catch (error) {
        console.error('Error fetching rider deliveries:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch deliveries' });
    }
});

// @route   GET /api/rider/orders/:id  @access Private/Rider
router.get('/orders/:id', protect, riderOnly, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        res.json({ success: true, data: riderOrderView(order) });
    } catch (error) {
        console.error('Error fetching rider order:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch delivery' });
    }
});

/**
 * @swagger
 * /api/rider/orders/{id}/route:
 *   get:
 *     summary: The cached road route for a delivery, for the rider to walk along
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Route points and current index }
 */
// @route   GET /api/rider/orders/:id/route  @access Private/Rider
//
// Same cache the customer's GET /orders/:id/tracking reads (utils/routeStore.js)
// — one fetch per order, not one per viewer. Resolves and caches it if this is
// the rider's first request for the order (typically right after pickup).
router.get('/orders/:id/route', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }

        let route = getRoute(order._id);
        if (!route) {
            const populated = await Order.findById(order._id).populate(
                'pharmacistId', 'pharmacyName name latitude longitude address zone'
            );
            const { from, to } = await resolveOrderEndpoints(populated);
            const fetched = await fetchRoute(from[1], from[0], to[1], to[0]);
            setRoute(order._id, fetched);
            route = getRoute(order._id);
        }

        res.json({
            success: true,
            data: { points: route.points, currentIndex: route.index, source: route.source },
        });
    } catch (error) {
        console.error('Error fetching rider route:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch route' });
    }
});

// ─── Order actions ─────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/rider/orders/{id}/accept:
 *   post:
 *     summary: Accept a delivery offer (within the 30-second window)
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Offer accepted }
 *       400: { description: Offer expired or already answered }
 */
// @route   POST /api/rider/orders/:id/accept  @access Private/Rider
router.post('/orders/:id/accept', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (order.riderAcceptedAt) {
            return res.status(400).json({ success: false, message: 'Already accepted' });
        }
        // The window is enforced from the stored deadline, not a live timer, so a
        // server restart cannot hand a rider an unlimited window.
        if (!order.riderOfferExpiresAt || new Date() > order.riderOfferExpiresAt) {
            return res.status(400).json({
                success: false,
                message: 'This offer has expired',
                code: 'OFFER_EXPIRED',
            });
        }

        order.riderAcceptedAt = new Date();
        order.riderOfferExpiresAt = undefined;
        await order.save();

        await User.updateOne({ _id: req.user.id }, { $set: { riderStatus: 'on-delivery' } });

        // Open the delivery's two chat threads — one with the customer, one with
        // the manager who packed it. Idempotent, so a retried accept is harmless.
        // Deliberately not awaited into the response path's success: a chat that
        // failed to open must not undo an accepted delivery, and the panel does its
        // own findOrCreate when the rider taps it.
        try {
            await openOrderConversations(order);
        } catch (error) {
            console.error(`Failed to open chat threads for order ${order._id}: ${error.message}`);
        }

        emitTo(`pharmacy_${order.pharmacistId}`, 'order_update', {
            orderId: String(order._id),
            status: order.orderStatus,
            riderId: String(req.user.id),
            riderName: req.user.name,
        });
        await notifyBranch(order.pharmacistId, {
            type: 'order_assigned',
            title: 'Rider accepted',
            body: `${req.user.name} accepted order ${order.orderId}.`,
            relatedId: order._id,
        });

        res.json({ success: true, message: 'Delivery accepted', data: riderOrderView(order) });
    } catch (error) {
        console.error('Error accepting delivery:', error);
        res.status(500).json({ success: false, message: 'Failed to accept delivery' });
    }
});

// @route   POST /api/rider/orders/:id/decline  @access Private/Rider
router.post('/orders/:id/decline', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (order.riderAcceptedAt) {
            return res.status(400).json({
                success: false,
                message: 'Already accepted — return it to the pharmacy instead',
            });
        }

        const pharmacistId = order.pharmacistId;
        order.riderId = null;
        order.riderAssignedAt = undefined;
        order.riderOfferExpiresAt = undefined;
        await order.save();

        await User.updateOne(
            { _id: req.user.id, riderStatus: 'on-delivery' },
            { $set: { riderStatus: 'online' } }
        );

        emitTo(`pharmacy_${pharmacistId}`, 'order_update', {
            orderId: String(order._id),
            status: order.orderStatus,
        });
        await notifyBranch(pharmacistId, {
            type: 'general',
            title: 'Rider declined',
            body: `${req.user.name} declined order ${order.orderId}. Assign another rider.`,
            relatedId: order._id,
        });

        res.json({ success: true, message: 'Delivery declined' });
    } catch (error) {
        console.error('Error declining delivery:', error);
        res.status(500).json({ success: false, message: 'Failed to decline delivery' });
    }
});

// @route   POST /api/rider/orders/:id/arrived-pharmacy  @access Private/Rider
router.post('/orders/:id/arrived-pharmacy', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (!order.riderAcceptedAt) {
            return res.status(400).json({ success: false, message: 'Accept the delivery first' });
        }

        await notifyBranch(order.pharmacistId, {
            type: 'general',
            title: 'Rider at the counter',
            body: `${req.user.name} has arrived to collect order ${order.orderId}.`,
            relatedId: order._id,
        });

        res.json({ success: true, message: 'Pharmacy notified' });
    } catch (error) {
        console.error('Error reporting pharmacy arrival:', error);
        res.status(500).json({ success: false, message: 'Failed to report arrival' });
    }
});

/**
 * @swagger
 * /api/rider/orders/{id}/picked-up:
 *   post:
 *     summary: Confirm collection from the pharmacy; moves the order to Dispatched
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Order dispatched }
 */
// @route   POST /api/rider/orders/:id/picked-up  @access Private/Rider
router.post('/orders/:id/picked-up', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (!order.riderAcceptedAt) {
            return res.status(400).json({ success: false, message: 'Accept the delivery first' });
        }
        if (order.riderPickedUpAt) {
            return res.status(400).json({ success: false, message: 'Already picked up' });
        }

        // Reuse the shared transition graph rather than checking statuses by hand,
        // so the rider path cannot drift from the manager path.
        const transition = validateTransition(order, 'Dispatched');
        if (!transition.ok) {
            return res.status(400).json({ success: false, message: transition.message });
        }

        order.orderStatus = 'Dispatched';
        order.riderPickedUpAt = new Date();
        await order.save();

        emitOrderUpdate(order);
        await notifyUser({
            userId: order.customerId,
            type: 'order_dispatched',
            title: 'Your order is on the way',
            body: `${req.user.name} has collected order ${order.orderId} and is heading to you.`,
            relatedId: order._id,
        });

        res.json({ success: true, message: 'Order picked up', data: riderOrderView(order) });
    } catch (error) {
        console.error('Error marking pickup:', error);
        res.status(500).json({ success: false, message: 'Failed to mark pickup' });
    }
});

/**
 * @swagger
 * /api/rider/orders/{id}/arrived-customer:
 *   post:
 *     summary: Report arrival and issue the delivery OTP to the customer
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               lat: { type: number }
 *               lng: { type: number }
 *     responses:
 *       200: { description: OTP issued to the customer }
 */
// @route   POST /api/rider/orders/:id/arrived-customer  @access Private/Rider
router.post('/orders/:id/arrived-customer', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (!order.riderPickedUpAt) {
            return res.status(400).json({ success: false, message: 'Pick the order up first' });
        }
        if (order.orderStatus !== 'Dispatched') {
            return res.status(400).json({
                success: false,
                message: `Cannot report arrival on an order that is ${order.orderStatus}`,
            });
        }

        const otp = generateOtp();
        const now = new Date();

        order.deliveryOTP = otp;
        order.otpIssuedAt = now;
        order.otpVerified = false;
        // NOT reset here. This route is rider-triggered and can be replayed for
        // as long as the order sits at 'Dispatched', so clearing the guess budget
        // let a rider burn three attempts, re-issue, and repeat until they hit the
        // code — defeating the handover proof entirely. Only the customer's own
        // resend (POST /api/orders/:id/resend-otp) clears it, because that one is
        // evidence the customer is present and in control.
        order.riderArrivedAt = now;
        // Recorded for audit, not enforced: the position is simulated and the
        // order has no delivery coordinates to compare it against.
        const lat = Number(req.body?.lat);
        const lng = Number(req.body?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            order.riderArrivedCoords = { lat, lng };
        }
        await order.save();

        const rider = await User.findById(req.user.id).select('name phone documents.riderPhoto rating');

        // The code goes to the CUSTOMER. The rider gets only the fact that one was
        // issued — they have to ask for the digits, which is what makes the code
        // evidence of a real handover.
        emitTo(`user_${order.customerId}`, 'delivery_otp_generated', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            otp,
            issuedAt: now,
            rider: {
                name: rider?.name || 'Your rider',
                phone: rider?.phone || '',
                photo: rider?.documents?.riderPhoto || null,
                rating: rider?.rating || 0,
            },
        });
        emitTo(`user_${req.user.id}`, 'delivery_otp_reveal', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            message: 'Ask the customer for their 4-digit code',
        });

        await notifyUser({
            userId: order.customerId,
            type: 'delivery_otp',
            title: `${rider?.name || 'Your rider'} has arrived`,
            body: `Open Track Order to see the 4-digit code for order ${order.orderId}.`,
            relatedId: order._id,
        });

        res.json({
            success: true,
            message: 'Customer notified. Ask them for their 4-digit code.',
            data: { otpIssued: true, otpIssuedAt: now },
        });
    } catch (error) {
        console.error('Error reporting customer arrival:', error);
        res.status(500).json({ success: false, message: 'Failed to report arrival' });
    }
});


/**
 * Record a fraud flag raised by the system rather than by an admin.
 *
 * `issuedBy` stays unset because it is an ObjectId ref to the acting admin and
 * there isn't one; the UI renders a missing author as "System".
 */
const flagRider = async (riderId, reason, severity) => {
    const rider = await User.findById(riderId);
    if (!rider) return;
    rider.fraudFlags.push({ reason, severity, issuedAt: new Date() });
    await rider.save();

    await notifyUser({
        userId: riderId,
        type: 'account_warning',
        title: `Fraud flag recorded (${severity} severity)`,
        body: reason,
        relatedId: riderId,
    });
};

/**
 * @swagger
 * /api/rider/orders/{id}/verify-delivery-otp:
 *   post:
 *     summary: Submit the code the customer read out
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               otp: { type: string, example: '7294' }
 *     responses:
 *       200: { description: Code accepted; the order can now be marked delivered }
 *       400: { description: Wrong or expired code }
 */
// @route   POST /api/rider/orders/:id/verify-delivery-otp  @access Private/Rider
router.post('/orders/:id/verify-delivery-otp', protect, approvedRider, otpVerifyRateLimit, async (req, res) => {
    try {
        const submitted = asString(req.body?.otp);
        if (!submitted || !/^\d{4}$/.test(submitted.trim())) {
            return res.status(400).json({ success: false, message: 'Enter the 4-digit code' });
        }

        // The stored code is select:false, so it has to be asked for explicitly.
        // This is one of only two places that does so.
        const order = await Order.findOne({ _id: req.params.id, riderId: req.user.id })
            .select('+deliveryOTP');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (order.otpVerified) {
            return res.json({ success: true, message: 'Already verified', data: { otpVerified: true } });
        }
        if (!order.deliveryOTP || !order.otpIssuedAt) {
            return res.status(400).json({
                success: false,
                message: 'No code has been issued yet — report your arrival first',
            });
        }
        if (isOtpExpired(order.otpIssuedAt)) {
            return res.status(400).json({
                success: false,
                message: 'That code has expired. Report your arrival again to issue a new one.',
                code: 'OTP_EXPIRED',
            });
        }

        // Refuse BEFORE comparing. Without this the budget below was decorative:
        // it counted down, said "0 attempts left", and compared the next guess
        // anyway, leaving the 10,000-code space walkable inside the 15-minute TTL.
        // The way out is the customer resending from their own screen, which is
        // the only reset that proves they are actually at the door.
        if (otpAttemptsExhausted(order.otpAttempts)) {
            return res.status(429).json({
                success: false,
                message:
                    'Too many incorrect codes for this delivery. Ask the customer to send a new code from their Track Order screen.',
                code: 'OTP_LOCKED',
                attemptsRemaining: 0,
            });
        }

        if (!otpMatches(submitted, order.deliveryOTP)) {
            order.otpAttempts = (order.otpAttempts || 0) + 1;
            await order.save();

            // Repeated wrong codes mean the rider is guessing rather than standing
            // in front of the customer, so it becomes a fraud signal.
            if (order.otpAttempts >= OTP_MAX_ATTEMPTS) {
                await flagRider(
                    req.user.id,
                    `Invalid OTP attempts on order ${order.orderId} (${order.otpAttempts} failures)`,
                    'medium'
                );
            }

            const remaining = Math.max(0, OTP_MAX_ATTEMPTS - order.otpAttempts);
            return res.status(400).json({
                success: false,
                message: remaining > 0
                    ? `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`
                    : 'Incorrect code. This has been reported.',
                attemptsRemaining: remaining,
            });
        }

        order.otpVerified = true;
        await order.save();

        res.json({
            success: true,
            message: 'Code verified. You can now mark the order delivered.',
            data: { otpVerified: true },
        });
    } catch (error) {
        console.error('Error verifying delivery OTP:', error);
        res.status(500).json({ success: false, message: 'Failed to verify code' });
    }
});

/**
 * @swagger
 * /api/rider/orders/{id}/delivered:
 *   post:
 *     summary: Complete the delivery and write the ledger rows
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Delivered; ledger rows written }
 *       400: { description: The code has not been verified }
 */
// @route   POST /api/rider/orders/:id/delivered  @access Private/Rider
router.post('/orders/:id/delivered', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        // The OTP gate. Without this the whole handover proof is optional.
        if (!order.otpVerified) {
            return res.status(400).json({
                success: false,
                message: 'Verify the customer code before marking this delivered',
                code: 'OTP_NOT_VERIFIED',
            });
        }

        const transition = validateTransition(order, 'Delivered');
        if (!transition.ok) {
            return res.status(400).json({ success: false, message: transition.message });
        }

        const now = new Date();
        const fee = order.deliveryFee || 0;
        const isCod = order.paymentMethod === 'cod';

        order.orderStatus = 'Delivered';
        order.riderDeliveredAt = now;
        // A prepaid order owes MedZone nothing, so it is settled the moment it
        // lands. Only cash creates a debt the rider has to clear.
        order.depositStatus = isCod ? 'pending' : 'deposited';
        // The code has done its job; drop it so a stored plaintext value does not
        // outlive the handover it proved.
        order.deliveryOTP = null;
        await order.save();

        // ── Ledger. Written after the order is safely saved, and each row is
        // independent: the money facts are (a) the rider took cash, (b) the rider
        // earned a fee. Both are recorded even for a zero fee so the audit trail
        // has no gaps.
        const week = order.settlement_week_id || getSettlementWeekId(now);

        if (isCod) {
            // The full cash handed over — medicine cost plus the delivery fee the
            // customer paid at the door — not just the medicine portion. The
            // rider's own cut of the fee is a separate payout (the `delivery_fee`
            // row below), never subtracted from what they owe here.
            await RiderTransaction.create({
                rider_id: req.user.id,
                order_id: order._id,
                type: 'cod_collected',
                amount: order.totalAmount + fee,
                settlement_week_id: week,
            });
        }
        await RiderTransaction.create({
            rider_id: req.user.id,
            order_id: order._id,
            type: 'delivery_fee',
            amount: fee,
            settlement_week_id: week,
        });

        // $inc rather than read-modify-write: two deliveries completing at once
        // would otherwise each overwrite the other's total.
        await User.updateOne(
            { _id: req.user.id },
            { $inc: { totalDeliveries: 1, totalEarnings: riderCut(fee) }, $set: { riderStatus: 'online' } }
        );

        // The delivery is over, so its chats become read-only. The rows survive as
        // the record of what was said while the rider held the order.
        await closeOrderConversations(order._id);
        // And its route stops being tracked — an in-memory Map that only ever grew
        // for the app's lifetime would be the actual leak.
        clearRoute(order._id);

        emitOrderUpdate(order);
        await notifyUser({
            userId: order.customerId,
            type: 'order_delivered',
            title: 'Order delivered',
            body: `Order ${order.orderId} has been delivered. Thank you!`,
            relatedId: order._id,
        });
        await notifyBranch(order.pharmacistId, {
            type: 'order_delivered',
            title: 'Order delivered',
            body: `Order ${order.orderId} was delivered by ${req.user.name}.`,
            relatedId: order._id,
        });

        res.json({
            success: true,
            message: 'Delivery completed',
            data: {
                ...riderOrderView(order),
                earned: riderCut(fee),
                codOwed: isCod ? order.totalAmount : 0,
            },
        });
    } catch (error) {
        console.error('Error completing delivery:', error);
        res.status(500).json({ success: false, message: 'Failed to complete delivery' });
    }
});

/**
 * @swagger
 * /api/rider/orders/{id}/request-contact:
 *   post:
 *     summary: Ask the customer to share their phone number for this delivery
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: The customer has been asked }
 *       400: { description: Already granted, or the delivery is not live }
 */
// @route   POST /api/rider/orders/:id/request-contact  @access Private/Rider
//
// Only ever moves the status forward to 'requested'. A rider cannot grant
// themselves the number, and cannot re-ask after a refusal — a decline stands for
// the rest of the delivery rather than allowing repeated prompting.
router.post('/orders/:id/request-contact', protect, approvedRider, async (req, res) => {
    try {
        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (!order.riderAcceptedAt) {
            return res.status(400).json({ success: false, message: 'Accept the delivery first' });
        }
        if (order.contactShareStatus === 'granted') {
            return res.json({
                success: true,
                message: 'The customer has already shared their number',
                data: riderOrderView(order),
            });
        }
        if (order.contactShareStatus === 'declined') {
            return res.status(400).json({
                success: false,
                message: 'The customer declined to share their number for this delivery.',
                code: 'CONTACT_DECLINED',
            });
        }

        order.contactShareStatus = 'requested';
        order.contactShareAt = new Date();
        await order.save();

        emitTo(`user_${order.customerId}`, 'contact_share_request', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            riderName: req.user.name,
        });
        await notifyUser({
            userId: order.customerId,
            type: 'rider_contact_request',
            title: `${req.user.name} wants your phone number`,
            body: `Your rider has asked for your number to complete order ${order.orderId}. Open the order to allow or refuse.`,
            relatedId: order._id,
        });

        res.json({
            success: true,
            message: 'Asked the customer to share their number',
            data: riderOrderView(order),
        });
    } catch (error) {
        console.error('Error requesting customer contact:', error);
        res.status(500).json({ success: false, message: 'Failed to ask the customer' });
    }
});

/**
 * @swagger
 * /api/rider/my-reviews:
 *   get:
 *     summary: The rider's own rating, recent reviews and star distribution
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Rating summary and the last 10 reviews }
 */
// @route   GET /api/rider/my-reviews  @access Private/Rider
//
// riderOnly rather than approvedRider: a deactivated rider should still be able to
// see why their rating fell.
router.get('/my-reviews', protect, riderOnly, async (req, res) => {
    try {
        const [stats, reviews] = await Promise.all([
            riderRatingStats(req.user.id),
            RiderReview.find({ riderId: req.user.id })
                .populate('customerId', 'name')
                .populate('orderId', 'orderId')
                .sort({ createdAt: -1 })
                .limit(10),
        ]);

        res.json({
            success: true,
            ...stats,
            data: reviews.map((r) => ({
                _id: r._id,
                rating: r.rating,
                comment: r.comment,
                createdAt: r.createdAt,
                customerName: r.customerId?.name || 'A customer',
                orderIdDisplay: r.orderId?.orderId || '',
            })),
        });
    } catch (error) {
        console.error('Error fetching rider reviews:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch your reviews' });
    }
});

// ─── Return flow ───────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/rider/orders/{id}/return:
 *   post:
 *     summary: Customer refused — start a return and issue the manager a code
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Return started; the manager has the code }
 */
// @route   POST /api/rider/orders/:id/return  @access Private/Rider
router.post('/orders/:id/return', protect, approvedRider, async (req, res) => {
    try {
        const reason = (asString(req.body?.reason) || '').trim();

        const order = await findRiderOrder(req.params.id, req.user.id);
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (order.orderStatus !== 'Dispatched') {
            return res.status(400).json({
                success: false,
                message: `Only a dispatched order can be returned (this one is ${order.orderStatus})`,
            });
        }

        // Starting a return is rider-triggered and stays available for as long as
        // the order is 'Dispatched', so a replay must not hand back a fresh guess
        // budget. Only the first call of a given return opens one.
        const isNewReturn = !order.returnOTP;
        if (!isNewReturn && otpAttemptsExhausted(order.returnOtpAttempts)) {
            return res.status(429).json({
                success: false,
                message:
                    'Too many incorrect codes for this return. The pharmacy manager needs to contact support to release it.',
                code: 'OTP_LOCKED',
            });
        }

        const otp = generateOtp();
        order.returnOTP = otp;
        order.otpIssuedAt = new Date();
        order.returnRequestedAt = new Date();
        if (isNewReturn) order.returnOtpAttempts = 0;
        // The delivery code is void the moment the order turns around.
        order.deliveryOTP = null;
        order.otpVerified = false;
        await order.save();

        // The code goes to the MANAGER, who reads it out when the rider arrives —
        // the mirror image of the delivery handover.
        //
        // Addressed to the manager alone, not `pharmacy_<id>`: that room holds
        // every cashier whose parentId is this manager, and notifyBranch fans out
        // to the CEO on top. Publishing the code to the whole branch made the
        // `select: false` on Order.returnOTP pointless — the rider only has to be
        // standing next to any one of them.
        emitTo(`user_${order.pharmacistId}`, 'return_otp_generated', {
            orderId: String(order._id),
            orderIdDisplay: order.orderId,
            otp,
            riderName: req.user.name,
            reason,
        });
        // The stored notification deliberately carries no code. Notifications are
        // durable, readable from GET /api/notifications forever, and were fanned
        // out branch-wide — so the code lived in cleartext long after the return
        // closed. The manager pulls it on demand from the route below instead.
        await notifyBranch(order.pharmacistId, {
            type: 'return_otp',
            title: 'Return incoming',
            body: `${req.user.name} is returning order ${order.orderId}${reason ? `: ${reason}` : ''}. Open the order to get the handover code.`,
            relatedId: order._id,
        });

        res.json({
            success: true,
            message: 'Take the order back to the pharmacy and ask the manager for the code.',
        });
    } catch (error) {
        console.error('Error starting return:', error);
        res.status(500).json({ success: false, message: 'Failed to start return' });
    }
});

// @route   POST /api/rider/orders/:id/verify-return-otp  @access Private/Rider
router.post('/orders/:id/verify-return-otp', protect, approvedRider, otpVerifyRateLimit, async (req, res) => {
    try {
        const submitted = asString(req.body?.otp);
        if (!submitted || !/^\d{4}$/.test(submitted.trim())) {
            return res.status(400).json({ success: false, message: 'Enter the 4-digit code' });
        }

        const order = await Order.findOne({ _id: req.params.id, riderId: req.user.id })
            .select('+returnOTP');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Delivery not found' });
        }
        if (order.orderStatus === 'Returned') {
            return res.json({ success: true, message: 'Already returned' });
        }
        if (!order.returnOTP) {
            return res.status(400).json({
                success: false,
                message: 'No return has been started for this order',
            });
        }
        if (isOtpExpired(order.otpIssuedAt)) {
            return res.status(400).json({
                success: false,
                message: 'That code has expired. Ask the manager to restart the return.',
                code: 'OTP_EXPIRED',
            });
        }

        // Refuse before comparing — see the delivery route for why the counter on
        // its own was not a limit.
        if (otpAttemptsExhausted(order.returnOtpAttempts)) {
            return res.status(429).json({
                success: false,
                message:
                    'Too many incorrect codes for this return. The pharmacy manager needs to contact support to release it.',
                code: 'OTP_LOCKED',
                attemptsRemaining: 0,
            });
        }

        if (!otpMatches(submitted, order.returnOTP)) {
            order.returnOtpAttempts = (order.returnOtpAttempts || 0) + 1;
            await order.save();
            if (otpAttemptsExhausted(order.returnOtpAttempts)) {
                await flagRider(
                    req.user.id,
                    `Invalid return OTP attempts on order ${order.orderId} (${order.returnOtpAttempts} failures)`,
                    'medium'
                );
            }
            const remaining = Math.max(0, OTP_MAX_ATTEMPTS - order.returnOtpAttempts);
            return res.status(400).json({
                success: false,
                message: remaining > 0 ? `Incorrect code. ${remaining} left.` : 'Incorrect code. This has been reported.',
                attemptsRemaining: remaining,
            });
        }

        const transition = validateTransition(order, 'Returned');
        if (!transition.ok) {
            return res.status(400).json({ success: false, message: transition.message });
        }

        const now = new Date();
        order.orderStatus = 'Returned';
        order.returnedAt = now;
        order.returnOTP = null;
        order.returnRequestedAt = null;
        // Nothing was collected, so nothing is owed — this must not sit at
        // 'pending' or the deposit sweep would chase cash that never existed.
        order.depositStatus = 'deposited';
        await order.save();

        // The medicines are back in the rider's hands and now back on the shelf.
        // Same reasoning the Rejected path uses in routes/order.js.
        await restoreOrderStock(order);

        // An amount-0 audit row: this order closed owing nothing. Recorded rather
        // than omitted so a silence cannot be mistaken for a lost order.
        await RiderTransaction.create({
            rider_id: req.user.id,
            order_id: order._id,
            type: 'returned',
            amount: 0,
            settlement_week_id: order.settlement_week_id || getSettlementWeekId(now),
        });

        await User.updateOne(
            { _id: req.user.id, riderStatus: 'on-delivery' },
            { $set: { riderStatus: 'online' } }
        );

        // A return ends the delivery just as a completion does, so its chats close
        // the same way, and its route stops being tracked too.
        await closeOrderConversations(order._id);
        clearRoute(order._id);

        emitOrderUpdate(order);
        await notifyUser({
            userId: order.customerId,
            type: 'order_returned',
            title: 'Order returned',
            body: `Order ${order.orderId} was returned to the pharmacy.`,
            relatedId: order._id,
        });
        await notifyBranch(order.pharmacistId, {
            type: 'order_returned',
            title: 'Return completed',
            body: `Order ${order.orderId} is back in stock. Rider ${req.user.name} owes nothing for it.`,
            relatedId: order._id,
        });

        res.json({ success: true, message: 'Return completed', data: riderOrderView(order) });
    } catch (error) {
        console.error('Error verifying return OTP:', error);
        res.status(500).json({ success: false, message: 'Failed to verify code' });
    }
});


// ─── Payments ──────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/rider/payments:
 *   get:
 *     summary: COD owed, the running week, past settlements, and the payout account
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Payment dashboard }
 */
// @route   GET /api/rider/payments  @access Private/Rider
router.get('/payments', protect, riderOnly, async (req, res) => {
    try {
        const rider = await User.findById(req.user.id).select(
            'bankAccount jazzCash easyPaisa name'
        );

        const now = new Date();
        const thisWeek = getSettlementWeek(now);

        // The most recent closed shift is the one carrying a live deadline.
        const [lastShift, outstandingCod] = await Promise.all([
            RiderShift.findOne({ riderId: req.user.id, isActive: false })
                .sort({ shiftEnd: -1 }),
            outstandingCodForRider(req.user.id),
        ]);

        // Per-week totals from the ledger. Grouping in the database rather than in
        // JS keeps this correct once a rider has thousands of rows.
        const weekly = await RiderTransaction.aggregate([
            { $match: { rider_id: new mongoose.Types.ObjectId(String(req.user.id)) } },
            {
                $group: {
                    _id: { week: '$settlement_week_id', type: '$type' },
                    total: { $sum: '$amount' },
                    count: { $sum: 1 },
                },
            },
        ]);

        const byWeek = new Map();
        for (const row of weekly) {
            const week = row._id.week;
            if (!byWeek.has(week)) {
                byWeek.set(week, {
                    settlementWeekId: week,
                    deliveries: 0,
                    grossFees: 0,
                    codCollected: 0,
                    settlementPaid: 0,
                    returned: 0,
                });
            }
            const entry = byWeek.get(week);
            if (row._id.type === 'delivery_fee') {
                entry.grossFees = row.total;
                entry.deliveries = row.count;
            } else if (row._id.type === 'cod_collected') {
                entry.codCollected = row.total;
            } else if (row._id.type === 'settlement_paid') {
                entry.settlementPaid = row.total;
            } else if (row._id.type === 'returned') {
                entry.returned = row.count;
            }
        }

        const weeks = [...byWeek.values()]
            .map((w) => ({
                ...w,
                riderEarnings: riderCut(w.grossFees),
                medzoneCommission: medzoneCut(w.grossFees),
                // A week is paid once a settlement covers what was earned.
                status: w.settlementPaid >= riderCut(w.grossFees) && w.grossFees > 0 ? 'paid' : 'pending',
            }))
            .sort((a, b) => (a.settlementWeekId < b.settlementWeekId ? 1 : -1));

        const current = weeks.find((w) => w.settlementWeekId === thisWeek.settlementWeekId) || {
            settlementWeekId: thisWeek.settlementWeekId,
            deliveries: 0,
            grossFees: 0,
            riderEarnings: 0,
            medzoneCommission: 0,
            codCollected: 0,
            settlementPaid: 0,
            returned: 0,
            status: 'pending',
        };

        const deposits = await RiderDeposit.find({ rider_id: req.user.id })
            .sort({ deposit_date: -1 })
            .limit(50);

        // Confirmed-only, and scoped to this settlement week — reuses the exact
        // same week-id function every other ledger in this codebase stamps with,
        // rather than re-deriving Karachi day boundaries a second way.
        const depositedThisWeek = deposits
            .filter((d) => d.confirmed_by_admin && getSettlementWeekId(d.deposit_date) === thisWeek.settlementWeekId)
            .reduce((sum, d) => sum + (d.amount || 0), 0);

        res.json({
            success: true,
            data: {
                today: {
                    codOwed: outstandingCod,
                    depositDeadline: lastShift?.depositDeadline || null,
                    depositStatus: lastShift?.depositStatus || 'none',
                    // Negative once past due; the UI shows "overdue" rather than a
                    // countdown. Computed server-side so a wrong device clock
                    // cannot make a rider think they have time left.
                    minutesRemaining: lastShift?.depositDeadline
                        ? Math.round((new Date(lastShift.depositDeadline) - now) / 60000)
                        : null,
                    isOverdue: lastShift?.depositDeadline
                        ? now > new Date(lastShift.depositDeadline) && lastShift.depositStatus !== 'deposited'
                        : false,
                    codCap: COD_CAP,
                    capReached: outstandingCod >= COD_CAP,
                },
                currentWeek: {
                    ...current,
                    weekStart: thisWeek.weekStart,
                    weekEnd: thisWeek.weekEnd,
                    nextSettlementDate: thisWeek.settlementDay,
                    depositedThisWeek,
                },
                pastSettlements: weeks.filter((w) => w.settlementWeekId !== thisWeek.settlementWeekId),
                deposits,
                payoutAccount: {
                    bankAccount: rider?.bankAccount || '',
                    jazzCash: rider?.jazzCash || '',
                    easyPaisa: rider?.easyPaisa || '',
                },
                // Where the rider actually sends the cash. Read from env so the
                // real account details are not committed to the repository.
                adminAccounts: {
                    bank: process.env.MEDZONE_BANK_ACCOUNT || 'MedZone — contact admin for bank details',
                    jazzCash: process.env.MEDZONE_JAZZCASH || '',
                    easyPaisa: process.env.MEDZONE_EASYPAISA || '',
                },
                shares: { rider: RIDER_SHARE, medzone: MEDZONE_SHARE },
            },
        });
    } catch (error) {
        console.error('Error fetching rider payments:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch payments' });
    }
});

/**
 * @swagger
 * /api/rider/deposits:
 *   post:
 *     summary: Declare a COD deposit for admin confirmation
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               amount: { type: number }
 *               payment_method: { type: string, enum: [bank, jazzcash, easypaisa] }
 *               transaction_reference: { type: string }
 *     responses:
 *       201: { description: Deposit recorded, pending admin confirmation }
 */
// @route   POST /api/rider/deposits  @access Private/Rider
router.post('/deposits', protect, riderOnly, async (req, res) => {
    try {
        if (!areStrings(req.body, ['payment_method', 'transaction_reference'])) {
            return res.status(400).json({ success: false, message: 'Invalid field values' });
        }

        const amount = Number(req.body?.amount);
        const method = asString(req.body?.payment_method);
        const reference = (asString(req.body?.transaction_reference) || '').trim();

        if (!Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ success: false, message: 'Enter the amount you deposited' });
        }
        if (!['bank', 'jazzcash', 'easypaisa'].includes(method)) {
            return res.status(400).json({
                success: false,
                message: 'Payment method must be bank, jazzcash, or easypaisa',
            });
        }
        if (!reference) {
            return res.status(400).json({
                success: false,
                message: 'A transaction reference is required so the admin can verify the transfer',
            });
        }

        const deposit = await RiderDeposit.create({
            rider_id: req.user.id,
            amount,
            payment_method: method,
            transaction_reference: reference,
            deposit_date: new Date(),
            // Deliberately false: the rider is claiming a payment, not proving one.
            // An admin checks the reference against the receiving account.
            confirmed_by_admin: false,
        });

        // Admins are told there is something to check. Without this the deposit
        // sits unconfirmed and the rider gets escalated for cash they did send.
        const admins = await User.find({ role: 'admin' }).select('_id');
        for (const admin of admins) {
            await notifyUser({
                userId: admin._id,
                type: 'general',
                title: 'Rider deposit to confirm',
                body: `${req.user.name} declared Rs ${amount} via ${method} (ref ${reference}).`,
                relatedId: deposit._id,
            });
        }

        res.status(201).json({
            success: true,
            message: 'Deposit recorded. An admin will confirm it shortly.',
            data: deposit,
        });
    } catch (error) {
        console.error('Error recording rider deposit:', error);
        res.status(500).json({ success: false, message: 'Failed to record deposit' });
    }
});

/**
 * @swagger
 * /api/rider/payout-account:
 *   put:
 *     summary: Update where earnings are paid
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Payout account updated }
 */
// @route   PUT /api/rider/payout-account  @access Private/Rider
router.put('/payout-account', protect, riderOnly, async (req, res) => {
    try {
        const fields = ['bankAccount', 'jazzCash', 'easyPaisa'];
        if (!areStrings(req.body, fields)) {
            return res.status(400).json({ success: false, message: 'Invalid field values' });
        }

        const bankAccount = (asString(req.body.bankAccount) || '').trim();
        const jazzCash = normalisePhone(asString(req.body.jazzCash));
        const easyPaisa = normalisePhone(asString(req.body.easyPaisa));

        // Same rule as signup: clearing every payout method would leave no way to
        // pay the rider what they have already earned.
        if (!bankAccount && !jazzCash && !easyPaisa) {
            return res.status(400).json({
                success: false,
                message: 'Keep at least one payout method: bank account, JazzCash, or EasyPaisa',
            });
        }
        for (const [label, value] of [['JazzCash', jazzCash], ['EasyPaisa', easyPaisa]]) {
            if (value && !PHONE_REGEX.test(value)) {
                return res.status(400).json({
                    success: false,
                    message: `Enter a valid Pakistan number for ${label} (03XXXXXXXXX)`,
                });
            }
        }

        await User.updateOne(
            { _id: req.user.id },
            { $set: { bankAccount, jazzCash, easyPaisa } }
        );

        res.json({
            success: true,
            message: 'Payout account updated',
            data: { bankAccount, jazzCash, easyPaisa },
        });
    } catch (error) {
        console.error('Error updating payout account:', error);
        res.status(500).json({ success: false, message: 'Failed to update payout account' });
    }
});

// ─── Support ───────────────────────────────────────────────────────────────

/**
 * @swagger
 * /api/rider/support/report:
 *   post:
 *     summary: Report a problem with a delivery
 *     tags: [Rider]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Report sent to the admin team }
 */
// @route   POST /api/rider/support/report  @access Private/Rider
router.post('/support/report', protect, riderOnly, async (req, res) => {
    try {
        if (!areStrings(req.body, ['orderId', 'issue'])) {
            return res.status(400).json({ success: false, message: 'Invalid field values' });
        }

        const issue = (asString(req.body.issue) || '').trim();
        const orderRef = asString(req.body.orderId);

        if (issue.length < 10) {
            return res.status(400).json({
                success: false,
                message: 'Describe the issue in at least 10 characters so it can be acted on',
            });
        }

        // Scoped to the rider's own orders, so a report cannot be filed against
        // someone else's delivery.
        let order = null;
        if (orderRef) {
            order = await Order.findOne({ _id: orderRef, riderId: req.user.id }).select('orderId');
            if (!order) {
                return res.status(404).json({
                    success: false,
                    message: 'That order is not one of your deliveries',
                });
            }
        }

        const admins = await User.find({ role: 'admin' }).select('_id');
        if (admins.length === 0) {
            return res.status(503).json({
                success: false,
                message: 'No admin is available to receive reports right now',
            });
        }
        for (const admin of admins) {
            await notifyUser({
                userId: admin._id,
                type: 'rider_issue_reported',
                title: `Rider issue${order ? ` — order ${order.orderId}` : ''}`,
                body: `${req.user.name}: ${issue}`,
                relatedId: order?._id || req.user.id,
            });
        }

        res.status(201).json({ success: true, message: 'Report sent. An admin will be in touch.' });
    } catch (error) {
        console.error('Error filing rider report:', error);
        res.status(500).json({ success: false, message: 'Failed to send report' });
    }
});

export default router;

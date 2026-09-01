import mongoose from 'mongoose';
import { getSettlementWeekId } from '../utils/settlementWeek.js';
import { DELIVERY_FEE } from '../utils/riderPay.js';

const orderSchema = new mongoose.Schema({
    orderId: {
        type: String,
        unique: true,
    },
    customerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: function () {
            return this.orderType !== 'walkin';
        },
    },
    customerName: {
        type: String,
        required: function () {
            return this.orderType !== 'walkin';
        },
    },
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    // Deprecated — retained only so orders created before the items/prescription
    // rework (below) continue to read correctly. New orders never populate this;
    // use the frontend's getOrderItems(order) helper to read either shape.
    medicines: [{
        medicineId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Medicine',
            required: true,
        },
        name: String,
        quantity: {
            type: Number,
            required: true,
            min: 1,
        },
        price: {
            type: Number,
            required: true,
        },
    }],
    items: [{
        medicineId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Medicine',
            required: true,
        },
        name: String,
        quantity: {
            type: Number,
            required: true,
            min: 1,
        },
        unitPrice: {
            type: Number,
            required: true,
        },
        totalPrice: {
            type: Number,
            required: true,
        },
        requiresPrescription: {
            type: Boolean,
            default: false,
        },
    }],
    prescriptionUrl: {
        type: String,
        default: '',
    },
    hasPrescription: {
        type: Boolean,
        default: false,
    },
    totalAmount: {
        type: Number,
        required: true,
        min: 0,
    },
    paymentStatus: {
        type: String,
        enum: ['Paid', 'COD', 'Pending'],
        default: 'Pending',
    },
    paymentMethod: {
        type: String,
        enum: ['online', 'cod', 'cash', 'card'],
        default: 'online',
    },
    orderType: {
        type: String,
        enum: ['online', 'walkin', 'pickup'],
        default: 'online',
    },
    soldBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    }, // cashier who processed walk-in sale
    assignedTo: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    }, // cashier assigned to pack online order
    branchId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    }, // manager/pharmacist._id (the branch)
    stripeSessionId: {
        type: String,
        default: '',
    },
    paidAt: {
        type: Date,
    },
    orderStatus: {
        type: String,
        // 'ready_for_pickup' and 'picked_up' are the pickup flow's tail — they
        // replace 'Ready' → 'Dispatched' → 'Delivered' for orderType 'pickup'.
        enum: ['Pending', 'Confirmed', 'Assigned', 'Preparing', 'Ready', 'Dispatched', 'Delivered', 'Rejected', 'Returned', 'ready_for_pickup', 'picked_up'],
        default: 'Pending',
    },
    deliveryAddress: {
        street: String,
        city: String,
        state: String,
        zipCode: String,
    },
    // A resolved point for the delivery address, filled in lazily by whichever
    // happens first: the customer's own browser position (Live Tracking page),
    // or a server-side geocode of deliveryAddress when a route is needed before
    // that. `source` records which, and 'customer_gps' is never downgraded back
    // to a geocode once set — see utils/geo.js resolveOrderEndpoints.
    deliveryCoords: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        source: {
            type: String,
            enum: ['customer_gps', 'geocode', 'approx'],
            default: null,
        },
    },
    // Snapshot of the pharmacy's counter address, taken at order creation for
    // pickup orders only. Stored rather than joined so a later branch rename or
    // address edit doesn't rewrite where a past order was actually collected.
    pickupAddress: {
        type: String,
        default: '',
    },
    contactNumber: String,

    // ─── Rider delivery ─────────────────────────────────────────────────────
    riderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    },
    // Four-digit codes read out at handover, proving the rider physically
    // reached the other party: the customer for a delivery, the pharmacy manager
    // for a return. Null until that stage is reached.
    //
    // `select: false` is load-bearing, not tidiness. Without it these come back
    // from every Order.find(), including the rider's own delivery list — so the
    // rider could read the code they are supposed to obtain from the customer and
    // the whole proof-of-handover mechanism would be theatre. Only two callers
    // may project these back: the customer reading their own order, and the
    // manager's return-OTP notification.
    deliveryOTP: {
        type: String,
        default: null,
        select: false,
    },
    returnOTP: {
        type: String,
        default: null,
        select: false,
    },
    // When deliveryOTP was issued — drives the 15-minute TTL in utils/otp.js.
    otpIssuedAt: {
        type: Date,
    },
    otpVerified: {
        type: Boolean,
        default: false,
    },
    // Wrong guesses so far. Three failures raise a fraud flag on the rider, so
    // this has to persist across requests rather than live in memory.
    otpAttempts: {
        type: Number,
        default: 0,
    },
    // ─── Customer phone consent ─────────────────────────────────────────────
    // The rider is shown a masked contactNumber until the customer agrees to
    // share it (utils/riderPay.js REVEAL_PHONE_WITHOUT_CONSENT overrides this).
    // Per-order rather than per-account: consenting to today's rider finding the
    // door is not consenting to every future rider holding the number.
    contactShareStatus: {
        type: String,
        enum: ['none', 'requested', 'granted', 'declined'],
        default: 'none',
    },
    contactShareAt: {
        type: Date,
    },
    // Whether the COD cash for this order has made it back to MedZone.
    depositStatus: {
        type: String,
        enum: ['pending', 'deposited', 'late', 'fraud'],
        default: 'pending',
    },
    // The Saturday→Thursday cycle this order settles in, e.g. '2026-W35'.
    //
    // Stamped once by the pre-save hook below and `immutable` thereafter: if this
    // could change, editing an old order would move its money into a week that
    // had already been paid out, and every past settlement statement would stop
    // reconciling. See utils/settlementWeek.js.
    settlement_week_id: {
        type: String,
        immutable: true,
    },
    // What this delivery pays the rider, stamped at creation by the hook below.
    // Flat per delivery (see utils/riderPay.js); 0 for pickup and walk-in orders,
    // and 0 on every order that predates the rider system.
    deliveryFee: {
        type: Number,
        default: 0,
    },
    // A rider has 30 seconds to accept an offer. The deadline is stored rather
    // than held in a timer so it survives a restart — the accept endpoint and the
    // reclaim sweep both just compare against the clock.
    riderOfferExpiresAt: {
        type: Date,
    },
    riderAssignedAt: {
        type: Date,
    },
    riderAcceptedAt: {
        type: Date,
    },
    riderPickedUpAt: {
        type: Date,
    },
    // Where the rider said they were when they pressed "Arrived at Customer".
    // Recorded for audit rather than enforced: rider position is simulated and
    // the order has no delivery coordinates to measure against, so a distance
    // gate here would only be checking fake data against a missing address.
    riderArrivedAt: {
        type: Date,
    },
    riderArrivedCoords: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
    },
    riderDeliveredAt: {
        type: Date,
    },
    returnedAt: {
        type: Date,
    },
}, {
    timestamps: true,
});

// Generate unique order ID and stamp the settlement cycle before saving.
//
// The settlement stamp lives here rather than in the routes because there are
// three separate Order.create() call sites (routes/order.js, routes/cashier.js,
// routes/payments.js) and an untagged order would be invisible to every weekly
// statement. A schema hook covers all three, plus any added later, and cannot be
// forgotten.
orderSchema.pre('save', async function (next) {
    if (!this.orderId) {
        const count = await mongoose.model('Order').countDocuments();
        this.orderId = `ORD${Date.now()}${count + 1}`;
    }

    // Assigned only when unset. `createdAt` is undefined on a brand-new document
    // (timestamps are applied after this hook), so fall back to now.
    if (!this.settlement_week_id) {
        this.settlement_week_id = getSettlementWeekId(this.createdAt || new Date());
    }

    // Stamp what the delivery pays, once, at creation. Only genuine deliveries
    // earn a fee: a pickup is collected by the customer and a walk-in never
    // leaves the counter, so both stay at 0. Stamped rather than read live from
    // the constant so a later rate change cannot silently restate what an
    // already-settled week paid out.
    if (this.isNew && this.orderType === 'online' && !this.deliveryFee) {
        this.deliveryFee = DELIVERY_FEE;
    }

    next();
});

// Indexes for faster queries
orderSchema.index({ pharmacistId: 1 });
orderSchema.index({ customerId: 1 });
orderSchema.index({ orderStatus: 1 });
// Drives the rider's outstanding-cash card and the weekly settlement sweep.
orderSchema.index({ riderId: 1, depositStatus: 1 });
// "Does this rider hold a live order?" — asked by every chat permission check and
// by the rider-contacts directory, which the client polls every 60 seconds. The
// depositStatus index above cannot serve it.
orderSchema.index({ riderId: 1, orderStatus: 1 });
orderSchema.index({ settlement_week_id: 1 });

const Order = mongoose.model('Order', orderSchema);

export default Order;

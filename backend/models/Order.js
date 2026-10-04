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
        // Floors match `totalAmount` above. The routes recompute both from the
        // Medicine document rather than trusting the body, so this is a backstop
        // against a future writer, not the primary defence.
        unitPrice: {
            type: Number,
            required: true,
            min: 0,
        },
        totalPrice: {
            type: Number,
            required: true,
            min: 0,
        },
        requiresPrescription: {
            type: Boolean,
            default: false,
        },
        // Snapshot of Medicine.isControlledDrug at sale time — lets the
        // receipt's "[CONTROLLED — CNIC LOGGED]" tag (Batch A reserves the
        // hook; Batch D wires up the actual logging) key off the specific
        // line once order.controlledDrugLogged exists, rather than lighting
        // up every line just because the order contains a controlled item
        // somewhere.
        isControlledDrug: {
            type: Boolean,
            default: false,
        },
        // ─── Batch A — Loose + Strip breakdown ───────────────────────────
        // Additive and both default 0, so every order created before this
        // batch keeps reading correctly: `quantity`/`unitPrice` above are
        // untouched and remain what the storefront/online-order path (which
        // this batch does not change) always used. Populated only by the
        // in-person POS sale (routes/cashier.js /sale); the receipt's line
        // renderer falls back to plain `quantity` when both are 0, which is
        // exactly what an old order or a non-strip-sellable item's line
        // (bottle/vial — see Medicine.sellableLoose) naturally is.
        stripQty: {
            type: Number,
            default: 0,
            min: 0,
        },
        looseQty: {
            type: Number,
            default: 0,
            min: 0,
        },

        // ─── Batch F2 — what the cashier actually rang up ─────────────────
        // A cart line can now mix any of a medicine's own selling units (e.g.
        // 2 Strip + 3 Tablet, or a single Box) rather than only strip+loose.
        // `quantity` above stays the blended total in base units (unchanged
        // meaning, so every existing reader keeps working); this is the
        // receipt-legible breakdown of what was actually picked.
        // stripQty/looseQty above are still populated too, DERIVED from this
        // total — so an old receipt renderer that only knows strip/loose
        // still shows a sensible split even for a line sold by the Box.
        unitsSold: [{
            _id: false,
            unitName: String,
            quantity: { type: Number, min: 0 },
        }],
        // Units of this line the cashier could not find when packing the order.
        // `quantity` above is the quantity actually fulfilled; this records how
        // many were ordered but missing, so the receipt can say so.
        shortfallQty: {
            type: Number,
            default: 0,
            min: 0,
        },

        // ─── Batch B2 — cost of goods sold, snapshotted at sale time ──────
        // Which physical lots this line drew from, and what they cost, frozen
        // at the moment of sale. NOT a join to MedicineBatch at report time:
        // Batch D changes which lot a future sale consumes (FEFO), and a
        // report that re-derived cost from live lot data would silently
        // restate every past sale under a rule that was never applied to it.
        //
        // `costAtSale` on each entry is the PER-UNIT landed cost of that lot;
        // `cogs` below is the line's rollup (sum of quantity x its own cost).
        //
        // Written by routes/cashier.js /sale via utils/batchConsumption.js.
        // Absent on every order created before this batch, and on every
        // storefront/online order (that path is out of scope here) — which is
        // exactly what costKnown:false represents.
        batchConsumption: [{
            medicineBatchId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'MedicineBatch',
            },
            quantityConsumed: { type: Number, default: 0, min: 0 },
            costAtSale: { type: Number, default: 0, min: 0 },
        }],
        cogs: {
            type: Number,
            default: 0,
            min: 0,
        },
        // False means "we genuinely do not know what this cost" — stock that
        // predates purchase-order tracking, or a snapshot still sitting in the
        // PendingCostSnapshot retry queue. The profit report must surface this
        // line's revenue under `unknownCostRevenue` rather than treat cogs 0
        // as 100% margin. Defaulting to false is what makes every pre-existing
        // order read correctly with no migration.
        costKnown: {
            type: Boolean,
            default: false,
        },

        // ─── Batch D — FEFO ───────────────────────────────────────────────
        // True when the cashier picked a lot by hand instead of taking the
        // earliest-expiry default. Worth recording on its own: a pattern of
        // overrides is how you find out that FEFO is being worked around,
        // which is a stock-rotation problem the register would otherwise hide.
        fefoOverridden: {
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
    // What the customer actually pays / paid — net of any discount below.
    // Unchanged in meaning for every order that carries no discount, which is
    // every order created before this field's siblings existed, so the shift
    // totals, branch revenue and CEO dashboards that sum this keep working
    // untouched. On a discounted walk-in it is the money that came in, which
    // is what those reports should show.
    totalAmount: {
        type: Number,
        required: true,
        min: 0,
    },

    // ─── POS discount (cashier-applied, percentage only) ─────────────────────
    // All three are additive with a 0 default, so no migration: an order
    // written before this existed reads as subtotal 0 / no discount, and the
    // receipt falls back to summing its own line items for the subtotal.
    //
    // Both the percentage and the resulting rupee amount are stored. The
    // amount alone would leave "was this 10% of 550 or a flat 55?"
    // unanswerable on a reprint, and the percentage alone would silently
    // restate an old receipt if a price were ever corrected afterwards.
    //
    // routes/cashier.js /sale is the only writer: it recomputes discountAmount
    // from its own server-side subtotal and never trusts a client figure.
    subtotal: {
        type: Number,
        default: 0,
        min: 0,
    },
    discountPercent: {
        type: Number,
        default: 0,
        min: 0,
        max: 100,
    },
    discountAmount: {
        type: Number,
        default: 0,
        min: 0,
    },

    // ─── Batch D — controlled drug register ──────────────────────────────────
    // Set true when this sale produced ControlledDrugLog rows. This is the
    // exact field the Batch A receipt already checks
    // (`item.isControlledDrug && order.controlledDrugLogged`) to print the
    // "[CONTROLLED — CNIC LOGGED]" tag — the hook was reserved there and is
    // wired up here. Defaults false, so every pre-existing order reads
    // correctly with no migration.
    controlledDrugLogged: {
        type: Boolean,
        default: false,
    },

    // ─── Batch E1 — credit sale (udhaar / khata) ─────────────────────────────
    // All additive with safe defaults, so every pre-existing order reads
    // correctly with no migration.
    isCreditSale: { type: Boolean, default: false },

    // The credit customer this was sold to.
    //
    // NOT the `customerId` field near the top of this schema: that one refs
    // 'User' and identifies the logged-in storefront customer on an online
    // order. A credit customer is a Customer document — a different collection
    // entirely — so it gets its own field. Overloading one field across two
    // collections would make .populate() return null on exactly half the rows.
    creditCustomerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Customer',
        default: null,
    },

    // Only set when the sale went past the customer's credit limit and a
    // manager authorised it anyway.
    creditOverrideId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'CreditOverrideLog',
        default: null,
    },
    overriddenBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
    },
    paymentStatus: {
        type: String,
        enum: ['Paid', 'COD', 'Pending'],
        default: 'Pending',
    },
    // Set when the cashier packed less than was ordered. `amount` has already been
    // taken off totalAmount; `refundDue` is true when the customer had paid in
    // advance, so that money is now owed back. No refund is issued automatically —
    // the manager is notified and settles it.
    shortfall: {
        amount: { type: Number, default: 0, min: 0 },
        items: [{
            _id: false,
            medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine' },
            name: String,
            quantity: Number,
            value: Number,
        }],
        refundDue: { type: Boolean, default: false },
        recordedAt: Date,
        recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
    paymentMethod: {
        type: String,
        // 'credit' is a walk-in sold on the customer's khata (udhaar) — the
        // goods leave, the money does not. Always paired with
        // paymentStatus 'Pending' and isCreditSale true below.
        enum: ['online', 'cod', 'cash', 'card', 'credit'],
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
        // 'available_for_pickup' (Batch H1) is the broadcast window between 'Ready'
        // and a rider claiming the order — see utils/dispatch.js.
        enum: ['Pending', 'Confirmed', 'Assigned', 'Preparing', 'Ready', 'available_for_pickup', 'Dispatched', 'Delivered', 'Rejected', 'Returned', 'ready_for_pickup', 'picked_up'],
        default: 'Pending',
    },
    // When the rider broadcast opened. Persisted so a manager's dashboard can tell
    // a stuck broadcast (older than the escalation window) from a fresh one even
    // after a server restart has dropped the in-memory timers.
    dispatchStartedAt: {
        type: Date,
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
    // may project these back: the customer reading their own order
    // (GET /api/orders/user/my), and the owning manager reading a return in
    // progress (GET /api/orders/:id/return-code). The return code used to be
    // delivered by writing it into a branch-wide notification instead, which put
    // it in cleartext in front of every cashier and the CEO, permanently.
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
    // Wrong guesses so far against the DELIVERY code. Three failures raise a
    // fraud flag on the rider and refuse further guesses, so this has to persist
    // across requests rather than live in memory.
    //
    // Only the customer's own resend (routes/order.js) clears it. The rider's
    // arrived-customer route deliberately does not: it is rider-triggered and
    // repeatable, so resetting there handed the rider an unlimited guess budget.
    otpAttempts: {
        type: Number,
        default: 0,
    },
    // When the rider started a return. Non-sensitive (unlike returnOTP, which is
    // select:false), so the manager's board can show a "return incoming" banner
    // and offer to fetch the handover code on demand — the code itself no longer
    // travels in a durable notification.
    returnRequestedAt: {
        type: Date,
        default: null,
    },
    // The return flow's budget is tracked separately from the delivery one.
    // Sharing a single counter meant starting a return reset a rider who had
    // already burnt their delivery attempts, and that a rider could re-call the
    // return route to restore the budget for the return code itself.
    returnOtpAttempts: {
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
        // Derived from the document's own ObjectId rather than from a
        // countDocuments(). The count was both racy and slow: two orders created
        // in the same millisecond read the same count and produced an identical
        // id, which the `unique` index then rejected with E11000 — after stock
        // had already been deducted and, on the Stripe path, after a checkout
        // session existed. It was also an unfiltered O(n) count on every single
        // order creation. The ObjectId's tail is unique by construction.
        this.orderId = `ORD${Date.now()}${this._id.toString().slice(-6).toUpperCase()}`;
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

// Looked up by the Stripe webhook on every checkout.completed / .expired event,
// and by the payment-status poll — an unindexed scan on a payment-critical path.
orderSchema.index({ stripeSessionId: 1 });

// The cashier's own queue (routes/cashier.js my-orders, my-stats) and the
// walk-in sales history behind the CEO and employee reports.
orderSchema.index({ assignedTo: 1 });
orderSchema.index({ soldBy: 1 });

// Every CEO revenue aggregate groups by branch.
orderSchema.index({ branchId: 1 });

// The weekly pharmacy settlement aggregate.
orderSchema.index({ pharmacistId: 1, settlement_week_id: 1 });

// server.js resolves a prescription download by its stored URL before checking
// authorisation, so this runs on every guarded file request.
orderSchema.index({ prescriptionUrl: 1 });

const Order = mongoose.model('Order', orderSchema);

export default Order;

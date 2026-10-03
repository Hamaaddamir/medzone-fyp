import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Please provide a name'],
            trim: true,
        },
        email: {
            type: String,
            required: [true, 'Please provide an email'],
            unique: true,
            lowercase: true,
            trim: true,
            match: [
                /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/,
                'Please provide a valid email',
            ],
        },
        password: {
            type: String,
            required: [true, 'Please provide a password'],
            minlength: [6, 'Password must be at least 6 characters'],
            select: false, // Don't return password by default
        },
        role: {
            type: String,
            enum: ['user', 'pharmacist', 'admin', 'ceo', 'cashier', 'rider'],
            default: 'user',
        },
        isApproved: {
            type: Boolean,
            default: function () {
                // Auto-approve users and admins, pharmacists need manual approval
                return this.role === 'user' || this.role === 'admin';
            },
        },
        pharmacyName: {
            type: String,
            required: function () {
                return this.role === 'pharmacist';
            },
        },
        licenseNumber: {
            type: String,
            required: function () {
                return this.role === 'pharmacist';
            },
        },
        // Required for independent pharmacies that sign themselves up, but NOT
        // for branch managers (role 'pharmacist' WITH a parentId). A manager is
        // created by an admin from a CEO's branch request, and that request has
        // no CNIC field at all — so demanding one here made every branch
        // approval fail Mongoose validation. Self-signup is unaffected:
        // routes/auth.js still rejects a missing cnic/address with its own 400,
        // and those users never carry a parentId.
        cnic: {
            type: String,
            required: function () {
                return this.role === 'pharmacist' && !this.parentId;
            },
        },
        address: {
            type: String,
            required: function () {
                return this.role === 'pharmacist' && !this.parentId;
            },
        },
        // Verification documents uploaded during signup.
        //
        // Shared by pharmacists and riders rather than split into two subdocs:
        // `license`, `cnicFront` and `cnicBack` mean the same thing for both, and
        // reusing them means the guarded /uploads/documents/:filename route in
        // server.js, the admin document viewer and mediaUrl() all keep working
        // with no per-role branching. The rider-only fields are marked below.
        documents: {
            license: { type: String, default: null },
            cnicFront: { type: String, default: null },
            cnicBack: { type: String, default: null },
            pharmacyPhoto: { type: String, default: null },
            degree: { type: String, default: null },
            // Rider-only.
            bikeRegistration: { type: String, default: null },
            guarantorCnic: { type: String, default: null },
            riderPhoto: { type: String, default: null },
        },
        // Pharmacy storefront profile and cover photos
        profilePhoto: {
            type: String,
            default: null,
        },
        coverPhoto: {
            type: String,
            default: null,
        },
        // Reason provided by admin when rejecting a pharmacist application
        rejectionReason: {
            type: String,
            default: '',
        },
        // ─── Admin enforcement: warning → suspension → permanent ban ────────
        // Applies to approved pharmacies (pharmacist / ceo) and, since the rider
        // review system, to riders' SERVICE QUALITY. Riders' cash-handling record
        // stays in the separate `fraudFlags` array below — see the note there.
        // A ban overrides a suspension; neither ever changes isApproved.
        warnings: [{
            reason: {
                type: String,
                required: true,
            },
            severity: {
                type: String,
                enum: ['low', 'medium', 'high'],
                default: 'low',
            },
            issuedAt: {
                type: Date,
                default: Date.now,
            },
            issuedBy: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        }],
        isSuspended: {
            type: Boolean,
            default: false,
        },
        suspendedAt: {
            type: Date,
        },
        suspensionReason: {
            type: String,
            default: '',
        },
        // When set, the suspension is time-limited and the 10-minute sweep in
        // utils/depositChecker.js lifts it once this passes. Left unset by the
        // admin routes, which suspend indefinitely until a human unsuspends —
        // only the automated rating policy issues a timed one.
        suspendedUntil: {
            type: Date,
        },
        isBanned: {
            type: Boolean,
            default: false,
        },
        bannedAt: {
            type: Date,
        },
        banReason: {
            type: String,
            default: '',
        },
        // ─── Document resubmission (pending pharmacist / ceo signups) ───────
        // Set by an admin who wants better documents before approving. The
        // account stays isApproved:false throughout.
        resubmitRequired: {
            type: Boolean,
            default: false,
        },
        resubmitNotes: {
            type: String,
            default: '',
        },
        // ─── Bulk Import (Batch G2) ──────────────────────────────────────────
        // The "Starting fresh? Import your inventory" banner on Medicines.jsx
        // is one-time-dismissible, not conditional on medicine count alone —
        // a pharmacist who dismisses it while still under 5 medicines must
        // not see it come back on their next visit.
        importNudgeDismissed: {
            type: Boolean,
            default: false,
        },
        resubmitRequestedAt: {
            type: Date,
        },
        phone: {
            type: String,
            default: '',
        },
        latitude: {
            type: Number,
            default: null,
        },
        longitude: {
            type: Number,
            default: null,
        },
        // Opening / closing hours for pharmacists
        openingTime: {
            type: String,
            default: '9:00 AM',
        },
        closingTime: {
            type: String,
            default: '11:00 PM',
        },
        // Subscription fields for pharmacists/CEOs. subscriptionPlan is the plan
        // TYPE (monthly/yearly billing period) — kept distinct from
        // subscriptionStatus below, which is the lifecycle state that
        // middleware/subscriptionGate.js actually gates paid features on.
        subscriptionPlan: {
            type: String,
            enum: ['free', 'monthly', 'yearly'],
            default: 'free',
        },
        subscriptionStatus: {
            type: String,
            enum: ['none', 'pending', 'active', 'past_due', 'cancelled'],
            default: 'none',
        },
        subscriptionId: {
            type: String,
            default: '',
        },
        subscriptionExpiry: {
            type: Date,
        },
        stripeCustomerId: {
            type: String,
            default: '',
        },
        isSubscribed: {
            type: Boolean,
            default: false,
        },
        subscriptionStartDate: {
            type: Date,
        },
        subscriptionEndDate: {
            type: Date,
        },
        paymentHistory: [
            {
                amount: {
                    type: Number,
                    required: true,
                },
                plan: {
                    type: String,
                    enum: ['monthly', 'yearly'],
                    required: true,
                },
                status: {
                    type: String,
                    enum: ['pending', 'completed', 'failed'],
                    default: 'pending',
                },
                paymentDate: {
                    type: Date,
                    default: Date.now,
                },
                transactionId: String,
            },
        ],
        // Multi-role pharmacy management fields
        businessScale: {
            type: String,
            enum: ['small', 'large'],
        }, // set at signup
        parentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
        }, // Cashier → Manager(pharmacist)._id, Manager → CEO._id
        isActive: {
            type: Boolean,
            // A cashier is active the moment their manager creates them, so this
            // has to stay true by default for every existing role. A rider is the
            // exception: they self-register and must not be dispatchable until an
            // admin approves them, so they start inactive and /approve turns this on.
            default: function () {
                return this.role !== 'rider';
            },
        }, // manager can deactivate a cashier
        branchName: {
            type: String,
        }, // e.g. "D-Watson Gulberg Branch"

        // ─── Rider fields (role: 'rider') ───────────────────────────────────
        // Personal details reuse `name`, `email`, `password`, `phone` and
        // `address` above; documents live in the shared `documents` subdoc.

        // Riders handle other people's cash, so a guarantor is required at signup.
        guarantorPhone: {
            type: String,
            default: '',
        },
        // Payout destinations. At least one is required at signup — enforced in
        // routes/rider.js rather than here, because "one of these three" is not
        // expressible as a per-field `required`.
        bankAccount: {
            type: String,
            default: '',
        },
        jazzCash: {
            type: String,
            default: '',
        },
        easyPaisa: {
            type: String,
            default: '',
        },
        vehicleType: {
            type: String,
            enum: ['bike', 'scooter', 'car'],
        },
        zone: {
            type: String,
            default: '',
        }, // delivery area, e.g. 'DHA', 'Gulberg', 'Model Town'
        riderStatus: {
            type: String,
            enum: ['offline', 'online', 'on-delivery'],
            default: 'offline',
        },
        // Deliberately separate from `warnings` above. A fraud flag is about cash
        // handling — an unremitted COD deposit, a suspicious return — and feeds
        // the rider's risk profile, whereas `warnings` is generic account
        // enforcement and, for a rider, service quality. Merging them would make
        // "how many times has this rider been caught short on cash?" unanswerable,
        // and would let three bad reviews trip the 3-flag automatic ban.
        fraudFlags: [{
            reason: {
                type: String,
                required: true,
            },
            severity: {
                type: String,
                // 'critical' is reserved for a police case — the only flag a human
                // admin raises knowing it will also count toward the automatic ban.
                enum: ['low', 'medium', 'high', 'critical'],
                default: 'low',
            },
            issuedAt: {
                type: Date,
                default: Date.now,
            },
            issuedBy: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
            },
        }],
        // A cache of the RiderReview aggregate, not an independent counter. Both
        // fields are recomputed from scratch by utils/riderRating.js on every
        // review write or deletion, so an admin removing a bogus review restores
        // the average exactly — which an incremental running total cannot do.
        rating: {
            type: Number,
            default: 0,
            min: 0,
            max: 5,
        },
        totalReviews: {
            type: Number,
            default: 0,
        },
        // When the automated low-rating policy last warned this rider. Enforces
        // the cooldown that stops one bad stretch from producing a warning per
        // review — three of which would suspend them within minutes.
        ratingWarnedAt: {
            type: Date,
        },
        totalDeliveries: {
            type: Number,
            default: 0,
        },
        totalEarnings: {
            type: Number,
            default: 0,
        },
    },
    {
        timestamps: true,
    }
);

// Fast lookup for cashiers by their manager/branch (parentId, role)
userSchema.index({ parentId: 1, role: 1 });

// Drives the admin Riders list, which always filters by role and usually by zone.
// NOTE: `phone` deliberately has NO unique index. Every pre-existing user row has
// phone: '' (the schema default), so building one would fail instantly on
// duplicates. Rider phone uniqueness is enforced in routes/rider.js, scoped to
// role: 'rider'.
userSchema.index({ role: 1, zone: 1 });

// Every subscription webhook (invoice.*, customer.subscription.*) resolves the
// user by their Stripe customer id first.
userSchema.index({ stripeCustomerId: 1 });

// Cost factor for bcrypt. 10 was below current guidance; 12 is roughly 4x the
// work per hash and still a few hundred milliseconds, which only login and
// password-set paths pay.
const BCRYPT_ROUNDS = 12;

// Hash password before saving.
//
// Takes no `next` parameter on purpose. Declaring one *and* returning a promise
// is the ambiguity Mongoose warns about: this hook only worked because the async
// function's promise was honoured, while the early-return branch called next()
// and the hashing branch never did. Refactoring it to a non-async function in
// that state would have stored every password in plaintext with no error.
userSchema.pre('save', async function () {
    if (!this.isModified('password')) return;

    const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
    this.password = await bcrypt.hash(this.password, salt);
});

// Method to compare password
userSchema.methods.comparePassword = async function (enteredPassword) {
    return await bcrypt.compare(enteredPassword, this.password);
};

const User = mongoose.model('User', userSchema);

export default User;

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
            enum: ['user', 'pharmacist', 'admin', 'ceo', 'cashier'],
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
        // Verification documents uploaded by pharmacists during signup
        documents: {
            license: { type: String, default: null },
            cnicFront: { type: String, default: null },
            cnicBack: { type: String, default: null },
            pharmacyPhoto: { type: String, default: null },
            degree: { type: String, default: null },
        },
        // Reason provided by admin when rejecting a pharmacist application
        rejectionReason: {
            type: String,
            default: '',
        },
        // ─── Admin enforcement: warning → suspension → permanent ban ────────
        // Applies to approved pharmacies (pharmacist / ceo). A ban overrides a
        // suspension; neither ever changes isApproved.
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
        // Subscription fields for pharmacists
        subscriptionPlan: {
            type: String,
            enum: ['free', 'basic', 'premium'],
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
                    enum: ['basic', 'premium'],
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
            default: true,
        }, // manager can deactivate a cashier
        branchName: {
            type: String,
        }, // e.g. "D-Watson Gulberg Branch"
    },
    {
        timestamps: true,
    }
);

// Fast lookup for cashiers by their manager/branch (parentId, role)
userSchema.index({ parentId: 1, role: 1 });

// Hash password before saving
userSchema.pre('save', async function (next) {
    if (!this.isModified('password')) {
        return next();
    }

    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

// Method to compare password
userSchema.methods.comparePassword = async function (enteredPassword) {
    return await bcrypt.compare(enteredPassword, this.password);
};

const User = mongoose.model('User', userSchema);

export default User;

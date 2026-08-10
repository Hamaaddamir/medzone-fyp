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
            enum: ['user', 'pharmacist', 'admin'],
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
        cnic: {
            type: String,
            required: function () {
                return this.role === 'pharmacist';
            },
        },
        address: {
            type: String,
            required: function () {
                return this.role === 'pharmacist';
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
    },
    {
        timestamps: true,
    }
);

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

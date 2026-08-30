import mongoose from 'mongoose';

const branchRequestSchema = new mongoose.Schema(
    {
        ceoId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        branchName: {
            type: String,
            required: [true, 'Branch name is required'],
            trim: true,
        },
        branchAddress: {
            type: String,
            trim: true,
        },
        managerName: {
            type: String,
            required: [true, 'Manager name is required'],
            trim: true,
        },
        managerEmail: {
            type: String,
            required: [true, 'Manager email is required'],
            lowercase: true,
            trim: true,
        },
        managerPhone: {
            type: String,
            required: [true, 'Manager phone is required'],
            trim: true,
        },
        managerDegree: {
            type: String,
            required: [true, 'Manager degree is required'],
            trim: true,
        },
        managerLicenseNumber: {
            type: String,
            required: [true, 'Manager license number is required'],
            trim: true,
        },
        // Uploaded document URLs, in fixed order: [degree certificate, pharmacy license, ID proof]
        managerDocuments: {
            type: [String],
            default: [],
        },
        status: {
            type: String,
            enum: ['pending', 'approved', 'rejected', 'resubmit_required'],
            default: 'pending',
        },
        adminNotes: {
            type: String,
            default: '',
        },
        // ─── Document resubmission ──────────────────────────────────────────
        // Deliberately the same field names the User model uses for pharmacy
        // signups, so the admin modal, the CEO banner and the re-upload flow are
        // one pattern rather than two that drift apart.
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
    },
    {
        timestamps: true,
    }
);

branchRequestSchema.index({ ceoId: 1, status: 1 });

const BranchRequest = mongoose.model('BranchRequest', branchRequestSchema);

export default BranchRequest;

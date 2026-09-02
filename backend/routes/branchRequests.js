import express from 'express';
import crypto from 'crypto';
import User from '../models/User.js';
import BranchRequest from '../models/BranchRequest.js';
import { protect, authorize, ceoOnly } from '../middleware/auth.js';
import { uploadDocuments } from '../middleware/upload.js';
import { sendManagerCredentials, sendResubmitRequest } from '../utils/email.js';
import { notifyUser } from '../utils/notify.js';
import { asString, areStrings } from '../utils/sanitize.js';

const router = express.Router();

// Multer fields for branch manager verification documents
const managerDocumentFields = [
    { name: 'managerDegree', maxCount: 1 },
    { name: 'managerLicense', maxCount: 1 },
    { name: 'managerIdProof', maxCount: 1 },
];

// @route   POST /api/branch-requests
// @desc    CEO submits a new branch + manager-credential request for admin approval
// @access  Private/CEO
router.post(
    '/',
    protect,
    ceoOnly,
    uploadDocuments.fields(managerDocumentFields),
    async (req, res) => {
        try {
            const {
                branchName,
                branchAddress,
                managerName,
                managerEmail,
                managerPhone,
                managerDegree,
                managerLicenseNumber,
            } = req.body;

            if (!branchName || !managerName || !managerEmail || !managerPhone || !managerDegree || !managerLicenseNumber) {
                return res.status(400).json({
                    success: false,
                    message: 'Please provide branch name and all manager credential fields',
                });
            }

            // multer only parses multipart bodies, so a JSON request reaches here
            // with req.body untouched and managerEmail can be an operator object.
            // Both lookups below are equality matches — see utils/sanitize.js.
            if (!areStrings(req.body, [
                'branchName', 'branchAddress', 'managerName', 'managerEmail',
                'managerPhone', 'managerDegree', 'managerLicenseNumber',
            ])) {
                return res.status(400).json({ success: false, message: 'Invalid input' });
            }

            const existingUser = await User.findOne({ email: managerEmail });
            if (existingUser) {
                return res.status(400).json({ success: false, message: 'Email already registered' });
            }

            const existingRequest = await BranchRequest.findOne({ managerEmail, status: 'pending' });
            if (existingRequest) {
                return res.status(400).json({ success: false, message: 'A pending request already exists for this email' });
            }

            // Build managerDocuments in a fixed order: [degree certificate, pharmacy license, ID proof]
            const managerDocuments = [];
            if (req.files?.managerDegree?.[0]) {
                managerDocuments.push(`/uploads/documents/${req.files.managerDegree[0].filename}`);
            }
            if (req.files?.managerLicense?.[0]) {
                managerDocuments.push(`/uploads/documents/${req.files.managerLicense[0].filename}`);
            }
            if (req.files?.managerIdProof?.[0]) {
                managerDocuments.push(`/uploads/documents/${req.files.managerIdProof[0].filename}`);
            }

            const branchRequest = await BranchRequest.create({
                ceoId: req.user.id,
                branchName,
                branchAddress,
                managerName,
                managerEmail,
                managerPhone,
                managerDegree,
                managerLicenseNumber,
                managerDocuments,
            });

            res.status(201).json({ success: true, message: 'Branch request submitted successfully', data: branchRequest });
        } catch (error) {
            res.status(500).json({ success: false, message: 'Failed to submit branch request' });
        }
    }
);

// @route   GET /api/branch-requests/my
// @desc    CEO lists their own branch requests
// @access  Private/CEO
router.get('/my', protect, ceoOnly, async (req, res) => {
    try {
        const requests = await BranchRequest.find({ ceoId: req.user.id }).sort({ createdAt: -1 });
        res.json({ success: true, count: requests.length, data: requests });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load branch requests' });
    }
});

// @route   GET /api/branch-requests
// @desc    Admin lists branch requests, optionally filtered by status
// @access  Private/Admin
router.get('/', protect, authorize('admin'), async (req, res) => {
    try {
        const filter = {};
        const status = asString(req.query.status);
        if (status) filter.status = status;

        const requests = await BranchRequest.find(filter)
            .populate('ceoId', 'name email')
            .sort({ createdAt: -1 });

        res.json({ success: true, count: requests.length, data: requests });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load branch requests' });
    }
});

// @route   PUT /api/branch-requests/:id/approve
// @desc    Admin approves a branch request — creates the branch manager User
// @access  Private/Admin
router.put('/:id/approve', protect, authorize('admin'), async (req, res) => {
    try {
        const branchRequest = await BranchRequest.findById(req.params.id);
        if (!branchRequest) {
            return res.status(404).json({ success: false, message: 'Branch request not found' });
        }
        // 'resubmit_required' is still an open request — the admin can act on it
        // directly rather than waiting on a CEO who may never re-upload.
        if (!['pending', 'resubmit_required'].includes(branchRequest.status)) {
            return res.status(400).json({ success: false, message: 'This request has already been processed' });
        }

        const existingUser = await User.findOne({ email: branchRequest.managerEmail });
        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: `A user with the email ${branchRequest.managerEmail} already exists. Reject this request, or ask the CEO to resubmit with a different manager email.`,
            });
        }

        const ceo = await User.findById(branchRequest.ceoId);
        if (!ceo) {
            return res.status(404).json({ success: false, message: 'Requesting CEO not found' });
        }

        const tempPassword = crypto.randomBytes(9).toString('base64url');

        // A CEO is not obliged to carry pharmacyName/address (those are only
        // required of pharmacists), so fall back through the branch request
        // before giving up — otherwise the manager would fail validation on
        // fields the admin has no way to supply from this screen.
        const pharmacyName = ceo.pharmacyName || branchRequest.branchName || ceo.name;
        const address = branchRequest.branchAddress || ceo.address || branchRequest.branchName;

        // Manager documents were uploaded in fixed order: [degree, license, ID proof].
        // User.documents has no dedicated "ID proof" field, so it's stored under cnicFront.
        const docs = Array.isArray(branchRequest.managerDocuments) ? branchRequest.managerDocuments : [];

        let manager;
        try {
            manager = await User.create({
                name: branchRequest.managerName,
                email: branchRequest.managerEmail,
                password: tempPassword,
                phone: branchRequest.managerPhone,
                role: 'pharmacist',
                parentId: ceo._id,
                businessScale: 'small',
                pharmacyName,
                branchName: branchRequest.branchName,
                licenseNumber: branchRequest.managerLicenseNumber,
                address,
                // Inherited only when the CEO actually has one; the branch
                // request never collects a manager CNIC, and the schema no
                // longer demands one for managers.
                ...(ceo.cnic ? { cnic: ceo.cnic } : {}),
                documents: {
                    degree: docs[0] || null,
                    license: docs[1] || null,
                    cnicFront: docs[2] || null,
                },
                isApproved: true,
                isActive: true,
            });
        } catch (createError) {
            // Surface the precise failing paths instead of a bare 500.
            const paths = createError.errors
                ? Object.entries(createError.errors).map(([p, e]) => `${p}: ${e.message}`)
                : [];
            console.error(
                `❌ Branch approve — manager creation failed for request ${branchRequest._id} ` +
                `(${branchRequest.managerEmail}): ${createError.name}: ${createError.message}` +
                (paths.length ? `\n   Failing paths: ${paths.join(' | ')}` : '')
            );

            // Duplicate key: the unique index tripped between our check above
            // and this insert.
            if (createError.code === 11000) {
                return res.status(409).json({
                    success: false,
                    message: `A user with the email ${branchRequest.managerEmail} already exists.`,
                });
            }
            if (createError.name === 'ValidationError') {
                return res.status(400).json({
                    success: false,
                    message: `Could not create the manager account: ${paths.join('; ') || createError.message}`,
                });
            }
            throw createError;
        }

        // Only mark the request approved once the manager exists. If this fails
        // we roll the manager back, so a retry isn't permanently blocked by the
        // "email already exists" check above.
        try {
            branchRequest.status = 'approved';
            await branchRequest.save();
        } catch (statusError) {
            await User.deleteOne({ _id: manager._id });
            console.error(
                `❌ Branch approve — status update failed for request ${branchRequest._id}; ` +
                `rolled back manager ${manager._id}: ${statusError.message}`
            );
            return res.status(500).json({
                success: false,
                message: 'Failed to finalise the approval. No changes were saved — please try again.',
            });
        }

        // Best-effort: the account is live either way, so a mail outage must not
        // report the approval as failed. sendEmail already swallows transport
        // errors; this guards against anything else.
        const loginUrl = `${process.env.FRONTEND_URL || 'http://localhost:5173'}/login`;
        let emailSent = true;
        try {
            await sendManagerCredentials(manager.email, { branchName: manager.branchName, tempPassword, loginUrl });
        } catch (emailError) {
            emailSent = false;
            console.error(`⚠️  Branch approve — credential email failed for ${manager.email}: ${emailError.message}`);
        }

        res.json({
            success: true,
            message: emailSent
                ? 'Branch request approved and manager account created'
                : 'Branch request approved and manager account created, but the credentials email could not be sent.',
            emailSent,
            data: { _id: manager._id, name: manager.name, email: manager.email, branchName: manager.branchName },
        });
    } catch (error) {
        console.error(`❌ Branch approve failed for request ${req.params.id}: ${error.name}: ${error.message}\n${error.stack}`);
        res.status(500).json({ success: false, message: 'Failed to approve branch request' });
    }
});

// @route   PUT /api/branch-requests/:id/reject
// @desc    Admin rejects a branch request
// @access  Private/Admin
router.put('/:id/reject', protect, authorize('admin'), async (req, res) => {
    try {
        const branchRequest = await BranchRequest.findById(req.params.id);
        if (!branchRequest) {
            return res.status(404).json({ success: false, message: 'Branch request not found' });
        }
        // 'resubmit_required' is still an open request — the admin can act on it
        // directly rather than waiting on a CEO who may never re-upload.
        if (!['pending', 'resubmit_required'].includes(branchRequest.status)) {
            return res.status(400).json({ success: false, message: 'This request has already been processed' });
        }

        branchRequest.status = 'rejected';
        branchRequest.adminNotes = req.body.adminNotes || '';
        await branchRequest.save();

        res.json({ success: true, message: 'Branch request rejected', data: branchRequest });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to reject branch request' });
    }
});

// ─── Document resubmission ─────────────────────────────────────────────────
// Mirrors the pharmacy-signup flow in routes/admin.js: the admin asks for better
// documents, the request drops out of the pending queue into 'resubmit_required'
// with notes, and re-uploading puts it straight back to 'pending' for review.

// @route   PUT /api/branch-requests/:id/request-resubmit
// @desc    Ask the CEO to re-upload a branch request's manager documents
// @access  Private/Admin
router.put('/:id/request-resubmit', protect, authorize('admin'), async (req, res) => {
    try {
        const branchRequest = await BranchRequest.findById(req.params.id);
        if (!branchRequest) {
            return res.status(404).json({ success: false, message: 'Branch request not found' });
        }
        if (['approved', 'rejected'].includes(branchRequest.status)) {
            return res.status(400).json({ success: false, message: 'This request has already been processed' });
        }

        const notes = (req.body.notes || req.body.adminNotes || '').trim();
        branchRequest.status = 'resubmit_required';
        branchRequest.resubmitRequired = true;
        branchRequest.resubmitNotes = notes;
        branchRequest.resubmitRequestedAt = new Date();
        branchRequest.adminNotes = notes;
        await branchRequest.save();

        // Reuse the existing notification + email channels rather than adding a
        // branch-specific one. Both are best-effort: the request is already saved.
        await notifyUser({
            userId: branchRequest.ceoId,
            type: 'general',
            title: 'Documents Resubmission Required',
            body: `Admin asked for new documents for "${branchRequest.branchName}"${notes ? `: ${notes}` : '.'}`,
            relatedId: branchRequest._id,
        });

        try {
            const ceo = await User.findById(branchRequest.ceoId).select('email');
            if (ceo?.email) await sendResubmitRequest(ceo.email, { notes });
        } catch {
            // Email is non-critical — the in-app notification already landed.
        }

        res.json({ success: true, message: 'Resubmission requested from the CEO', data: branchRequest });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to request resubmission' });
    }
});

// @route   PUT /api/branch-requests/:id/resubmit
// @desc    CEO re-uploads the manager documents for their own branch request
// @access  Private/CEO (owner of the request)
router.put(
    '/:id/resubmit',
    protect,
    ceoOnly,
    uploadDocuments.fields(managerDocumentFields),
    async (req, res) => {
        try {
            const branchRequest = await BranchRequest.findById(req.params.id);
            if (!branchRequest) {
                return res.status(404).json({ success: false, message: 'Branch request not found' });
            }
            if (branchRequest.ceoId.toString() !== req.user.id) {
                return res.status(403).json({ success: false, message: 'Not authorized to update this request' });
            }
            if (['approved', 'rejected'].includes(branchRequest.status)) {
                return res.status(400).json({ success: false, message: 'This request has already been processed' });
            }

            // Documents are stored positionally: [degree, license, ID proof].
            // Merge over what is already on record so a slot the CEO chose not to
            // replace keeps its existing file.
            const existing = [...(branchRequest.managerDocuments || [])];
            managerDocumentFields.forEach(({ name }, index) => {
                const uploaded = req.files?.[name]?.[0];
                if (uploaded) existing[index] = `/uploads/documents/${uploaded.filename}`;
            });
            branchRequest.managerDocuments = existing;

            if (req.body.managerLicenseNumber?.trim()) {
                branchRequest.managerLicenseNumber = req.body.managerLicenseNumber.trim();
            }

            // Back into the normal queue — resubmitting is not an approval.
            branchRequest.status = 'pending';
            branchRequest.resubmitRequired = false;
            branchRequest.resubmitNotes = '';
            await branchRequest.save();

            res.json({ success: true, message: 'Documents resubmitted successfully', data: branchRequest });
        } catch (error) {
            res.status(500).json({ success: false, message: 'Failed to resubmit documents' });
        }
    }
);

export default router;

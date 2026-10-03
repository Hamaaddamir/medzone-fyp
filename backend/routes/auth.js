import express from 'express';
import User from '../models/User.js';
import { sendTokenResponse, verifyToken } from '../utils/jwt.js';
import RiderShift from '../models/RiderShift.js';
import { protect } from '../middleware/auth.js';
import { authRateLimit } from '../middleware/rateLimit.js';
import { uploadDocuments, uploadPharmacyPhotos } from '../middleware/upload.js';
import { areStrings } from '../utils/sanitize.js';

const router = express.Router();

/**
 * Partially redact an email for logging.
 *
 * Every authentication outcome used to write the full address to stdout, so the
 * logs accumulated a complete, harvestable list of registered accounts — the
 * exact target list the login rate limiter exists to protect. Masking keeps the
 * operational signal (you can still tell two accounts apart, and still see which
 * outcome a given attempt hit) without leaving usable addresses behind.
 */
const maskEmail = (email) => {
    if (typeof email !== 'string' || !email.includes('@')) return '<redacted>';
    const [local, domain] = email.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
};

// Multer fields for pharmacist verification documents
const documentUploadFields = [
    { name: 'license', maxCount: 1 },
    { name: 'cnicFront', maxCount: 1 },
    { name: 'cnicBack', maxCount: 1 },
    { name: 'pharmacyPhoto', maxCount: 1 },
    { name: 'degree', maxCount: 1 },
];

/**
 * @swagger
 * /api/auth/signup:
 *   post:
 *     summary: Register a new user or pharmacist
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SignupRequest'
 *           examples:
 *             UserSignup:
 *               summary: Register a regular user
 *               value:
 *                 name: John Doe
 *                 email: john@example.com
 *                 password: password123
 *                 role: user
 *             PharmacistSignup:
 *               summary: Register a pharmacist
 *               value:
 *                 name: Dr. Ahmed Ali
 *                 email: ahmed@pharmacy.com
 *                 password: password123
 *                 role: pharmacist
 *                 pharmacyName: City Pharmacy
 *                 licenseNumber: LIC-2024-001
 *     responses:
 *       201:
 *         description: User registered successfully. JWT cookie is set automatically.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 token:
 *                   type: string
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *       400:
 *         description: Validation error or duplicate email
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             examples:
 *               MissingFields:
 *                 value:
 *                   success: false
 *                   message: Please provide name, email, and password
 *               AlreadyExists:
 *                 value:
 *                   success: false
 *                   message: User already exists with this email
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
// @route   POST /api/auth/signup  @access Public
router.post('/signup', authRateLimit({ windowMs: 15 * 60 * 1000, max: 20 }), (req, res, next) => {
    // Pharmacists upload verification documents as multipart/form-data.
    // NOTE: express.json() does NOT parse multipart bodies, so req.body is
    // empty at this point. Check the Content-Type header instead.
    const isMultipart = req.headers['content-type']?.includes('multipart/form-data');
    if (isMultipart) {
        return uploadDocuments.fields(documentUploadFields)(req, res, next);
    }
    next();
}, async (req, res) => {
    try {
        const { name, email, password, role, businessScale, pharmacyName, licenseNumber, cnic, address } = req.body;
        console.log('📝 Signup attempt:', { email: maskEmail(email), role: role || 'user', businessScale });

        if (!name || !email || !password) {
            console.log('❌ Signup failed: Missing required fields');
            return res.status(400).json({ success: false, message: 'Please provide name, email, and password' });
        }

        // Reject an operator object before it reaches the lookup below. Sending
        // `email: { $regex: "^admin" }` made the duplicate-email response answer
        // "does any account start with this prefix?", which is enough to recover
        // every registered address one character at a time.
        if (!areStrings(req.body, ['name', 'email', 'password'])) {
            return res.status(400).json({ success: false, message: 'Please provide name, email, and password' });
        }

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            console.log('❌ Signup failed: User already exists -', maskEmail(email));
            return res.status(400).json({ success: false, message: 'User already exists with this email' });
        }

        // Registration must never be able to create an administrator account.
        if (role && !['user', 'pharmacist', 'ceo'].includes(role)) {
            return res.status(400).json({ success: false, message: 'Invalid registration role' });
        }

        const userData = { name, email, password, role: role || 'user' };

        // Phase D: role selection based on businessScale
        if (businessScale === 'small') {
            userData.role = 'pharmacist';
            userData.businessScale = 'small';
        } else if (businessScale === 'large') {
            userData.role = 'ceo';
            userData.businessScale = 'large';
        }

        // CEOs (businessScale === 'large') go through this same verification
        // path as pharmacists — same required fields, same uploaded documents.
        // This used to check `=== 'pharmacist'` only, so a CEO signup silently
        // dropped pharmacyName/licenseNumber/cnic/address/documents on the floor
        // even though the frontend collected and uploaded all of it: the admin
        // pharmacy-records view then showed "No documents on file" for every CEO.
        if (userData.role === 'pharmacist' || userData.role === 'ceo') {
            if (!pharmacyName || !licenseNumber) {
                return res.status(400).json({ success: false, message: 'Pharmacists must provide pharmacy name and license number' });
            }
            if (!cnic) {
                return res.status(400).json({ success: false, message: 'CNIC number is required for pharmacist verification' });
            }
            if (!address) {
                return res.status(400).json({ success: false, message: 'Pharmacy address is required' });
            }
            userData.pharmacyName = pharmacyName;
            userData.licenseNumber = licenseNumber;
            userData.cnic = cnic;
            userData.address = address;

            // Save uploaded document paths
            const documents = {};
            if (req.files) {
                if (req.files.license) documents.license = `/uploads/documents/${req.files.license[0].filename}`;
                if (req.files.cnicFront) documents.cnicFront = `/uploads/documents/${req.files.cnicFront[0].filename}`;
                if (req.files.cnicBack) documents.cnicBack = `/uploads/documents/${req.files.cnicBack[0].filename}`;
                if (req.files.pharmacyPhoto) documents.pharmacyPhoto = `/uploads/documents/${req.files.pharmacyPhoto[0].filename}`;
                if (req.files.degree) documents.degree = `/uploads/documents/${req.files.degree[0].filename}`;
            }
            userData.documents = documents;
        }

        const user = await User.create(userData);
        console.log('✅ User created:', { id: user._id, email: maskEmail(user.email), role: user.role, isApproved: user.isApproved });

        // Pharmacist/CEO signups require admin approval — deliberately no token,
        // the same pattern routes/rider.js uses for rider signup. Signing them in
        // would only produce a session that gets a 403 on the very next login
        // attempt (see the isApproved gate below) and lets them sit on the
        // dashboard in the meantime looking authenticated.
        if (user.role === 'pharmacist' || user.role === 'ceo') {
            return res.status(201).json({
                success: true,
                pendingApproval: true,
                message: 'Your request is under review.',
            });
        }

        sendTokenResponse(user, 201, res);
    } catch (error) {
        console.error('Signup error:', error);
        res.status(500).json({ success: false, message: 'Server error during signup' });
    }
});

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Login and receive a JWT token
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LoginRequest'
 *           examples:
 *             UserLogin:
 *               summary: Login as a user
 *               value:
 *                 email: john@example.com
 *                 password: password123
 *             PharmacistLogin:
 *               summary: Login as a pharmacist
 *               value:
 *                 email: ahmed@pharmacy.com
 *                 password: password123
 *     responses:
 *       200:
 *         description: Login successful. JWT is set as a cookie AND returned in the body — copy the token and click Authorize above.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 token:
 *                   type: string
 *                   example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *       400:
 *         description: Missing credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               success: false
 *               message: Please provide email and password
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               success: false
 *               message: Invalid credentials
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
// @route   POST /api/auth/login  @access Public
router.post('/login', authRateLimit(), async (req, res) => {
    try {
        const { email, password } = req.body;
        console.log('🔐 Login attempt:', maskEmail(email));

        // The `areStrings` guard stops an operator object (e.g. `{ $ne: null }`)
        // being used as the lookup key. It is not an authentication bypass on its
        // own — the password comparison still has to pass — but it does turn the
        // response into an oracle about which accounts exist.
        if (!email || !password || !areStrings(req.body, ['email', 'password'])) {
            return res.status(400).json({ success: false, message: 'Please provide email and password' });
        }

        const user = await User.findOne({ email }).select('+password');
        if (!user) {
            console.log('❌ Login failed: User not found -', maskEmail(email));
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            console.log('❌ Login failed: Invalid password -', maskEmail(email));
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        // Enforcement gate. Deliberately placed AFTER the password check so an
        // unauthenticated caller can't probe an email address to learn whether
        // that account is banned or suspended — a wrong password still returns
        // the generic 401 above. A ban supersedes a suspension.
        if (user.isBanned) {
            console.log('❌ Login blocked: account banned -', maskEmail(email));
            return res.status(403).json({
                success: false,
                message: 'Your account has been permanently banned.',
                error: 'Your account has been permanently banned.',
                reason: user.banReason || '',
                code: 'ACCOUNT_BANNED',
            });
        }
        if (user.isSuspended) {
            console.log('❌ Login blocked: account suspended -', maskEmail(email));
            return res.status(403).json({
                success: false,
                message: 'Your account has been suspended.',
                error: 'Your account has been suspended.',
                reason: user.suspensionReason || '',
                code: 'ACCOUNT_SUSPENDED',
            });
        }

        // Any applicant whose account still needs sign-off — pharmacist, CEO, or
        // rider — never gets a token. `isApproved` defaults to true only for
        // user/admin (see models/User.js), so this is a no-op for both.
        // resubmitRequired is an explicit exemption: that account still needs to
        // log in to reach the document re-upload screen (ResubmitGate), so it is
        // not treated as blocked here even though isApproved is also false.
        if (!user.isApproved && !user.resubmitRequired) {
            console.log('❌ Login blocked: account pending approval -', maskEmail(email));
            return res.status(403).json({
                success: false,
                message: 'Your account is pending admin approval. You will be notified once approved.',
                error: 'Your account is pending admin approval. You will be notified once approved.',
                code: 'ACCOUNT_PENDING_APPROVAL',
            });
        }

        // Deactivated staff (a manager can deactivate a cashier, a CEO a manager)
        // must not sign in either. Riders are deliberately exempt from this one:
        // `isActive` doubles as the automatic COD-deposit-overdue lockout (see
        // utils/depositChecker.js's stage-2 escalation), which is meant to be
        // self-resolving — the rider still needs to sign in to record a deposit
        // via POST /rider/deposits. middleware/auth.js's `approvedRider` already
        // blocks every actual delivery action while isActive is false, and every
        // OTHER reason a rider's isActive goes false (ban, suspension, rejection)
        // also flips isBanned/isSuspended/isApproved, all caught above already.
        if (!user.isActive && user.role !== 'rider') {
            console.log('❌ Login blocked: account inactive -', maskEmail(email));
            return res.status(403).json({
                success: false,
                message: 'Your account has been deactivated. Contact your manager or admin.',
                error: 'Your account has been deactivated. Contact your manager or admin.',
                code: 'ACCOUNT_INACTIVE',
            });
        }

        console.log('✅ Login successful:', { email: maskEmail(user.email), role: user.role, isApproved: user.isApproved });
        sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ success: false, message: 'Server error during login' });
    }
});

/**
 * @swagger
 * /api/auth/logout:
 *   post:
 *     summary: Logout the current user (clears JWT cookie)
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Logged out successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessResponse'
 *             example:
 *               success: true
 *               message: Logged out successfully
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
// @route   POST /api/auth/admin-login  @access Public (Admin Only)
// This endpoint is exclusively for admin authentication.
// Regular users and pharmacists are rejected even if credentials are valid.
router.post('/admin-login', authRateLimit(), async (req, res) => {
    try {
        const { email, password } = req.body;
        console.log('🔐 Admin login attempt:', maskEmail(email));

        // The `areStrings` guard stops an operator object (e.g. `{ $ne: null }`)
        // being used as the lookup key. It is not an authentication bypass on its
        // own — the password comparison still has to pass — but it does turn the
        // response into an oracle about which accounts exist.
        if (!email || !password || !areStrings(req.body, ['email', 'password'])) {
            return res.status(400).json({ success: false, message: 'Please provide email and password' });
        }

        const user = await User.findOne({ email }).select('+password');
        if (!user) {
            console.log('❌ Admin login failed: User not found -', maskEmail(email));
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        // Block non-admin accounts — even if password is correct
        if (user.role !== 'admin') {
            console.log('❌ Admin login rejected: Not an admin -', maskEmail(email));
            return res.status(403).json({
                success: false,
                message: 'Access denied. This portal is for administrators only.',
            });
        }

        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            console.log('❌ Admin login failed: Invalid password -', maskEmail(email));
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        console.log('✅ Admin login successful:', maskEmail(email));
        sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error('Admin login error:', error);
        res.status(500).json({ success: false, message: 'Server error during login' });
    }
});

// @route   POST /api/auth/logout  @access Private
router.post('/logout', async (req, res) => {
    const clear = () => res.clearCookie('token', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    });

    // A rider must clock out before logging out, or their shift runs open
    // indefinitely: they keep showing in the manager's rider dropdown as
    // available long after they have gone home, and the COD deposit deadline
    // never starts. The rider layout already prompts for this, but a prompt is
    // only a prompt — it is bypassed by a direct API call, and by any client
    // that skips the UI. This is the rule; the modal is the courtesy.
    //
    // Deliberately NOT wrapped in `protect`: a caller whose token is expired,
    // malformed or belongs to a deleted account must still be able to clear
    // their cookie. Identify if possible, and fall through to clearing if not.
    try {
        const token = req.cookies?.token
            || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
        const decoded = token ? verifyToken(token) : null;

        if (decoded?.id) {
            const user = await User.findById(decoded.id).select('role isBanned isSuspended isActive');
            // Only a rider in good standing is held to this. A banned, suspended
            // or deactivated account is being pushed out, not choosing to leave —
            // trapping them in a session they are barred from using would be a
            // dead end, and admin eviction calls this same path.
            const beingEvicted = user?.isBanned || user?.isSuspended || user?.isActive === false;
            if (user?.role === 'rider' && !beingEvicted) {
                const openShift = await RiderShift.exists({ riderId: user._id, isActive: true });
                if (openShift) {
                    return res.status(400).json({
                        success: false,
                        message: 'Clock out before logging out — your shift is still open.',
                        code: 'SHIFT_OPEN',
                    });
                }
            }
        }
    } catch {
        // Anything unexpected here must not trap a user in a logged-in state.
    }

    clear();
    res.status(200).json({ success: true, message: 'Logged out successfully' });
});

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Get the currently authenticated user's profile
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Returns the logged-in user's details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *             example:
 *               success: true
 *               user:
 *                 _id: 64f1a2b3c4d5e6f7a8b9c0d1
 *                 name: John Doe
 *                 email: john@example.com
 *                 role: user
 *                 isApproved: true
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
// ... (all your existing code stays exactly the same) ...

// @route   GET /api/auth/me  @access Private
router.get('/me', protect, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        res.status(200).json({
            success: true,
            user: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                // Drives which chat tabs a pharmacist sees: only a branch
                // manager (one with a parent CEO) has a CEO to message.
                parentId: user.parentId || null,
                businessScale: user.businessScale || null,
                pharmacyName: user.pharmacyName,
                licenseNumber: user.licenseNumber,
                cnic: user.cnic,
                address: user.address,
                phone: user.phone,
                latitude: user.latitude,
                longitude: user.longitude,
                openingTime: user.openingTime,
                closingTime: user.closingTime,
                isApproved: user.isApproved,
                documents: user.documents || {},
                rejectionReason: user.rejectionReason || '',
                isActive: user.isActive,
                businessScale: user.businessScale,
                // Admin enforcement + resubmission state — the pharmacist/CEO
                // layouts gate the whole dashboard on these.
                warnings: user.warnings || [],
                isSuspended: user.isSuspended || false,
                suspendedAt: user.suspendedAt,
                suspensionReason: user.suspensionReason || '',
                isBanned: user.isBanned || false,
                bannedAt: user.bannedAt,
                banReason: user.banReason || '',
                resubmitRequired: user.resubmitRequired || false,
                resubmitNotes: user.resubmitNotes || '',
                resubmitRequestedAt: user.resubmitRequestedAt,
                importNudgeDismissed: user.importNudgeDismissed || false,
                subscriptionPlan: user.subscriptionPlan,
                subscriptionStatus: user.subscriptionStatus,
                subscriptionId: user.subscriptionId,
                subscriptionExpiry: user.subscriptionExpiry,
                subscriptionEndDate: user.subscriptionEndDate,
                isSubscribed: user.isSubscribed,
                paymentHistory: user.paymentHistory || [],
                // Rider fields. Kept in sync with sendTokenResponse's whitelist in
                // utils/jwt.js — AuthContext seeds from that on login and re-hydrates
                // from here on refresh, so a field missing from either one blinks out
                // on a page reload. Undefined for every other role.
                zone: user.zone || '',
                vehicleType: user.vehicleType,
                riderStatus: user.riderStatus,
                rating: user.rating,
                totalDeliveries: user.totalDeliveries,
                totalEarnings: user.totalEarnings,
                fraudFlags: user.fraudFlags || [],
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// 👇 ADDED: GET /api/auth/users — Admin only
router.get('/users', protect, async (req, res) => {
    try {
        const adminUser = await User.findById(req.user.id);
        if (adminUser.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Access denied. Admin only.' });
        }
        const users = await User.find().select('-password');
        res.status(200).json({
            success: true,
            count: users.length,
            data: users
        });
    } catch (error) {
        console.error('Get users error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// 👇 ADDED: PATCH /api/auth/users/:id — Admin approve/reject
router.patch('/users/:id', protect, async (req, res) => {
    try {
        // Verify admin
        const adminUser = await User.findById(req.user.id);
        if (adminUser.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Access denied. Admin only.' });
        }

        const updateData = { isApproved: req.body.isApproved };
        // Save rejection reason when admin rejects with a reason
        if (req.body.isApproved === false && req.body.rejectionReason !== undefined) {
            updateData.rejectionReason = req.body.rejectionReason;
        }
        if (req.body.isApproved === true) {
            updateData.rejectionReason = '';
            // Approving settles any outstanding resubmission request.
            updateData.resubmitRequired = false;
            updateData.resubmitNotes = '';
        }

        const user = await User.findByIdAndUpdate(
            req.params.id,
            updateData,
            { new: true, runValidators: true }
        );
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });
        res.json({ success: true, data: user });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// 👇 ADDED: PUT /api/auth/updatedetails
router.put('/updatedetails', protect, uploadPharmacyPhotos.fields([
    { name: 'profilePhoto', maxCount: 1 },
    { name: 'coverPhoto', maxCount: 1 },
]), async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (req.files?.profilePhoto?.[0]) {
            user.profilePhoto = `/uploads/pharmacy/${req.files.profilePhoto[0].filename}`;
        }
        if (req.files?.coverPhoto?.[0]) {
            user.coverPhoto = `/uploads/pharmacy/${req.files.coverPhoto[0].filename}`;
        }

        const allowedFields = ['name', 'pharmacyName', 'address', 'licenseNumber', 'cnic', 'phone', 'openingTime', 'closingTime', 'latitude', 'longitude', 'profilePhoto', 'coverPhoto'];
        allowedFields.forEach(field => {
            if (req.body[field] !== undefined) {
                // Guard latitude/longitude so empty strings don't cause a CastError
                if (field === 'latitude' || field === 'longitude') {
                    if (req.body[field] !== '' && !Number.isNaN(parseFloat(req.body[field]))) {
                        user[field] = parseFloat(req.body[field]);
                    }
                } else {
                    user[field] = req.body[field];
                }
            }
        });

        // Handle latitude/longitude separately — only assign if they're valid numbers
        // (prevents Mongoose CastError when empty strings are sent from the frontend)
        if (req.body.latitude !== undefined && req.body.latitude !== '' && !Number.isNaN(parseFloat(req.body.latitude))) {
            user.latitude = parseFloat(req.body.latitude);
        }
        if (req.body.longitude !== undefined && req.body.longitude !== '' && !Number.isNaN(parseFloat(req.body.longitude))) {
            user.longitude = parseFloat(req.body.longitude);
        }

        await user.save();

        if (req.body.address && req.body.address.trim() && req.body.latitude === undefined) {
            try {
                const geoRes = await fetch(
                    `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(req.body.address + ', Pakistan')}&limit=1`,
                    { headers: { 'User-Agent': 'MedZone/1.0' } }
                );
                const data = await geoRes.json();
                if (data && data[0]) {
                    user.latitude = parseFloat(data[0].lat);
                    user.longitude = parseFloat(data[0].lon);
                    await user.save();
                }
            } catch (geoError) {
                console.error('Geocoding failed:', geoError);
            }
        }

        res.json({
            success: true,
            message: 'Profile updated successfully',
            data: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                pharmacyName: user.pharmacyName,
                address: user.address,
                licenseNumber: user.licenseNumber,
                cnic: user.cnic,
                phone: user.phone,
                latitude: user.latitude,
                longitude: user.longitude,
                openingTime: user.openingTime,
                closingTime: user.closingTime,
                isApproved: user.isApproved
            }
        });
    } catch (error) {
        console.error('Update profile error:', error);
        res.status(500).json({ success: false, message: error.message || 'Server error during profile update' });
    }
});

export default router;

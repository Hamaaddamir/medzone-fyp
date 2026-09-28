import express from 'express';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

import Customer from '../models/Customer.js';
import CreditPayment from '../models/CreditPayment.js';
import CreditOverrideLog from '../models/CreditOverrideLog.js';
import User from '../models/User.js';
import Medicine from '../models/Medicine.js';
import { protect, authorize, checkApproval } from '../middleware/auth.js';
import { requireSubscription } from '../middleware/subscriptionGate.js';
import { asString } from '../utils/sanitize.js';
import { emitTo, socketsInRoom } from '../socket.js';
import { resolveLineUnits, StockRefused } from '../utils/saleConsumption.js';

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ═══════════════════════════════════════════════════════════════════════════
//  CREDIT PAYMENTS  — mounted at /api/credit-payments
// ═══════════════════════════════════════════════════════════════════════════
export const creditPaymentsRouter = express.Router();

creditPaymentsRouter.use(protect);
creditPaymentsRouter.use(authorize('pharmacist'));
creditPaymentsRouter.use(checkApproval);

/**
 * @swagger
 * /api/credit-payments:
 *   post:
 *     summary: Record money received against a customer's credit balance
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Payment recorded }
 *       400: { description: Validation error }
 *       404: { description: Customer not found }
 */
creditPaymentsRouter.post('/', requireSubscription, async (req, res) => {
    const session = await mongoose.startSession();
    try {
        const { customerId } = req.body;
        if (!isObjectId(customerId)) {
            return res.status(400).json({ success: false, message: 'A customer must be selected' });
        }
        const amount = round2(req.body.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ success: false, message: 'Payment amount must be greater than zero' });
        }
        if (amount > 100000000) {
            return res.status(400).json({ success: false, message: 'Payment amount is out of range' });
        }
        const paymentMethod = asString(req.body.paymentMethod);
        if (!['cash', 'bank_transfer', 'jazzcash', 'easypaisa'].includes(paymentMethod)) {
            return res.status(400).json({ success: false, message: 'Choose a valid payment method' });
        }

        const customer = await Customer.findOne({ _id: customerId, pharmacistId: req.user.id });
        if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

        const previousBalance = round2(customer.currentBalance);
        // Floored at zero rather than allowed to go negative. A negative
        // "balance owed" silently meaning "we owe them" is the sign confusion
        // that makes a khata untrustworthy; the excess is recorded on the
        // payment instead, where it can be seen and acted on.
        const newBalance = Math.max(0, round2(previousBalance - amount));
        const excessAmount = round2(Math.max(0, amount - previousBalance));
        const isOverpayment = excessAmount > 0;

        let payment;
        // Both writes together: a recorded payment that did not move the
        // balance, or a moved balance with no payment behind it, are each
        // worse than the operation simply failing.
        await session.withTransaction(async () => {
            const [created] = await CreditPayment.create([{
                customerId: customer._id,
                amount,
                paymentMethod,
                referenceNumber: asString(req.body.referenceNumber)?.trim() || '',
                collectedBy: req.user.id,
                notes: asString(req.body.notes)?.trim() || '',
                isOverpayment,
                pharmacistId: req.user.id,
            }], { session, ordered: true });
            payment = created;

            await Customer.updateOne(
                { _id: customer._id, pharmacistId: req.user.id },
                { $set: { currentBalance: newBalance } },
                { session }
            );
        });

        res.status(201).json({
            success: true,
            data: payment,
            previousBalance,
            newBalance,
            ...(isOverpayment ? { warning: 'overpayment', excessAmount } : {}),
            message: isOverpayment
                ? `Payment recorded. Balance cleared — Rs ${excessAmount} was more than owed.`
                : `Payment recorded. Balance is now Rs ${newBalance}.`,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to record the payment' });
    } finally {
        await session.endSession();
    }
});

// ═══════════════════════════════════════════════════════════════════════════
//  CREDIT LIMIT OVERRIDE  — mounted at /api/credit-override
// ═══════════════════════════════════════════════════════════════════════════
export const creditOverrideRouter = express.Router();

/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  BATCH E2 REPLACES THE DELIVERY MECHANISM BELOW, NOT THIS ENDPOINT.      ║
 * ║                                                                          ║
 * ║  E1 (here): the manager walks to the till and types their password.      ║
 * ║  E2: the cashier raises a request, the manager approves it remotely      ║
 * ║      over Socket.io, and the log row is written with                     ║
 * ║      method: 'socketio_remote'.                                          ║
 * ║                                                                          ║
 * ║  What E2 must NOT change: the shape of CreditOverrideLog, the requestId  ║
 * ║  contract, or the way routes/cashier.js /sale verifies an approval       ║
 * ║  (look up by requestId → approved → 5-minute freshness → manager still   ║
 * ║  a pharmacist and active). Both mechanisms produce the same evidence,    ║
 * ║  which is what lets the sale endpoint stay ignorant of which was used.   ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 */

// ─── Failed-attempt throttle ────────────────────────────────────────────────
// In-memory on purpose for E1: a single-process dev/demo deployment, and the
// worst case of losing it on restart is that a locked-out till unlocks early.
// E2 may move this to Redis when the approval flow goes multi-process — the
// interface below (record a failure, ask if locked) is what it would replace.
const MAX_ATTEMPTS = 3;
const LOCKOUT_MS = 15 * 60 * 1000;
const attemptsByRequest = new Map();

const getAttempts = (requestId) => {
    const entry = attemptsByRequest.get(requestId);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
        attemptsByRequest.delete(requestId);
        return null;
    }
    return entry;
};

// Keeps the Map from growing without bound in a long-running process.
const sweepAttempts = () => {
    const now = Date.now();
    for (const [key, entry] of attemptsByRequest) {
        if (now >= entry.expiresAt) attemptsByRequest.delete(key);
    }
};

creditOverrideRouter.use(protect);

/**
 * @swagger
 * /api/credit-override/request:
 *   post:
 *     summary: Open an override request and get its requestId (cashier or manager)
 *     description: >
 *       The id is minted server-side so the cashier cannot choose it — a
 *       client-chosen id could be reused across sales to replay one approval.
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: A fresh requestId }
 */
creditOverrideRouter.post('/request', async (req, res) => {
    try {
        if (!['cashier', 'pharmacist'].includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Not authorised' });
        }
        res.json({ success: true, requestId: randomUUID() });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to open an override request' });
    }
});

/**
 * @swagger
 * /api/credit-override/validate-password:
 *   post:
 *     summary: Manager authorises an over-limit credit sale by password (E1)
 *     description: >
 *       Manager-only, enforced on the server. Every attempt — approved or
 *       denied — is written to CreditOverrideLog; three failures against one
 *       requestId lock it for 15 minutes.
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Approved }
 *       401: { description: Wrong password, with remaining attempts }
 *       403: { description: Not a manager }
 *       429: { description: Locked out }
 */
creditOverrideRouter.post('/validate-password', async (req, res) => {
    try {
        // ─── Who is asking, and who is approving ─────────────────────────────
        // This request arrives on the CASHIER's session — the manager has
        // walked over to the till, they have not logged in. So `req.user` is
        // the cashier, and comparing a password against req.user.password
        // would be comparing against entirely the wrong person.
        //
        // That is why authorize('pharmacist') cannot guard this route. The
        // manager-only rule is enforced on the account they NAME instead: it
        // must be a pharmacist, active, and the manager OF THIS BRANCH — which
        // is stricter than the route guard would have been, since that would
        // have accepted any pharmacist anywhere.
        if (!['cashier', 'pharmacist'].includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Not authorised' });
        }

        const requestId = asString(req.body.requestId)?.trim();
        const password = asString(req.body.password);
        const customerId = asString(req.body.customerId);
        const managerEmail = asString(req.body.managerEmail)?.trim().toLowerCase();
        if (!requestId || !password) {
            return res.status(400).json({ success: false, message: 'Request id and password are both required' });
        }
        if (!managerEmail) {
            return res.status(400).json({ success: false, message: 'The manager email is required' });
        }
        if (!isObjectId(customerId)) {
            return res.status(400).json({ success: false, message: 'A customer must be identified' });
        }

        // The branch this till belongs to.
        const branchId = req.user.role === 'pharmacist'
            ? String(req.user.id)
            : String((await User.findById(req.user.id).select('parentId'))?.parentId || '');
        if (!branchId) {
            return res.status(403).json({ success: false, message: 'Your account is not attached to a pharmacy' });
        }

        const customer = await Customer.findOne({ _id: customerId, pharmacistId: branchId });
        if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

        const amountOverLimit = Math.max(0, round2(req.body.amountOverLimit));
        const cashierId = req.user.id;

        // Written for every outcome, including denials — three denied attempts
        // against one customer is a signal, and it only exists if failures are
        // recorded too.
        //
        // UPSERT, not insert: `requestId` is unique, so one override request is
        // exactly one row whose attemptCount climbs as the manager retries.
        // Inserting per attempt would collide on the second try and (with the
        // catch below) silently record only the first — the one outcome an
        // audit log must not have.
        const writeLog = (fields) => CreditOverrideLog.findOneAndUpdate(
            { requestId },
            {
                $set: {
                    cashierId,
                    customerId: customer._id,
                    amountOverLimit,
                    method: 'password_at_pos',
                    pharmacistId: branchId,
                    resolvedAt: new Date(),
                    // E2 added `status`. Without setting it here the upsert
                    // below would leave every in-person row on the schema
                    // default of 'pending', and the Override History would
                    // show approvals that plainly happened as still waiting.
                    // `expiresAt` is set too so the background sweep can close
                    // out a row abandoned mid-attempt — otherwise a cashier who
                    // mistypes once and gives up leaves a 'pending' row that
                    // nothing ever resolves.
                    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
                    ...fields,
                },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        ).catch(() => { /* never fail the response over the audit write */ });

        sweepAttempts();
        const existing = getAttempts(requestId);
        if (existing && existing.count >= MAX_ATTEMPTS) {
            const retryAfterMs = existing.expiresAt - Date.now();
            await writeLog({
                approved: false,
                status: 'locked',
                lockedUntil: new Date(existing.expiresAt),
                denialReason: 'Locked out after 3 failed attempts',
                attemptCount: existing.count,
                managerId: null,
            });
            return res.status(429).json({
                success: false,
                code: 'LOCKED_OUT',
                message: 'Too many failed attempts. Try again in 15 minutes.',
                retryAfterMs,
                retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
            });
        }

        // Selected WITH the password hash — `protect` strips it, and this is a
        // different user from req.user in any case.
        const manager = await User.findOne({ email: managerEmail }).select('+password');

        // A wrong email and a wrong password are reported identically on
        // purpose: saying "no such manager" would turn this box into a way to
        // enumerate which accounts exist.
        const managerValid = !!manager
            && manager.role === 'pharmacist'
            && manager.isActive !== false
            && String(manager._id) === branchId;
        const isMatch = managerValid ? await manager.comparePassword(password) : false;

        if (!isMatch) {
            const count = (existing?.count || 0) + 1;
            attemptsByRequest.set(requestId, {
                count,
                // The window starts at the FIRST failure, so repeated wrong
                // guesses cannot keep pushing the unlock time further out.
                expiresAt: existing?.expiresAt || (Date.now() + LOCKOUT_MS),
            });
            await writeLog({
                approved: false,
                // Still 'pending' while attempts remain — the manager may yet
                // type it correctly, and the row is upserted in place.
                status: count >= MAX_ATTEMPTS ? 'locked' : 'pending',
                ...(count >= MAX_ATTEMPTS ? { lockedUntil: new Date(Date.now() + LOCKOUT_MS) } : {}),
                denialReason: managerValid ? 'Incorrect manager password' : 'Not a manager of this branch',
                attemptCount: count,
                managerId: null,
            });

            const remaining = Math.max(0, MAX_ATTEMPTS - count);
            return res.status(401).json({
                success: false,
                code: remaining === 0 ? 'LOCKED_OUT' : 'INVALID_PASSWORD',
                message: remaining === 0
                    ? 'Too many failed attempts. Try again in 15 minutes.'
                    : `Incorrect manager email or password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
                attemptCount: count,
                remainingAttempts: remaining,
                ...(remaining === 0 ? { retryAfterSeconds: Math.ceil(LOCKOUT_MS / 1000) } : {}),
            });
        }

        attemptsByRequest.delete(requestId);
        await writeLog({
            approved: true,
            status: 'approved',
            attemptCount: (existing?.count || 0) + 1,
            managerId: manager._id,
        });

        res.json({
            success: true,
            approved: true,
            managerId: manager._id,
            requestId,
            // The sale must be completed promptly — see the freshness check in
            // routes/cashier.js /sale.
            expiresInSeconds: 300,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to validate the override' });
    }
});


// ═══════════════════════════════════════════════════════════════════════════
//  BATCH E2 — REMOTE APPROVAL OVER SOCKET.IO
// ═══════════════════════════════════════════════════════════════════════════
/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  E2 changes HOW a manager is asked, not WHAT counts as an approval.      ║
 * ║                                                                          ║
 * ║  The manager approves on their own device, so their password is never    ║
 * ║  typed on a shared till in front of a queue. Everything downstream is    ║
 * ║  untouched: the same CreditOverrideLog, the same requestId, and the      ║
 * ║  same verification in routes/cashier.js /sale (approved → 5-minute       ║
 * ║  freshness → unused → approver still a pharmacist of this branch).       ║
 * ║  `method` is the only thing that distinguishes an E1 row from an E2 one. ║
 * ║                                                                          ║
 * ║  E1's /validate-password above is deliberately KEPT, not replaced: when  ║
 * ║  the manager is not logged in anywhere, the cashier must still be able   ║
 * ║  to fetch them and complete the sale. A remote-only design would make    ║
 * ║  a flat phone battery into a blocked till.                               ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 */

const REQUEST_TTL_MS = 60 * 1000;
const REMOTE_MAX_ATTEMPTS = 3;
const REMOTE_LOCKOUT_MS = 5 * 60 * 1000;
const OVERRIDE_STATUSES = ['pending', 'approved', 'denied', 'expired', 'locked', 'missed'];

/** The branch a till belongs to: a manager is their own branch. */
const branchIdFor = async (user) => (
    user.role === 'pharmacist'
        ? String(user.id)
        : String((await User.findById(user.id).select('parentId'))?.parentId || '')
);

/**
 * @swagger
 * /api/credit-override/request-remote:
 *   post:
 *     summary: Ask the manager's own device to approve an over-limit credit sale (E2)
 *     description: >
 *       Cashier-only. Returns MANAGER_OFFLINE immediately when no manager device
 *       is connected, so the cashier can fall back to the in-person flow instead
 *       of waiting out the timeout.
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Request raised, or MANAGER_OFFLINE }
 *       404: { description: Customer not found }
 */
creditOverrideRouter.post('/request-remote', authorize('cashier'), async (req, res) => {
    try {
        const customerId = asString(req.body.customerId);
        if (!isObjectId(customerId)) {
            return res.status(400).json({ success: false, message: 'A customer must be identified' });
        }

        const branchId = await branchIdFor(req.user);
        if (!branchId) {
            return res.status(403).json({ success: false, message: 'Your account is not attached to a pharmacy' });
        }

        const customer = await Customer.findOne({ _id: customerId, pharmacistId: branchId });
        if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });

        // ─── The manager is shown OUR numbers, not the till's ────────────────
        // The cart total is recomputed here from the same Medicine documents the
        // sale will price from, rather than trusting what the POS sent. A
        // client-supplied total is the one field in this payload that decides
        // whether a manager says yes, so a cashier could otherwise ask for
        // approval on "Rs 400 over" and then ring up Rs 40,000. The sale
        // endpoint re-checks the limit independently anyway, but by then the
        // manager has already been misled into approving.
        // Batch F3 — the SAME unit resolver the sale itself uses (see
        // utils/saleConsumption.js), so a Box (or any other pack level) still
        // counts toward the total the manager is shown. Before this batch,
        // this endpoint parsed stripQty/looseQty on its own — a cart line
        // sold in any other unit silently contributed nothing to `gross`,
        // understating exactly the number a manager relies on to approve.
        const rawItems = Array.isArray(req.body.items) ? req.body.items.slice(0, 200) : [];
        const medIds = rawItems
            .map((i) => asString(i?.medicineId))
            .filter((id) => isObjectId(id));
        const meds = medIds.length
            ? await Medicine.find({ _id: { $in: medIds }, pharmacistId: branchId })
                .select('_id name price stripPrice loosePrice unitsPerStrip baseUnit packLevels dosageForm packSize')
            : [];
        const medsById = new Map(meds.map((m) => [String(m._id), m]));

        let gross = 0;
        const itemSummary = [];
        for (const raw of rawItems) {
            const med = medsById.get(String(asString(raw?.medicineId)));
            if (!med || !Array.isArray(raw?.units)) continue;
            let baseQty;
            let lineTotal;
            try {
                ({ baseQty, lineTotalPrice: lineTotal } = resolveLineUnits(med, raw.units));
            } catch (err) {
                if (err instanceof StockRefused) continue; // an unrecognised unit just doesn't count
                throw err;
            }
            if (baseQty <= 0) continue;
            gross = round2(gross + lineTotal);
            itemSummary.push({
                name: med.name,
                units: raw.units.filter((u) => Number(u?.quantity) > 0),
                lineTotal,
            });
        }

        const discountPercent = Math.min(100, Math.max(0, Number(req.body.discountPercent) || 0));
        const orderTotal = round2(gross * (1 - discountPercent / 100));
        const wouldOwe = round2(customer.currentBalance + orderTotal);
        const overLimitBy = round2(wouldOwe - customer.creditLimit);

        const requestId = randomUUID();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + REQUEST_TTL_MS);

        // ─── Is the manager reachable at all? ────────────────────────────────
        // Asked BEFORE anything is emitted, because the honest answer changes
        // what the cashier should do. Leaving them to watch a 60-second
        // countdown that was never going to be answered is the worst outcome
        // for a customer standing at the counter — and for the manager, who
        // learns nothing about a sale that needed them.
        const managerSockets = await socketsInRoom(`user_${branchId}`);
        const cashierSockets = await socketsInRoom(`cashier_${req.user.id}`);

        const base = {
            requestId,
            cashierId: req.user.id,
            managerId: branchId,
            customerId: customer._id,
            amountOverLimit: Math.max(0, overLimitBy),
            method: 'socketio_remote',
            pharmacistId: branchId,
            expiresAt,
            attemptCount: 0,
            approved: false,
            cashierSocketId: cashierSockets[0] || '',
        };

        if (managerSockets.length === 0) {
            // Recorded, not discarded. This row is the entire point of the
            // badge on the manager's next login: "your staff needed you twice
            // yesterday and could not reach you" is information a pharmacy
            // owner should not have to hear from a customer.
            await CreditOverrideLog.create({
                ...base,
                status: 'missed',
                missedAt: now,
                resolvedAt: now,
                denialReason: 'Manager was not logged in on any device',
            });
            return res.json({
                success: false,
                error: 'MANAGER_OFFLINE',
                code: 'MANAGER_OFFLINE',
                message: 'Manager is not currently logged in. Use in-person override.',
            });
        }

        await CreditOverrideLog.create({
            ...base,
            status: 'pending',
            managerSocketId: managerSockets[0] || '',
        });

        emitTo(`user_${branchId}`, 'override_request', {
            requestId,
            cashierName: req.user.name,
            customerName: customer.name,
            customerPhone: customer.phone,
            currentBalance: round2(customer.currentBalance),
            creditLimit: round2(customer.creditLimit),
            overLimitBy: Math.max(0, overLimitBy),
            orderTotal,
            items: itemSummary,
            expiresAt: expiresAt.toISOString(),
        });

        res.json({
            success: true,
            requestId,
            expiresIn: Math.round(REQUEST_TTL_MS / 1000),
            expiresAt: expiresAt.toISOString(),
            overLimitBy: Math.max(0, overLimitBy),
            orderTotal,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to raise the approval request' });
    }
});

/**
 * @swagger
 * /api/credit-override/approve:
 *   post:
 *     summary: Manager approves a remote override request from their own device (E2)
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Approved }
 *       401: { description: Wrong password, with attemptsRemaining }
 *       403: { description: Not this request's manager }
 *       409: { description: Already resolved }
 *       410: { description: Request expired }
 *       429: { description: Locked after 3 failed attempts }
 */
//
// Mobile app integration point: when managerSockets.length === 0 in
// /request-remote above, trigger an FCM/APNs push instead of (or alongside) the
// MANAGER_OFFLINE response, and deep-link the notification to the approval
// screen. This endpoint itself needs no changes for mobile support — it is a
// plain authenticated REST call, and the validation, audit trail and rate
// limiting below are transport-agnostic.
creditOverrideRouter.post('/approve', authorize('pharmacist'), async (req, res) => {
    try {
        const requestId = asString(req.body.requestId)?.trim();
        const password = asString(req.body.password);
        if (!requestId || !password) {
            return res.status(400).json({ success: false, message: 'Request id and password are both required' });
        }

        const log = await CreditOverrideLog.findOne({ requestId });
        if (!log) return res.status(404).json({ success: false, message: 'That approval request no longer exists' });

        // Ordered so the cheapest and most specific refusals come first, and so
        // a password is never compared against a request that could not be
        // approved anyway.

        // A locked request stays locked for good: the cashier's [Try Again]
        // raises a NEW request with a fresh allowance, so there is nothing to
        // unlock here. Reported as 429 while the timer runs and 409 after,
        // which is what each state honestly is.
        if (log.status === 'locked' && log.lockedUntil && new Date() < log.lockedUntil) {
            return res.status(429).json({
                success: false,
                code: 'LOCKED_OUT',
                lockedUntil: log.lockedUntil,
                message: 'Too many attempts. Ask the cashier to send a new request.',
            });
        }
        if (log.status !== 'pending') {
            return res.status(409).json({
                success: false,
                code: 'ALREADY_RESOLVED',
                status: log.status,
                message: `This request was already ${log.status}.`,
            });
        }
        if (!log.expiresAt || new Date() >= log.expiresAt) {
            // Recorded as expired on the way out, so a request that times out
            // between the sweeps does not sit as 'pending' in the history.
            log.status = 'expired';
            log.resolvedAt = new Date();
            await log.save();
            return res.status(410).json({
                success: false,
                code: 'REQUEST_EXPIRED',
                message: 'This request timed out. Ask the cashier to send a new one.',
            });
        }
        if (String(log.managerId) !== String(req.user.id)) {
            return res.status(403).json({ success: false, message: 'This request was not sent to you' });
        }
        if (req.user.role !== 'pharmacist' || req.user.isActive === false) {
            return res.status(403).json({ success: false, message: 'Your account cannot approve credit overrides' });
        }

        // ─── The password hash is not on req.user ───────────────────────────
        // `protect` selects '-password' (middleware/auth.js), so comparing
        // against req.user.password compares against undefined — which bcrypt
        // rejects, silently turning every approval into a wrong-password
        // denial. Re-read the account with the hash explicitly.
        const manager = await User.findById(req.user.id).select('+password');
        const isMatch = manager ? await manager.comparePassword(password) : false;

        if (!isMatch) {
            log.attemptCount = (log.attemptCount || 0) + 1;
            const remaining = Math.max(0, REMOTE_MAX_ATTEMPTS - log.attemptCount);

            if (log.attemptCount >= REMOTE_MAX_ATTEMPTS) {
                log.status = 'locked';
                log.lockedUntil = new Date(Date.now() + REMOTE_LOCKOUT_MS);
                log.resolvedAt = new Date();
                log.denialReason = 'Locked after 3 failed password attempts';
                await log.save();
                emitTo(`cashier_${log.cashierId}`, 'override_locked', {
                    requestId,
                    lockedUntil: log.lockedUntil.toISOString(),
                });
                return res.status(429).json({
                    success: false,
                    code: 'LOCKED_OUT',
                    lockedUntil: log.lockedUntil,
                    attemptsRemaining: 0,
                    message: 'Too many failed attempts. This request is locked.',
                });
            }

            // The log stays 'pending' — the manager may still get it right.
            log.denialReason = 'Incorrect manager password';
            await log.save();
            emitTo(`cashier_${log.cashierId}`, 'override_denied', {
                requestId,
                reason: 'wrong_password',
                attemptsRemaining: remaining,
            });
            return res.status(401).json({
                success: false,
                code: 'INVALID_PASSWORD',
                attemptsRemaining: remaining,
                message: `Incorrect password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
            });
        }

        log.status = 'approved';
        // Kept in step with `status` because routes/cashier.js /sale verifies an
        // approval by this boolean, identically for E1 and E2 rows.
        log.approved = true;
        log.resolvedAt = new Date();
        log.denialReason = '';
        log.managerIp = String(req.ip || '').slice(0, 64);
        await log.save();

        emitTo(`cashier_${log.cashierId}`, 'override_approved', {
            requestId,
            managerId: String(req.user.id),
            managerName: req.user.name,
            approvedAt: log.resolvedAt.toISOString(),
        });
        // Closes the popup in the manager's OTHER tabs. Without this, the second
        // tab keeps counting down and its auto-deny fires against a request that
        // was already approved.
        emitTo(`user_${req.user.id}`, 'override_resolved', { requestId, status: 'approved' });

        res.json({ success: true, approved: true, requestId });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to approve the request' });
    }
});

/**
 * @swagger
 * /api/credit-override/deny:
 *   post:
 *     summary: Refuse a remote override request, or cancel it from the till (E2)
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Denied }
 *       403: { description: Neither this request's manager nor its cashier }
 *       409: { description: Already resolved }
 */
//
// Deliberately NOT authorize('pharmacist'): the brief's own cashier-side
// [Cancel Request] button posts here with reason 'cashier_cancelled', and that
// call arrives on the cashier's session. Either party to a request may end it,
// and nobody else can — checked per request below rather than by role, since
// "a pharmacist" is not the same thing as "the manager this request was sent
// to".
creditOverrideRouter.post('/deny', async (req, res) => {
    try {
        const requestId = asString(req.body.requestId)?.trim();
        if (!requestId) {
            return res.status(400).json({ success: false, message: 'A request id is required' });
        }

        const log = await CreditOverrideLog.findOne({ requestId });
        if (!log) return res.status(404).json({ success: false, message: 'That approval request no longer exists' });

        const isManager = String(log.managerId) === String(req.user.id) && req.user.role === 'pharmacist';
        const isOwningCashier = String(log.cashierId) === String(req.user.id);
        if (!isManager && !isOwningCashier) {
            return res.status(403).json({ success: false, message: 'This request is not yours to resolve' });
        }

        if (log.status !== 'pending') {
            return res.status(409).json({
                success: false,
                code: 'ALREADY_RESOLVED',
                status: log.status,
                message: `This request was already ${log.status}.`,
            });
        }

        // A cashier cancelling states the reason; a manager's free text is
        // capped and stored as given.
        const reason = isOwningCashier
            ? 'cashier_cancelled'
            : (asString(req.body.reason)?.trim().slice(0, 300) || 'denied');

        log.status = 'denied';
        log.approved = false;
        log.resolvedAt = new Date();
        log.denialReason = reason;
        if (isManager) log.managerIp = String(req.ip || '').slice(0, 64);
        await log.save();

        emitTo(`cashier_${log.cashierId}`, 'override_denied', { requestId, reason, attemptsRemaining: 0 });
        // Closes the popup wherever the manager has it open — including when the
        // cashier is the one who cancelled, so a manager does not approve a sale
        // the till has already walked away from.
        emitTo(`user_${log.managerId}`, 'override_resolved', { requestId, status: 'denied' });

        res.json({ success: true, denied: true, requestId, reason });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to deny the request' });
    }
});

/**
 * @swagger
 * /api/credit-override/missed-count:
 *   get:
 *     summary: How many override requests arrived while the manager was offline
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: The badge count }
 */
//
// Counts unacknowledged 'missed' rows rather than filtering by a last-login
// timestamp: `User` has no lastLoginAt field, and /acknowledge-missed below
// already clears the badge explicitly — which is the more honest signal anyway,
// since it means "you have seen these", not "you have logged in since".
creditOverrideRouter.get('/missed-count', authorize('pharmacist'), async (req, res) => {
    try {
        const count = await CreditOverrideLog.countDocuments({
            managerId: req.user.id,
            status: 'missed',
        });
        res.json({ success: true, count });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load missed requests' });
    }
});

/**
 * @swagger
 * /api/credit-override/acknowledge-missed:
 *   post:
 *     summary: Clear the missed-request badge once the manager has seen them
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Number acknowledged }
 */
creditOverrideRouter.post('/acknowledge-missed', authorize('pharmacist'), async (req, res) => {
    try {
        // Moved to 'expired', not deleted: these are already long past their
        // 60-second window, and an audit log that quietly drops the requests
        // nobody answered defeats the reason for keeping one.
        const result = await CreditOverrideLog.updateMany(
            { managerId: req.user.id, status: 'missed' },
            { $set: { status: 'expired' } }
        );
        res.json({ success: true, acknowledged: result.modifiedCount });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to acknowledge missed requests' });
    }
});

/**
 * @swagger
 * /api/credit-override/logs:
 *   get:
 *     summary: Override history for this pharmacy, newest first
 *     tags: [Credit]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Override log entries }
 */
creditOverrideRouter.get('/logs', authorize('pharmacist'), async (req, res) => {
    try {
        const query = { pharmacistId: req.user.id };

        const status = asString(req.query.status);
        if (status && OVERRIDE_STATUSES.includes(status)) query.status = status;
        const cashierId = asString(req.query.cashierId);
        if (isObjectId(cashierId)) query.cashierId = cashierId;
        const customerId = asString(req.query.customerId);
        if (isObjectId(customerId)) query.customerId = customerId;

        // Parsed from local date components, never `new Date('YYYY-MM-DD')` —
        // that reads as UTC midnight, which in PKT drops the first five hours of
        // the "from" day and the last of the "to" day.
        const bound = (value, endOfDay) => {
            const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(asString(value) || '');
            if (!parts) return null;
            const [, y, m, d] = parts;
            return endOfDay
                ? new Date(Number(y), Number(m) - 1, Number(d), 23, 59, 59, 999)
                : new Date(Number(y), Number(m) - 1, Number(d), 0, 0, 0, 0);
        };
        const from = bound(req.query.from, false);
        const to = bound(req.query.to, true);
        if (from || to) {
            query.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
        }

        const logs = await CreditOverrideLog.find(query)
            .sort({ createdAt: -1 })
            .limit(Math.min(500, Math.max(1, Number(req.query.limit) || 200)))
            .populate('cashierId', 'name email')
            .populate('managerId', 'name email')
            .populate('customerId', 'name phone')
            .lean();

        res.json({ success: true, count: logs.length, data: logs });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load the override history' });
    }
});


export default creditPaymentsRouter;

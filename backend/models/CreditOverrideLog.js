import mongoose from 'mongoose';

/**
 * Every attempt to authorise a credit sale beyond a customer's limit —
 * approved or denied.
 *
 * An audit record first. Overriding a credit limit is the single most abusable
 * action at the till, so every attempt is written down, including the failures:
 * three denied attempts against one customer is a signal, and it only exists if
 * denials are logged too.
 *
 * BATCH E2: this structure is deliberately forward-compatible. E2 replaces how
 * the approval is DELIVERED (Socket.io remote approval instead of the manager
 * typing their password at the counter) by adding `method: 'socketio_remote'`
 * and whatever fields that flow needs. Nothing here needs to change or be
 * migrated — `method` already distinguishes the two, so E1 rows stay readable.
 */
const creditOverrideLogSchema = new mongoose.Schema({
    // Generated when the override is REQUESTED, before it is approved, so the
    // request and its outcome share one identity. The sale later quotes this
    // id to prove an approval happened — see the replay-window check in
    // routes/cashier.js /sale.
    requestId: {
        type: String,
        required: true,
        unique: true,
        trim: true,
    },

    // Populated after the sale commits. Null on a denied attempt, and null on
    // an approval the cashier never used.
    orderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
        default: null,
    },

    cashierId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    // Who approved it. Null on a denial — nobody approved anything.
    managerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
    },
    customerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Customer',
        required: true,
    },

    // How far past the limit this sale would take them. The number a manager
    // actually needs to see to decide.
    amountOverLimit: { type: Number, default: 0, min: 0 },

    method: {
        type: String,
        enum: ['password_at_pos', 'socketio_remote'],
        default: 'password_at_pos',
    },

    approved: { type: Boolean, default: false },
    // Populated when approved is false — a wrong password, a lockout, or
    // (from E2) an explicit refusal by the manager.
    denialReason: { type: String, default: '', trim: true, maxlength: 300 },

    // ─── E2 ─────────────────────────────────────────────────────────────────
    // `status` is the richer story `approved` cannot tell: E1 only ever needed
    // "did a manager say yes", but a remote request can also be still waiting,
    // refused outright, timed out, locked, or never delivered because nobody
    // was logged in.
    //
    // `approved` is KEPT and kept in sync (approved === (status === 'approved')).
    // routes/cashier.js verifies a sale by querying `approved: true`, and that
    // check must keep working identically for both mechanisms — the whole point
    // of the E1 contract is that the sale endpoint stays ignorant of which one
    // produced the approval. E1 rows carry no `status`; the default below plus
    // the boolean means they read correctly either way.
    status: {
        type: String,
        enum: ['pending', 'approved', 'denied', 'expired', 'locked', 'missed'],
        default: 'pending',
    },

    // Authoritative expiry, set to createdAt + 60s at request time. The approve
    // and deny endpoints both check it, and the background sweep uses it. The
    // cashier's on-screen countdown is UX only — a client timer can be paused
    // by a backgrounded tab, and must never be what decides whether an
    // authorisation to create debt is still valid.
    expiresAt: { type: Date, default: null },

    // Set when attemptCount reaches 3. Per-REQUEST, not per-manager: a busy
    // counter must not be frozen for every later customer because one request
    // was fumbled.
    lockedUntil: { type: Date, default: null },

    // Where the approval came from. On a remote approval the manager may be
    // anywhere, so this is the only record of that.
    managerIp: { type: String, default: '', trim: true, maxlength: 64 },

    // Kept for diagnosing "the popup never arrived" — sockets are the one part
    // of this flow with no other trace.
    cashierSocketId: { type: String, default: '', trim: true, maxlength: 64 },
    managerSocketId: { type: String, default: '', trim: true, maxlength: 64 },

    // Set when no manager device was connected at request time. This is what
    // the badge on their next login counts — the request never reached them,
    // and a manager who cannot see that is being kept in the dark about sales
    // their staff needed them for.
    missedAt: { type: Date, default: null },

    // Default 0 (E2) rather than E1's 1: a remote request exists before anyone
    // has typed a password, so zero attempts is a real state now. `min` is
    // relaxed to match; existing E1 rows all hold 1 or more and stay valid.
    attemptCount: { type: Number, default: 0, min: 0 },
    resolvedAt: { type: Date, default: Date.now },

    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
}, { timestamps: true });

// The sale endpoint looks an approval up by requestId; `unique` above already
// indexes it.
// This one drives "show me override activity for this pharmacy".
creditOverrideLogSchema.index({ pharmacistId: 1, createdAt: -1 });
creditOverrideLogSchema.index({ customerId: 1, createdAt: -1 });
// The background sweep asks exactly this: which pending requests are past due.
creditOverrideLogSchema.index({ status: 1, expiresAt: 1 });
// The manager's missed-request badge.
creditOverrideLogSchema.index({ managerId: 1, status: 1 });

const CreditOverrideLog = mongoose.model('CreditOverrideLog', creditOverrideLogSchema);

export default CreditOverrideLog;

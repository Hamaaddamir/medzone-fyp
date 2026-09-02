import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
    {
        participants: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User',
                required: true,
            },
        ],
        // Denormalised preview text. Kept for conversations written before
        // lastMessageId existed; every read now prefers the referenced message
        // and falls back to this only when the reference is absent.
        lastMessage: {
            type: String,
            default: '',
        },
        // The message the preview describes.
        //
        // Without this the list preview was a bare string that no delete handler
        // could reach: retracting a message swapped in a placeholder inside the
        // thread while the conversation list kept rendering the original text
        // forever, on both sides. A reference lets the preview be resolved per
        // reader at read time, which also makes "delete for me" work — that one
        // is per-user and a single shared scalar can never represent it.
        lastMessageId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Message',
            default: null,
        },
        lastMessageAt: {
            type: Date,
            default: Date.now,
        },
        // ─── Order-scoped threads ───────────────────────────────────────────
        // A rider's chat is about one delivery, not about a person: it opens when
        // they accept the order and stops when the order closes. That is why the
        // thread is keyed by the order rather than by the participant pair.
        //
        // Deliberately NO default. Every query that wants an ordinary
        // person-to-person thread filters on `orderId: { $exists: false }`, and a
        // default of `null` would put the field on every document — including the
        // rows already in the database — making that filter match nothing.
        orderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Order',
        },
        scope: {
            type: String,
            enum: ['direct', 'order_customer', 'order_manager'],
            default: 'direct',
        },
        // Set when the order reaches a terminal state. A closed thread stays
        // readable forever — it is the audit record of the delivery — but refuses
        // new messages. Enforced in utils/chatGuard.js on every write path, not
        // just by disabling a composer.
        closedAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

// Index for fast lookup of conversations by participant
conversationSchema.index({ participants: 1 });

// One customer thread and one manager thread per order — never two of either.
// Partial so the pre-existing direct threads are untouched, and so uniqueness is
// expressed over two scalars instead of the multikey `participants` array (both
// order threads contain the rider, so a unique index including `participants`
// would refuse the second one).
conversationSchema.index(
    { orderId: 1, scope: 1 },
    { unique: true, partialFilterExpression: { orderId: { $exists: true } } }
);

const Conversation = mongoose.model('Conversation', conversationSchema);

export default Conversation;

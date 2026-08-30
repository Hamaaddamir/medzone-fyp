import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
        type: {
            type: String,
            enum: [
                'message',
                'order_confirmed',
                'order_dispatched',
                'order_delivered',
                'order_rejected',
                'order_placed',
                // Pickup flow — the customer collects at the counter, so these
                // replace order_dispatched/order_delivered for orderType 'pickup'.
                'order_ready_for_pickup',
                'order_picked_up',
                // Staff workflow events surfaced in the per-role notification
                // pages and as toasts.
                'order_assigned',
                'order_ready',
                'shift_ended',
                'general',
                // Admin enforcement, so a warning reaches the notification bell
                // and not just the dashboard banner + email.
                'account_warning',
            ],
            required: true,
        },
        title: {
            type: String,
            required: true,
        },
        // `body` and `read` are the long-standing field names, already written by
        // several routes and read by the customer notification page. The aliases
        // expose them as `message` / `isRead` too, so newer callers can use
        // either name without a migration or a duplicated schema.
        body: {
            type: String,
            required: true,
            alias: 'message',
        },
        relatedId: {
            type: String,
            default: '',
        },
        read: {
            type: Boolean,
            default: false,
            alias: 'isRead',
        },
    },
    {
        timestamps: true,
        // Needed for the aliases above to appear in API responses.
        toJSON: { virtuals: true },
        toObject: { virtuals: true },
    }
);

// Index for fetching unread notifications
notificationSchema.index({ userId: 1, read: 1, createdAt: -1 });

const Notification = mongoose.model('Notification', notificationSchema);

export default Notification;

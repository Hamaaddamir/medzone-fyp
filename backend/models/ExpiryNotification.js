import mongoose from 'mongoose';

// Kept separate from the general-purpose Notification model: that one requires
// title/body and has a closed `type` enum tied to orders and messages, so expiry
// alerts would force unrelated churn there. This model carries the medicine
// snapshot instead, so an alert still reads correctly after the medicine is
// edited or deleted.
const expiryNotificationSchema = new mongoose.Schema(
    {
        pharmacistId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        medicineId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Medicine',
            required: true,
        },
        medicineName: {
            type: String,
            required: true,
        },
        expiryDate: {
            type: Date,
            required: true,
        },
        batchNumber: {
            type: String,
            default: '',
        },
        notificationType: {
            type: String,
            enum: ['14_days', '7_days', 'daily_final', 'expired'],
            required: true,
        },
        sentAt: {
            type: Date,
            default: Date.now,
        },
        isRead: {
            type: Boolean,
            default: false,
        },
    },
    {
        timestamps: true,
    }
);

// Drives the pharmacist's unread badge and dropdown.
expiryNotificationSchema.index({ pharmacistId: 1, isRead: 1 });

// Backs the duplicate guard in utils/expiryChecker.js, which looks up
// (medicineId, notificationType) on every nightly run.
expiryNotificationSchema.index({ medicineId: 1, notificationType: 1, sentAt: -1 });

const ExpiryNotification = mongoose.model('ExpiryNotification', expiryNotificationSchema);

export default ExpiryNotification;

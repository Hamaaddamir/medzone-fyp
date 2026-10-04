import mongoose from 'mongoose';

/**
 * A sale the pharmacy could not make — someone asked for something and walked
 * out without it.
 *
 * Demand that never becomes an Order is invisible to every other report in the
 * system: revenue, profit and stock movement all only ever see what WAS sold.
 * This is the one record of what wasn't, which is what makes it useful for
 * deciding what to buy next.
 *
 * `medicineName` is free text on purpose. The most valuable rows are for
 * things the pharmacy does not stock at all, so there is nothing to reference
 * — a required medicineId would silently exclude exactly the cases worth
 * knowing about. When the cashier did pick an inventory item, medicineId is
 * filled in as well, but it is never required.
 */
const missedSaleSchema = new mongoose.Schema({
    medicineName: {
        type: String,
        required: [true, 'Medicine name is required'],
        trim: true,
        maxlength: 200,
    },
    genericName: {
        type: String,
        default: '',
        trim: true,
        maxlength: 200,
    },

    // Set only when the request matched something already in inventory.
    medicineId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Medicine',
        default: null,
    },

    requestedQty: {
        type: Number,
        required: true,
        min: [1, 'Requested quantity must be at least 1'],
        validate: { validator: Number.isInteger, message: 'Requested quantity must be a whole number' },
    },

    // Optional, and optional for a reason: this is a walk-in who did not buy
    // anything, so there is no account and no obligation to give a number.
    // Only useful for "we have it now" callbacks.
    customerPhone: {
        type: String,
        default: '',
        trim: true,
        maxlength: 30,
    },

    reason: {
        type: String,
        enum: ['out_of_stock', 'not_stocked', 'wrong_brand', 'price_too_high', 'other'],
        required: true,
    },

    // The branch this was missed at. Always derived server-side from the
    // logged-in user (a cashier's parentId), never accepted from the client.
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    loggedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    },
    // Set when the miss came from packing an assigned order (the cashier could
    // not supply part of it) rather than a walk-in who left empty-handed.
    orderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
        default: null,
    },
}, { timestamps: true });

// Both the report table and the "top missed this week" rollup filter by
// pharmacy and a date window.
missedSaleSchema.index({ pharmacistId: 1, createdAt: -1 });

const MissedSale = mongoose.model('MissedSale', missedSaleSchema);

export default MissedSale;

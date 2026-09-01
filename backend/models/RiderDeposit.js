import mongoose from 'mongoose';
import { applyAppendOnly } from './appendOnly.js';

/**
 * Cash a rider has paid back to MedZone — append-only.
 *
 * A rider collects COD cash from customers and deposits it via bank transfer,
 * JazzCash or EasyPaisa. The row records what the rider says they sent;
 * `confirmed_by_admin` records that someone checked the transaction reference
 * against the receiving account.
 *
 * The money fields are immutable, but `confirmed_by_admin` is deliberately
 * updatable — it is the one workflow flag on this row, and it is what an admin
 * flips once the transfer is verified (the route for that arrives with the
 * deposit batch). Every other path is refused, so a confirmed deposit's amount or
 * reference can never be quietly rewritten.
 */
const riderDepositSchema = new mongoose.Schema({
    rider_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        immutable: true,
    },
    amount: {
        type: Number,
        required: true,
        immutable: true,
    },
    payment_method: {
        type: String,
        enum: ['bank', 'jazzcash', 'easypaisa'],
        required: true,
        immutable: true,
    },
    transaction_reference: {
        type: String,
        default: '',
        immutable: true,
    },
    deposit_date: {
        type: Date,
        default: Date.now,
        immutable: true,
    },
    confirmed_by_admin: {
        type: Boolean,
        default: false,
    },
    created_at: {
        type: Date,
        default: Date.now,
        immutable: true,
    },
});

// Drives "which deposits still need checking" and the rider's own history.
riderDepositSchema.index({ rider_id: 1, confirmed_by_admin: 1 });
riderDepositSchema.index({ rider_id: 1, deposit_date: -1 });

applyAppendOnly(riderDepositSchema, 'Rider deposit', {
    allowedUpdatePaths: ['confirmed_by_admin'],
});

const RiderDeposit = mongoose.model('RiderDeposit', riderDepositSchema);

export default RiderDeposit;

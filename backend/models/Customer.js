import mongoose from 'mongoose';

/**
 * A pharmacy's walk-in credit customer (udhaar / khata).
 *
 * Deliberately NOT a User. A User is someone with an account who logs into
 * MedZone; a Customer is someone the pharmacy knows by face and phone number
 * and lets buy on credit. Most of them will never touch the app, and forcing
 * them through User would mean inventing credentials nobody asked for, plus
 * dragging role/approval/subscription machinery into a ledger record.
 *
 * `currentBalance` is POSITIVE when the customer owes the pharmacy. It is
 * never allowed below zero: an overpayment caps it at 0 and is flagged on the
 * CreditPayment instead (see that model), because a negative "balance" silently
 * meaning "we owe them" is exactly the kind of sign confusion that produces
 * wrong numbers on a khata.
 */
const customerSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, 'Customer name is required'],
        trim: true,
        maxlength: 200,
    },
    // The identifier a pharmacy actually uses at the counter — nobody asks for
    // a customer id, they ask "what's your number?".
    phone: {
        type: String,
        required: [true, 'Phone number is required'],
        trim: true,
        maxlength: 30,
    },
    cnic: { type: String, default: '', trim: true, maxlength: 20 },
    address: { type: String, default: '', trim: true, maxlength: 300 },

    // 0 means no credit agreed — NOT unlimited. The POS blocks a credit sale
    // outright until a manager sets a real limit, because defaulting an
    // unconfigured customer to "unlimited" is how a khata quietly becomes a
    // bad debt.
    creditLimit: { type: Number, default: 0, min: 0 },

    // Positive = the customer owes us. Only ever moved by a credit sale (up) or
    // a recorded payment (down), both inside a transaction.
    currentBalance: { type: Number, default: 0, min: 0 },

    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },

    // Soft delete only. A customer with ledger history must never be removed —
    // doing so would orphan every credit sale and payment referencing them, and
    // a khata you can erase is not a ledger.
    isActive: { type: Boolean, default: true },
}, { timestamps: true });

// One phone number identifies one customer within a pharmacy. Unique at the
// database level rather than checked in the route, so a double-submit or two
// cashiers registering the same walk-in at once cannot create a split khata
// where half the debt sits on a duplicate record.
customerSchema.index({ pharmacistId: 1, phone: 1 }, { unique: true });
// The customers list, and the "who owes us money" filter behind the dashboard
// widget.
customerSchema.index({ pharmacistId: 1, currentBalance: -1 });

const Customer = mongoose.model('Customer', customerSchema);

export default Customer;

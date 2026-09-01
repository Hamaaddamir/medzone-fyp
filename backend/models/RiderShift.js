import mongoose from 'mongoose';

/**
 * A rider's duty period.
 *
 * Deliberately its own model rather than a reuse of models/Shift.js: that schema
 * requires both `cashierId` and `branchId`, and a rider belongs to a zone rather
 * than to a branch. Making those fields conditional would weaken the guarantees
 * the cashier flow already relies on.
 *
 * The shift is also where the COD deposit clock lives: clocking out totals up the
 * cash collected during the shift and starts the deadline by which it has to be
 * handed back.
 */
const riderShiftSchema = new mongoose.Schema({
    riderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    shiftStart: {
        type: Date,
        default: Date.now,
    },
    shiftEnd: {
        type: Date,
    },
    ordersCompleted: {
        type: Number,
        default: 0,
    },
    // COD cash collected during this shift, computed at clock-out.
    codCollected: {
        type: Number,
        default: 0,
    },
    // When the cash above has to be back with MedZone. Set at clock-out.
    depositDeadline: {
        type: Date,
    },
    depositStatus: {
        type: String,
        // 'none' covers a shift that collected no cash, so there is nothing owed
        // and the deadline sweep can skip it outright.
        enum: ['none', 'pending', 'deposited', 'late', 'fraud'],
        default: 'none',
    },
    isActive: {
        type: Boolean,
        default: true,
    },
    // How far the overdue-deposit escalation has already gone for this shift:
    //   0 nothing yet · 1 warned · 2 account deactivated · 3 fraud flag raised
    //
    // This is what makes the sweep in utils/depositChecker.js idempotent. It runs
    // every 10 minutes over the same overdue rows, so without a recorded stage it
    // would re-warn and re-flag the same rider on every tick.
    escalationStage: {
        type: Number,
        default: 0,
    },
}, {
    timestamps: true,
});

// Lookup by rider + active state, the query every rider request makes.
riderShiftSchema.index({ riderId: 1, isActive: 1 });

// Enforces at the DB level that a rider has at most one open shift — closes the
// race where two concurrent clock-in requests both pass a findOne check before
// either create() commits. Copied from models/Shift.js, which solves exactly this
// for cashiers.
riderShiftSchema.index(
    { riderId: 1 },
    { unique: true, partialFilterExpression: { isActive: true } }
);

// Drives the deposit-deadline sweep: unpaid shifts whose deadline has passed.
riderShiftSchema.index({ depositStatus: 1, depositDeadline: 1 });

const RiderShift = mongoose.model('RiderShift', riderShiftSchema);

export default RiderShift;

import mongoose from 'mongoose';

const shiftSchema = new mongoose.Schema({
    cashierId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    branchId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    clockIn: {
        type: Date,
        default: Date.now,
    },
    clockOut: {
        type: Date,
    },
    totalSales: {
        type: Number,
        default: 0,
    },
    orderCount: {
        type: Number,
        default: 0,
    },
    isActive: {
        type: Boolean,
        default: true,
    },
});

// Compound index for fast lookups by cashier + active status
shiftSchema.index({ cashierId: 1, isActive: 1 });

// Enforces at the DB level that a cashier can have at most one active shift —
// closes the race window where two concurrent clock-in requests could both
// pass a findOne check before either create() commits.
shiftSchema.index(
    { cashierId: 1 },
    { unique: true, partialFilterExpression: { isActive: true } }
);

const Shift = mongoose.model('Shift', shiftSchema);

export default Shift;
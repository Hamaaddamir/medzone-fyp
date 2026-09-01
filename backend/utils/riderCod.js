import mongoose from 'mongoose';
import Order from '../models/Order.js';
import RiderDeposit from '../models/RiderDeposit.js';
import RiderShift from '../models/RiderShift.js';
import User from '../models/User.js';

/**
 * Un-deposited COD cash a rider is currently holding.
 *
 * Read from orders rather than from the ledger because `depositStatus` lives on
 * the order: ledger rows are immutable and so cannot record that cash later came
 * back in. Summing `cod_collected` rows would therefore only ever grow.
 *
 * Lives here rather than in utils/riderPay.js because it needs the Order model,
 * and Order imports riderPay for DELIVERY_FEE — putting it there would make that
 * a circular import.
 */
export const outstandingCodForRider = async (riderId) => {
    const [row] = await Order.aggregate([
        {
            $match: {
                riderId: new mongoose.Types.ObjectId(String(riderId)),
                paymentMethod: 'cod',
                depositStatus: { $in: ['pending', 'late', 'fraud'] },
                orderStatus: 'Delivered',
            },
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
    ]);
    return row?.total || 0;
};

/**
 * Apply everything a rider has had confirmed against what they actually owe,
 * covering the oldest debt first, and only as far as the money goes.
 *
 * This is the fix for a real bug: the original confirm handler marked EVERY
 * outstanding COD order 'deposited' the moment ANY deposit was confirmed, with
 * no reference to the deposit's amount. A rider holding Rs 5,000 who deposited
 * Rs 500 and had it confirmed walked away owing nothing. Both
 * `PUT /admin/deposits/:id/confirm` and the new `PUT /admin/riders/confirm-deposit/:riderId`
 * call this rather than duplicating the logic — one bug fix, not two call sites
 * that could drift apart.
 *
 * Idempotent and safe to call after every confirmation: `appliedSoFar` is derived
 * from the orders themselves (COD orders only ever reach 'deposited' through this
 * function), so calling it twice with no new deposit changes nothing.
 *
 * @returns {Promise<{totalConfirmed:number, clearedCount:number, clearedAmount:number, outstandingAfter:number}>}
 */
export const applyConfirmedDeposits = async (riderId) => {
    const oid = new mongoose.Types.ObjectId(String(riderId));

    const [confirmedAgg] = await RiderDeposit.aggregate([
        { $match: { rider_id: oid, confirmed_by_admin: true } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const totalConfirmed = confirmedAgg?.total || 0;

    const [appliedAgg] = await Order.aggregate([
        {
            $match: {
                riderId: oid,
                paymentMethod: 'cod',
                orderStatus: 'Delivered',
                depositStatus: 'deposited',
            },
        },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
    ]);
    const appliedSoFar = appliedAgg?.total || 0;

    let available = totalConfirmed - appliedSoFar;

    // Oldest debt first — a rider's earlier deliveries get the benefit of a
    // partial deposit before their more recent ones do.
    const outstanding = await Order.find({
        riderId,
        paymentMethod: 'cod',
        orderStatus: 'Delivered',
        depositStatus: { $in: ['pending', 'late', 'fraud'] },
    })
        .sort({ riderDeliveredAt: 1, createdAt: 1 })
        .select('_id totalAmount');

    const clearedIds = [];
    let clearedAmount = 0;
    for (const order of outstanding) {
        // Stop at the first order the remaining money can't cover, rather than
        // skipping ahead to a smaller one later — a partial deposit clears debt
        // in the order it was incurred, not in whatever order happens to fit.
        if (order.totalAmount > available) break;
        clearedIds.push(order._id);
        clearedAmount += order.totalAmount;
        available -= order.totalAmount;
    }

    if (clearedIds.length) {
        await Order.updateMany(
            { _id: { $in: clearedIds } },
            { $set: { depositStatus: 'deposited' } }
        );
    }

    const outstandingAfter = await outstandingCodForRider(riderId);

    // Only once there is truly nothing left owing: lift the shift-level flag the
    // escalation sweep watches, and let the rider back on the road. A partial
    // clear must leave both exactly as they were, so the sweep keeps chasing the
    // remainder.
    if (outstandingAfter === 0) {
        await RiderShift.updateMany(
            { riderId, depositStatus: { $in: ['pending', 'late', 'fraud'] } },
            { $set: { depositStatus: 'deposited' } }
        );

        const rider = await User.findById(riderId);
        if (rider && !rider.isBanned && !rider.isSuspended && rider.isApproved) {
            rider.isActive = true;
            await rider.save();
        }
    }

    return { totalConfirmed, clearedCount: clearedIds.length, clearedAmount, outstandingAfter };
};

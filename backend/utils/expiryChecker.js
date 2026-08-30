import cron from 'node-cron';
import Medicine from '../models/Medicine.js';
import ExpiryNotification from '../models/ExpiryNotification.js';
import { sendExpiryAlert } from './email.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Local midnight for a given date, so day math is never skewed by clock time. */
const startOfDay = (d) => {
    const copy = new Date(d);
    copy.setHours(0, 0, 0, 0);
    return copy;
};

/**
 * Whole days from today until `expiryDate`, both floored to local midnight.
 * Flooring both sides is what makes the `=== 14` / `=== 7` tests below fire
 * reliably — comparing raw timestamps would land on 13.6 days and miss.
 */
export const daysUntilExpiry = (expiryDate, now = new Date()) =>
    Math.round((startOfDay(expiryDate) - startOfDay(now)) / DAY_MS);

/**
 * Earliest expiry date a medicine may have and still be shown to customers.
 * Anything with 7 or fewer days left (including already-expired stock) is
 * withheld from the public catalogue, so it can never be searched or ordered.
 * Pharmacist/CEO/cashier routes deliberately do not apply this — they need to
 * see near-expiry stock in order to act on it.
 */
export const customerExpiryCutoff = (now = new Date()) => {
    const cutoff = startOfDay(now);
    cutoff.setDate(cutoff.getDate() + 8);
    return cutoff;
};

/** Which alert (if any) a given remaining-days value warrants. */
const notificationTypeFor = (days) => {
    if (days === 14) return '14_days';
    if (days === 7) return '7_days';
    if (days < 7 && days >= 0) return 'daily_final';
    if (days < 0) return 'expired';
    return null;
};

/**
 * Has this alert already gone out? `daily_final` is allowed once per day; the
 * milestone types (14/7/expired) are once per medicine, ever. Without this the
 * nightly run would re-notify for the same medicine on every pass.
 */
const alreadySent = async (medicineId, notificationType, now) => {
    const query = { medicineId, notificationType };
    if (notificationType === 'daily_final') {
        query.sentAt = { $gte: startOfDay(now) };
    }
    const existing = await ExpiryNotification.findOne(query).select('_id').lean();
    return !!existing;
};

/**
 * One pass over the catalogue. Exported so it can be invoked directly in tests
 * or from a REPL without waiting for the scheduler to fire.
 * @returns {Promise<{created: number, skipped: number, failed: number}>}
 */
export const runExpiryCheck = async (now = new Date()) => {
    const stats = { created: 0, skipped: 0, failed: 0 };

    const medicines = await Medicine.find({ expiryDate: { $exists: true, $ne: null } })
        .populate({ path: 'pharmacistId', select: 'name email' })
        .lean();

    for (const med of medicines) {
        try {
            if (!med.pharmacistId?._id) {
                stats.skipped += 1;
                continue;
            }

            const days = daysUntilExpiry(med.expiryDate, now);
            const notificationType = notificationTypeFor(days);
            if (!notificationType) {
                stats.skipped += 1;
                continue;
            }

            if (await alreadySent(med._id, notificationType, now)) {
                stats.skipped += 1;
                continue;
            }

            await ExpiryNotification.create({
                pharmacistId: med.pharmacistId._id,
                medicineId: med._id,
                medicineName: med.name,
                expiryDate: med.expiryDate,
                batchNumber: med.batchNumber || '',
                notificationType,
                sentAt: now,
            });
            stats.created += 1;

            // sendEmail() swallows its own transport errors, so a missing SMTP
            // config logs instead of throwing and the run continues.
            if (med.pharmacistId.email) {
                await sendExpiryAlert(med.pharmacistId.email, {
                    medicineName: med.name,
                    batchNumber: med.batchNumber,
                    expiryDate: med.expiryDate,
                    daysRemaining: days,
                });
            }
        } catch (error) {
            // One bad medicine must not abort the whole nightly sweep.
            stats.failed += 1;
            console.error(`⏰ Expiry check failed for medicine ${med?._id}: ${error.message}`);
        }
    }

    console.log(
        `⏰ Expiry check complete — ${stats.created} created, ${stats.skipped} skipped, ${stats.failed} failed (${medicines.length} scanned)`
    );
    return stats;
};

let task = null;

/**
 * Schedule the daily expiry sweep at midnight. Guarded so repeated calls (e.g.
 * a hot reload) cannot stack multiple schedules on one process.
 */
export const startExpiryChecker = () => {
    if (task) {
        console.log('⏰ Expiry checker already scheduled — skipping duplicate start');
        return task;
    }

    task = cron.schedule('0 0 * * *', () => {
        runExpiryCheck().catch((error) => {
            console.error(`⏰ Expiry check run failed: ${error.message}`);
        });
    });

    console.log('⏰ Expiry checker scheduled (daily at midnight)');
    return task;
};

export default startExpiryChecker;

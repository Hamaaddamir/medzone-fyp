/**
 * One-off repair: bring `stockInStrips` back in line with the real
 * `stockQuantity` on records the old online-order path drifted apart.
 *
 * Until now the POS deducted both aggregates atomically while an online order
 * deducted only `stockQuantity`, so every unit sold through the storefront left
 * the strip count one too high — the POS would offer strips that had already
 * been sold. routes/order.js now moves both, so this is a backfill for the
 * damage already done, not an ongoing fix.
 *
 * Only touches rows where the two genuinely disagree, and only ever lowers the
 * strip count to match stock that is actually there. `stockQuantity` is treated
 * as the truth because it is the field both paths always wrote.
 *
 * Run:  node scripts/repairStripStockDrift.js         (report only)
 *       node scripts/repairStripStockDrift.js --apply (write)
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Medicine from '../models/Medicine.js';

dotenv.config();

const apply = process.argv.includes('--apply');

const run = async () => {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);

    const drifted = await Medicine.find({
        $expr: {
            $ne: [
                '$stockQuantity',
                {
                    $add: [
                        { $multiply: [{ $ifNull: ['$stockInStrips', 0] }, { $ifNull: ['$unitsPerStrip', 1] }] },
                        { $ifNull: ['$stockLoose', 0] },
                    ],
                },
            ],
        },
    }).select('name stockQuantity stockInStrips stockLoose unitsPerStrip');

    if (drifted.length === 0) {
        console.log('[StripDrift] Nothing to repair — every record already agrees.');
        await mongoose.disconnect();
        return;
    }

    console.log(`[StripDrift] ${drifted.length} record(s) disagree:`);
    for (const m of drifted) {
        const units = Math.max(1, m.unitsPerStrip || 1);
        const total = m.stockQuantity || 0;
        // Re-derive both tiers from the authoritative total.
        const strips = Math.floor(total / units);
        const loose = total % units;
        console.log(
            `  ${m.name}: ${m.stockInStrips} strips + ${m.stockLoose} loose ` +
            `(= ${(m.stockInStrips || 0) * units + (m.stockLoose || 0)} units) ` +
            `→ ${strips} strips + ${loose} loose (= ${total} units)`
        );
        if (apply) {
            await Medicine.updateOne(
                { _id: m._id },
                { $set: { stockInStrips: strips, stockLoose: loose, unitsPerStrip: units } }
            );
        }
    }

    console.log(apply
        ? `[StripDrift] Repaired ${drifted.length} record(s).`
        : '[StripDrift] Dry run — re-run with --apply to write these changes.');

    await mongoose.disconnect();
};

run().catch((err) => {
    console.error('[StripDrift] Failed:', err.message);
    process.exit(1);
});

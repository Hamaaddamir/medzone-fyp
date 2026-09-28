/**
 * One-time backfill: reassigns any existing 'Other'-categorised Medicine
 * whose name matches the brand-name keyword list in utils/categoryMap.js
 * (categorizeByKeyword) — mainly custom bulk-import rows that fell to
 * 'Other' by default before that categoriser existed (routes/bulkImport.js's
 * buildCustomMedicineDoc now runs it going forward; this is the backfill for
 * rows already committed before that fix).
 *
 * Only ever moves a medicine OFF 'Other' onto a real category — never the
 * reverse, and never touches anything not currently 'Other'. A name that
 * matches nothing (Qarshi/Hamdard/Hakeem herbal brands, or a real drug name
 * simply not in the curated keyword list — Xanax, Rivotril, Calpol, ...)
 * is left exactly as it was.
 *
 * Run:  node scripts/recategorizeOtherMedicines.js         (report only)
 *       node scripts/recategorizeOtherMedicines.js --apply (write)
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Medicine from '../models/Medicine.js';
import { categorizeByKeyword } from '../utils/categoryMap.js';

dotenv.config();

const apply = process.argv.includes('--apply');

const run = async () => {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);

    const others = await Medicine.find({ category: 'Other' }).select('name category pharmacistId').lean();
    if (others.length === 0) {
        console.log('[Recategorize] Nothing to do — no medicine is currently categorised "Other".');
        await mongoose.disconnect();
        return;
    }

    const reassigned = [];
    const stillOther = [];
    for (const m of others) {
        const category = categorizeByKeyword(m.name);
        if (category) reassigned.push({ ...m, newCategory: category });
        else stillOther.push(m);
    }

    console.log(`[Recategorize] ${others.length} medicine(s) currently "Other". ${reassigned.length} match a keyword and will move; ${stillOther.length} match nothing and stay "Other".\n`);

    console.log('-- Reassigning --');
    for (const m of reassigned) {
        console.log(`  "${m.name}"  Other -> ${m.newCategory}`);
        if (apply) {
            // runValidators — updateOne skips schema validation by default;
            // explicit here so a category value the enum doesn't actually
            // have (e.g. if this script and models/Medicine.js's enum ever
            // drift apart) fails loudly instead of writing silently.
            await Medicine.updateOne({ _id: m._id }, { $set: { category: m.newCategory } }, { runValidators: true });
        }
    }

    console.log('\n-- Staying "Other" (no keyword matched) --');
    for (const m of stillOther) {
        console.log(`  "${m.name}"`);
    }

    console.log(apply
        ? `\n[Recategorize] Reassigned ${reassigned.length} medicine(s).`
        : `\n[Recategorize] Dry run only — ${reassigned.length} would be reassigned. Re-run with --apply to write.`);
    await mongoose.disconnect();
};

run().catch((err) => {
    console.error('[Recategorize] Failed:', err);
    process.exit(1);
});

/**
 * Clear needsReview on catalogue rows that no longer need it.
 *
 *   node backend/scripts/clearStaleNeedsReview.js          # dry run
 *   node backend/scripts/clearStaleNeedsReview.js --apply  # writes
 *
 * `needsReview` means "neither the generic name nor the class could be
 * determined". A handful of rows carry a real category AND a confirmed
 * generic name yet are still flagged — they were classified by the original
 * build before the flag was recalculated, and the molecule cascade never saw
 * them because it only looks at rows whose category is unresolved.
 *
 * Idempotent: a row stops matching the filter once its flag is cleared.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

import MasterMedicine from '../models/MasterMedicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const apply = process.argv.includes('--apply');

const FILTER = {
    needsReview: true,
    genericName: { $nin: [null, ''] },
    category: { $nin: [null, '', 'Unclassified'] },
};

async function run() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }
    console.log(apply ? '=== APPLY ===\n' : '=== DRY RUN — nothing will be written ===\n');

    await mongoose.connect(process.env.MONGO_URI);

    const rows = await MasterMedicine.find(FILTER)
        .select('externalId name genericName category').lean();

    console.log(`Rows with a category AND a generic name but still flagged: ${rows.length}`);
    rows.slice(0, 40).forEach((r) => console.log(
        `   ${r.externalId}  ${String(r.name).padEnd(24)} ${String(r.genericName).padEnd(26)} ${r.category}`));
    if (rows.length > 40) console.log(`   ... and ${rows.length - 40} more`);

    if (!apply) {
        console.log(`\nWould clear needsReview on ${rows.length} row(s). Re-run with --apply.`);
        await mongoose.disconnect();
        process.exit(0);
    }

    const result = await MasterMedicine.updateMany(FILTER, { $set: { needsReview: false } });
    console.log(`\nCleared: ${result.modifiedCount}`);
    console.log(`Remaining in this state: ${await MasterMedicine.countDocuments(FILTER)}`);
    console.log(`Catalogue still flagged needsReview: ${await MasterMedicine.countDocuments({ needsReview: true })}`);

    await mongoose.disconnect();
    process.exit(0);
}

run().catch((err) => {
    console.error('Failed:', err);
    process.exit(1);
});

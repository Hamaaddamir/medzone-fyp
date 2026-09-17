/**
 * Batch A — one-time backfill for medicines created before Loose + Strip
 * existed.
 *
 * A document saved before unitsPerStrip/stockInStrips/stockLoose/loosePrice/
 * sellableLoose existed in the schema has them genuinely ABSENT from
 * storage — Mongoose's `default:` only applies when hydrating a document in
 * the app layer (reading `medicine.stockInStrips` off a fetched document
 * happily returns 0), it is never retroactively written to the database.
 * That distinction matters here because routes/cashier.js /sale runs its
 * atomic stock update as a MongoDB aggregation pipeline operating directly
 * on stored fields — `$unitsPerStrip` in an aggregation expression against a
 * document where that field is missing is NOT the same as 0, and arithmetic
 * on it does not degrade gracefully. Confirmed against the real database
 * before trusting this: `{ stockInStrips: 0 }` as a query filter matched
 * ZERO of 21 real pre-existing medicines that were missing the field
 * entirely, while `{ $exists: false }` found all 21 — a first pass of this
 * script that filtered on equality alone would have silently backfilled
 * nothing for any of them.
 *
 * This script does two independent, idempotent backfills:
 *
 *   1. stripPrice: price, for any document where stripPrice is still null
 *      (this one field predates the others and is never simply absent).
 *
 *   2. unitsPerStrip: 1, stockInStrips: stockQuantity, stockLoose: 0, for any
 *      document that has never been touched by Loose+Strip — stockInStrips
 *      and stockLoose each either missing or 0, with real stock sitting only
 *      in stockQuantity. "1 old unit" becomes "1 strip at the same price" —
 *      the POS shows a single quantity input (sellableLoose stays false)
 *      against the same effective price as before. Zero behaviour change for
 *      anything a manager hasn't explicitly configured. loosePrice is
 *      deliberately NOT backfilled — there is nothing to sell loose until a
 *      manager turns sellableLoose on and sets a loose price themselves.
 *
 * Catalogue-sourced medicines (masterId set) are already correctly populated
 * from Feature #1's /medicines/from-master flow, which always explicitly
 * includes these fields on create — explicitly provided fields are written
 * to storage even when they equal the schema default, so those documents
 * were never missing anything and backfill 2 leaves them untouched.
 *
 * Run manually, safe to re-run:
 *   node backend/scripts/migrateLooseStripStock.js
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

import Medicine from '../models/Medicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

async function migrate() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected.');

    // ─── Backfill 1: stripPrice from price ───────────────────────────────────
    const priceResult = await Medicine.updateMany(
        { stripPrice: null },
        [{ $set: { stripPrice: '$price' } }]
    );
    console.log(`stripPrice backfilled from price: ${priceResult.modifiedCount} document(s).`);

    // ─── Backfill 2: unitsPerStrip/stockInStrips/stockLoose ──────────────────
    // Absent-or-0 counts as "untouched" for both fields — $exists:false
    // covers a document old enough to never have had the field at all,
    // equals-0 covers one that was re-saved since (e.g. a no-op edit) but is
    // genuinely still at the default. All three fields are $set explicitly
    // (not just stockInStrips) so none of them can be missing from storage
    // going into the aggregation pipeline routes/cashier.js /sale runs.
    const missingOrZero = (field) => ({ $or: [{ [field]: { $exists: false } }, { [field]: 0 }] });
    const untouched = {
        $and: [missingOrZero('stockInStrips'), missingOrZero('stockLoose')],
        stockQuantity: { $gt: 0 },
    };
    const stockResult = await Medicine.updateMany(
        untouched,
        [{ $set: { unitsPerStrip: 1, stockInStrips: '$stockQuantity', stockLoose: 0 } }]
    );
    console.log(`unitsPerStrip/stockInStrips/stockLoose backfilled: ${stockResult.modifiedCount} document(s).`);

    // ─── Sanity check ─────────────────────────────────────────────────────
    // Re-reads every document through Mongoose (not a raw filter), so its own
    // `default:` correctly stands in for anything still absent — this check
    // is verifying the post-migration INVARIANT (as any normal reader of the
    // model would see it), not re-running the same absent-vs-zero query this
    // script just had to work around above.
    const all = await Medicine.find({}).select('stockQuantity stockInStrips stockLoose unitsPerStrip').lean();
    const mismatches = all.filter(
        (m) => (m.stockQuantity || 0) !== (m.stockInStrips || 0) * (m.unitsPerStrip || 1) + (m.stockLoose || 0)
    );
    if (mismatches.length > 0) {
        console.warn(`⚠ ${mismatches.length} document(s) have stockQuantity != stockInStrips * unitsPerStrip + stockLoose after migration:`);
        mismatches.slice(0, 10).forEach((m) => console.warn(`  - ${m._id}: qty=${m.stockQuantity} strips=${m.stockInStrips} units=${m.unitsPerStrip} loose=${m.stockLoose}`));
    } else {
        console.log(`Sanity check passed: stockQuantity matches stockInStrips * unitsPerStrip + stockLoose on all ${all.length} document(s).`);
    }

    await mongoose.disconnect();
    process.exit(0);
}

migrate().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});

/**
 * One-off: fill Medicine.genericName on existing inventory from the master
 * catalogue, so salt lookups work for medicines added by hand.
 *
 * Until the Add/Edit form gained a Generic Name field, a manually added
 * medicine had no way to carry one — so utils/saltLookup.js could never match
 * it and the customer page showed "not verified yet" for almost everything.
 *
 * Matching is deliberately strict: the medicine's name must equal a master
 * catalogue name exactly (case-insensitive), AND every catalogue row with that
 * name must agree on a single generic name. Anything ambiguous or unmatched is
 * left blank for the pharmacist to set, rather than guessed — a wrong generic
 * name would show one drug's pregnancy warning on another.
 *
 * Only ever fills an EMPTY genericName; never overwrites one already set.
 *
 * Run:  node backend/scripts/backfillGenericNames.js          (report only)
 *       node backend/scripts/backfillGenericNames.js --apply  (write)
 */
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Medicine from '../models/Medicine.js';
import MasterMedicine from '../models/MasterMedicine.js';
import { lookupSalt } from '../utils/saltLookup.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '..', '.env') });

const apply = process.argv.includes('--apply');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const run = async () => {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);

    const targets = await Medicine.find({
        $or: [{ genericName: { $exists: false } }, { genericName: '' }, { genericName: null }],
    }).select('name genericName pharmacistId');

    let filled = 0;
    const ambiguous = [];
    const unmatched = [];

    for (const med of targets) {
        const name = String(med.name || '').trim();
        if (!name) { unmatched.push('(unnamed)'); continue; }

        const rows = await MasterMedicine.find({
            name: new RegExp(`^${escapeRegex(name)}$`, 'i'),
            isArchived: { $ne: true },
        })
            .select('genericName')
            .lean();
        const generics = [...new Set(rows.map((r) => String(r.genericName || '').trim()).filter(Boolean))];

        if (generics.length === 0) { unmatched.push(name); continue; }
        if (generics.length > 1) { ambiguous.push(`${name} (${generics.join(' / ')})`); continue; }

        const [genericName] = generics;
        const salt = await lookupSalt(genericName);
        console.log(
            `  ${name.padEnd(24)} → ${genericName}` +
            `${salt ? '' : '   (no salt dictionary entry yet — still saved)'}`
        );
        if (apply) {
            // Guarded on the field still being empty, so a pharmacist who set
            // it while this ran is never overwritten.
            await Medicine.updateOne(
                { _id: med._id, $or: [{ genericName: { $exists: false } }, { genericName: '' }, { genericName: null }] },
                { $set: { genericName } }
            );
        }
        filled += 1;
    }

    console.log(`\n[GenericBackfill] ${targets.length} medicine(s) had no generic name.`);
    console.log(`[GenericBackfill] ${apply ? 'filled' : 'would fill'}: ${filled}`);
    if (ambiguous.length) console.log(`[GenericBackfill] ambiguous, left blank: ${ambiguous.join(', ')}`);
    if (unmatched.length) console.log(`[GenericBackfill] no catalogue match, left blank: ${[...new Set(unmatched)].join(', ')}`);
    if (!apply) console.log('[GenericBackfill] Dry run — re-run with --apply to write.');

    await mongoose.disconnect();
};

run().catch(async (err) => {
    console.error('[GenericBackfill] Failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});

/**
 * Apply the DRAP register matches to the master catalogue.
 *
 *   node backend/scripts/applyDrapEnrichment.js          # dry run, writes nothing
 *   node backend/scripts/applyDrapEnrichment.js --apply  # writes
 *
 * Source: data/drap_enrichment.json — the HIGH-confidence matches only.
 * data/drap_review.csv (medium) and data/drap_rejected.csv are reference
 * material for a pharmacist and are deliberately never read here.
 *
 * Per matched record, keyed on externalId:
 *   genericName            <- only when ours is empty. A pharmacist's own
 *                             value, or one already established, always wins.
 *   drapRegistrationNumber <- drapRegNo
 *   drapVerified           <- true
 *   barcode                <- first GTIN, when the record has any
 *   drapGtins              <- every GTIN the register lists, since 534
 *                             records carry more than one
 *   drapRegistrationStatus <- the registration's standing, as provenance
 *   needsReview            <- false, but only when this run filled the
 *                             generic name AND the row already carries a real
 *                             category. See the note on the cascade below.
 *
 * Idempotent: the generic name is only written into an empty field, the
 * archive of other values is unconditional but identical on a second run, and
 * needsReview is only cleared on the run that actually fills the name.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

import MasterMedicine from '../models/MasterMedicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const SOURCE = path.join(__dirname, '..', '..', 'data', 'drap_enrichment.json');
const BATCH_SIZE = 1000;
const apply = process.argv.includes('--apply');

// The brief asks for the original build's "category cascade" to be re-run for
// rows that are still Unclassified. That logic is not in this repository —
// docs/dataset.md does not exist, and docs/README_DATASET.md only describes
// the cascade in prose. Rather than invent a molecule-to-category mapping and
// silently stamp 3,555 rows with guessed therapeutic categories, this script
// applies the rule exactly as written: needsReview is cleared only where a
// real category is already present. Everything else keeps its review flag,
// which is the safe direction — a pharmacist still confirms it on the
// medicines they actually stock.
// Matches the register found but a human rejected. PK000017 is the A-Mal
// injection: same brand and same company as the A-Mal tablets, but the
// registered injection is Butamben, a local anaesthetic, not the tablets'
// antimalarial. The match is real, the brand is simply reused for a different
// drug — so writing that generic name onto this row would be wrong.
const EXCLUDED_EXTERNAL_IDS = new Set(['PK000017']);

const hasRealCategory = (category) => {
    const value = String(category || '').trim();
    return value !== '' && value.toLowerCase() !== 'unclassified';
};

const isEmpty = (value) => String(value ?? '').trim() === '';

async function run() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }
    if (!fs.existsSync(SOURCE)) {
        console.error(`Enrichment file not found: ${SOURCE}`);
        process.exit(1);
    }

    console.log(apply
        ? '=== APPLY — the catalogue will be written to ==='
        : '=== DRY RUN — nothing will be written ===\n');

    const records = JSON.parse(fs.readFileSync(SOURCE, 'utf8'));
    if (!Array.isArray(records) || records.length === 0) {
        console.error('Enrichment file is empty or not a JSON array — aborting.');
        process.exit(1);
    }
    console.log(`Enrichment records: ${records.length}`);

    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected.\n');

    // Read every target once, so the plan and the write agree on the state.
    const byExternalId = new Map();
    for (let i = 0; i < records.length; i += BATCH_SIZE) {
        const ids = records.slice(i, i + BATCH_SIZE).map((r) => r.externalId);
        const docs = await MasterMedicine.find({ externalId: { $in: ids } })
            // Every field the plan compares against must be selected, or it
            // reads as absent and gets rewritten on every run.
            .select('externalId name genericName category barcode needsReview '
                + 'drapRegistrationNumber drapVerified drapRegistrationStatus drapGtins')
            .lean();
        docs.forEach((d) => byExternalId.set(d.externalId, d));
    }

    const plan = [];
    const counts = {
        excluded: 0,
        notFound: 0,
        genericFilled: 0,
        genericSkipped: 0,
        barcodeSet: 0,
        barcodeNoGtin: 0,
        multiGtin: 0,
        reviewCleared: 0,
        reviewKeptNoCategory: 0,
        unchanged: 0,
    };

    for (const record of records) {
        if (EXCLUDED_EXTERNAL_IDS.has(record.externalId)) {
            counts.excluded += 1;
            console.log(`  excluded by review: ${record.externalId} ${record.name} -> "${record.genericName}"`);
            continue;
        }
        const current = byExternalId.get(record.externalId);
        if (!current) {
            counts.notFound += 1;
            continue;
        }

        const set = {};
        const before = {};

        const fillsGeneric = isEmpty(current.genericName) && !isEmpty(record.genericName);
        if (fillsGeneric) {
            before.genericName = current.genericName ?? null;
            set.genericName = record.genericName.trim();
            // Mirror of the seed script's derived lowercase search column.
            set.genericNameSearch = record.genericName.trim().toLowerCase();
            counts.genericFilled += 1;
        } else if (!isEmpty(current.genericName)) {
            counts.genericSkipped += 1;
        }

        if (!isEmpty(record.drapRegNo) && current.drapRegistrationNumber !== record.drapRegNo.trim()) {
            before.drapRegistrationNumber = current.drapRegistrationNumber ?? null;
            set.drapRegistrationNumber = record.drapRegNo.trim();
        }
        if (current.drapVerified !== true) {
            before.drapVerified = current.drapVerified ?? false;
            set.drapVerified = true;
        }

        const status = String(record.drapRegistrationStatus ?? '').trim();
        if (status && current.drapRegistrationStatus !== status) {
            before.drapRegistrationStatus = current.drapRegistrationStatus ?? null;
            set.drapRegistrationStatus = status;
        }

        const gtins = (Array.isArray(record.gtins) ? record.gtins : [])
            .map((g) => String(g).trim())
            .filter(Boolean);
        if (gtins.length > 0) {
            const gtin = gtins[0];
            if (current.barcode !== gtin) {
                before.barcode = current.barcode ?? null;
                set.barcode = gtin;
            }
            // Compared as a whole, so a re-run with the same list is a no-op.
            const existing = Array.isArray(current.drapGtins) ? current.drapGtins : [];
            if (existing.length !== gtins.length || existing.some((g, i) => g !== gtins[i])) {
                before.drapGtins = existing;
                set.drapGtins = gtins;
            }
            counts.barcodeSet += 1;
            if (gtins.length > 1) counts.multiGtin += 1;
        } else {
            counts.barcodeNoGtin += 1;
        }

        if (fillsGeneric) {
            if (hasRealCategory(current.category)) {
                if (current.needsReview !== false) {
                    before.needsReview = current.needsReview;
                    set.needsReview = false;
                }
                counts.reviewCleared += 1;
            } else {
                counts.reviewKeptNoCategory += 1;
            }
        }

        if (Object.keys(set).length === 0) {
            counts.unchanged += 1;
            continue;
        }
        plan.push({ externalId: record.externalId, name: current.name, category: current.category, before, set });
    }

    console.log('─── Plan ──────────────────────────────────');
    console.log(`Records in file                   : ${records.length}`);
    console.log(`  excluded by review              : ${counts.excluded}`);
    console.log(`  not found in the catalogue      : ${counts.notFound}`);
    console.log(`Documents that will change        : ${plan.length}`);
    console.log(`  already fully applied, no change: ${counts.unchanged}`);
    console.log('');
    console.log(`genericName filled (was empty)    : ${counts.genericFilled}`);
    console.log(`genericName skipped (already set) : ${counts.genericSkipped}`);
    console.log(`barcode set from first GTIN       : ${counts.barcodeSet}`);
    console.log(`  no GTIN in the record, left null: ${counts.barcodeNoGtin}`);
    console.log(`  records with >1 GTIN kept in drapGtins: ${counts.multiGtin}`);
    console.log(`needsReview cleared               : ${counts.reviewCleared}`);
    console.log(`  kept true, still Unclassified   : ${counts.reviewKeptNoCategory}`);
    console.log('────────────────────────────────────────────');

    const sample = plan.slice(0, 10);
    if (sample.length > 0) {
        console.log('\n─── Sample, first 10 ──────────────────────');
        sample.forEach((p) => {
            console.log(`\n  ${p.externalId}  ${p.name}   [category: ${p.category}]`);
            Object.keys(p.set).forEach((field) => {
                const from = field in p.before ? JSON.stringify(p.before[field]) : '(unchanged)';
                console.log(`     ${field.padEnd(22)} ${from}  ->  ${JSON.stringify(p.set[field])}`);
            });
        });
        console.log('\n────────────────────────────────────────────');
    }

    if (!apply) {
        console.log('\nDry run only. Re-run with --apply to write these changes.');
        await mongoose.disconnect();
        process.exit(0);
    }

    let written = 0;
    for (let i = 0; i < plan.length; i += BATCH_SIZE) {
        const ops = plan.slice(i, i + BATCH_SIZE).map((p) => ({
            updateOne: {
                filter: { externalId: p.externalId },
                update: { $set: p.set },
            },
        }));
        if (ops.length === 0) continue;
        const result = await MasterMedicine.bulkWrite(ops, { ordered: false });
        written += result.modifiedCount || 0;
        console.log(`Written ${Math.min(i + BATCH_SIZE, plan.length)} / ${plan.length} ...`);
    }

    console.log('\n─── Result ────────────────────────────────');
    console.log(`Documents modified                : ${written}`);
    console.log(`Catalogue with a generic name     : ${await MasterMedicine.countDocuments({ genericName: { $nin: [null, ''] } })}`);
    console.log(`Catalogue with a barcode          : ${await MasterMedicine.countDocuments({ barcode: { $nin: [null, ''] } })}`);
    console.log(`DRAP verified                     : ${await MasterMedicine.countDocuments({ drapVerified: true })}`);
    console.log(`Still flagged needsReview         : ${await MasterMedicine.countDocuments({ needsReview: true })}`);
    console.log('────────────────────────────────────────────');

    await mongoose.disconnect();
    process.exit(0);
}

run().catch((err) => {
    console.error('DRAP enrichment failed:', err);
    process.exit(1);
});

/**
 * Give a category to catalogue rows that the DRAP enrichment just gave a
 * molecule to.
 *
 *   node backend/scripts/cascadeCategoryFromMolecule.js          # dry run
 *   node backend/scripts/cascadeCategoryFromMolecule.js --apply  # writes
 *
 * Why this keys on the molecule and not on drugClass:
 * the original dataset build's cascade was "molecule, then class, then
 * keyword". Its class step already ran to completion — every row in the
 * catalogue that has a `drugClass` also has a category, and the 12,875 rows
 * still unclassified have no drugClass at all. So there is nothing left for a
 * class-based pass to do. What changed is that DRAP filled `genericName` on
 * 3,628 rows, which makes the cascade's FIRST step runnable on them for the
 * first time.
 *
 * Where the mapping comes from:
 * nowhere new. It is read back out of the catalogue itself — the categories
 * the original build already assigned to rows that share the same molecule.
 * "paracetamol" resolves to "Painkiller / Antipyretic" because 189 existing
 * rows say so. No mapping is invented here, and no molecule the build never
 * classified gets a guess.
 *
 * A molecule is only used when its existing rows agree (one category, or one
 * holding at least AGREEMENT_THRESHOLD of them). Seven molecules disagree
 * with themselves — the build appears to have filed eye drops under Eye / ENT
 * and creams under Topical / Dermatology regardless of the drug — and those
 * are skipped rather than resolved by majority.
 *
 * Per updated row:
 *   category                    <- the agreed category for its molecule
 *   classificationSource.category <- 'molecule', the same marker the original
 *                                  build used, so the basis stays recorded
 *   needsReview                 <- false, since a confirmed salt name plus a
 *                                  category is what the flag was waiting for
 *
 * Idempotent: a row stops being a target the moment it has a category.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

import MasterMedicine from '../models/MasterMedicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const apply = process.argv.includes('--apply');
const BATCH_SIZE = 1000;

// A molecule's existing rows must be this consistent before the category is
// reused. Below it, the molecule is left alone.
const AGREEMENT_THRESHOLD = 0.8;

const UNSET_CATEGORY = [null, '', 'Unclassified'];
const SET = { $nin: [null, ''] };

async function run() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }

    console.log(apply
        ? '=== APPLY — the catalogue will be written to ===\n'
        : '=== DRY RUN — nothing will be written ===\n');

    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected.\n');

    // ─── 1. Learn the mapping from rows the build already classified ────────
    const grouped = await MasterMedicine.aggregate([
        { $match: { genericName: SET, category: { $nin: UNSET_CATEGORY } } },
        { $group: { _id: { molecule: { $toLower: '$genericName' }, category: '$category' }, n: { $sum: 1 } } },
        { $group: { _id: '$_id.molecule', categories: { $push: { category: '$_id.category', n: '$n' } }, total: { $sum: '$n' } } },
    ]);

    const mapping = new Map();
    const ambiguous = [];
    grouped.forEach((row) => {
        const sorted = [...row.categories].sort((a, b) => b.n - a.n);
        const top = sorted[0];
        if (sorted.length === 1 || top.n / row.total >= AGREEMENT_THRESHOLD) {
            mapping.set(row._id, { category: top.category, evidence: row.total });
        } else {
            ambiguous.push({ molecule: row._id, categories: sorted });
        }
    });

    console.log('─── Mapping learned from the catalogue ────');
    console.log(`Molecules already classified      : ${grouped.length}`);
    console.log(`  usable (rows agree)             : ${mapping.size}`);
    console.log(`  ambiguous, skipped              : ${ambiguous.length}`);
    ambiguous.forEach((a) => console.log(
        `     ${a.molecule.padEnd(30)} ${a.categories.map((c) => `${c.category}(${c.n})`).join('  ')}`));
    console.log('────────────────────────────────────────────\n');

    // ─── 2. Work out what would change ──────────────────────────────────────
    const targets = await MasterMedicine.find({
        category: { $in: UNSET_CATEGORY },
        genericName: SET,
    }).select('externalId name genericName category needsReview classificationSource').lean();

    const plan = [];
    const unresolved = new Map();
    const byCategory = new Map();
    let reviewCleared = 0;

    targets.forEach((doc) => {
        const molecule = String(doc.genericName).trim().toLowerCase();
        const hit = mapping.get(molecule);
        if (!hit) {
            unresolved.set(molecule, (unresolved.get(molecule) || 0) + 1);
            return;
        }

        const set = {
            category: hit.category,
            'classificationSource.category': 'molecule',
        };
        // The flag exists because neither the molecule nor the class was
        // known. Both halves are now answered for this row.
        if (doc.needsReview !== false) {
            set.needsReview = false;
            reviewCleared += 1;
        }

        byCategory.set(hit.category, (byCategory.get(hit.category) || 0) + 1);
        plan.push({
            externalId: doc.externalId,
            name: doc.name,
            molecule: doc.genericName,
            before: {
                category: doc.category ?? null,
                needsReview: doc.needsReview,
                classificationSource: doc.classificationSource?.category ?? null,
            },
            set,
            evidence: hit.evidence,
        });
    });

    console.log('─── Plan ──────────────────────────────────');
    console.log(`Rows with a molecule but no category : ${targets.length}`);
    console.log(`  will get a category                : ${plan.length}`);
    console.log(`  molecule never classified, skipped : ${targets.length - plan.length}`);
    console.log(`  of the updated, needsReview cleared : ${reviewCleared}`);
    console.log('────────────────────────────────────────────');

    if (byCategory.size > 0) {
        console.log('\nCategories that would be assigned:');
        [...byCategory.entries()].sort((a, b) => b[1] - a[1])
            .forEach(([c, n]) => console.log(`   ${String(c).padEnd(34)} ${n}`));
    }

    if (unresolved.size > 0) {
        console.log(`\nLargest unresolved molecules (left untouched), ${unresolved.size} distinct:`);
        [...unresolved.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
            .forEach(([m, n]) => console.log(`   ${String(m).padEnd(40)} ${n} rows`));
    }

    const sample = plan.slice(0, 10);
    if (sample.length > 0) {
        console.log('\n─── Sample, first 10 ──────────────────────');
        sample.forEach((p) => {
            console.log(`\n  ${p.externalId}  ${p.name}   [${p.molecule}]`);
            console.log(`     category        ${JSON.stringify(p.before.category)}  ->  ${JSON.stringify(p.set.category)}   (${p.evidence} existing rows agree)`);
            if ('needsReview' in p.set) {
                console.log(`     needsReview     ${p.before.needsReview}  ->  false`);
            }
            console.log(`     source.category ${JSON.stringify(p.before.classificationSource)}  ->  "molecule"`);
        });
        console.log('\n────────────────────────────────────────────');
    }

    if (!apply) {
        console.log('\nDry run only. Re-run with --apply to write these changes.');
        await mongoose.disconnect();
        process.exit(0);
    }

    // ─── 3. Write ───────────────────────────────────────────────────────────
    let modified = 0;
    for (let i = 0; i < plan.length; i += BATCH_SIZE) {
        const ops = plan.slice(i, i + BATCH_SIZE).map((p) => ({
            updateOne: { filter: { externalId: p.externalId }, update: { $set: p.set } },
        }));
        if (ops.length === 0) continue;
        const result = await MasterMedicine.bulkWrite(ops, { ordered: false });
        modified += result.modifiedCount || 0;
        console.log(`Written ${Math.min(i + BATCH_SIZE, plan.length)} / ${plan.length} ...`);
    }

    console.log('\n─── Result ────────────────────────────────');
    console.log(`Documents modified                : ${modified}`);
    console.log(`Catalogue with a real category    : ${await MasterMedicine.countDocuments({ category: { $nin: UNSET_CATEGORY } })}`);
    console.log(`Still Unclassified                : ${await MasterMedicine.countDocuments({ category: { $in: UNSET_CATEGORY } })}`);
    console.log(`Still flagged needsReview         : ${await MasterMedicine.countDocuments({ needsReview: true })}`);
    console.log('────────────────────────────────────────────');

    await mongoose.disconnect();
    process.exit(0);
}

run().catch((err) => {
    console.error('Category cascade failed:', err);
    process.exit(1);
});

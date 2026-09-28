/**
 * Replace the master catalogue with the cleaned 10,001-record dataset.
 *
 *   node backend/scripts/reseedMasterMedicines10k.js          # dry run, writes nothing
 *   node backend/scripts/reseedMasterMedicines10k.js --apply  # writes
 *
 * Two things happen:
 *   1. Every record in data/medzone_medicines_seed_10k.json is upserted on
 *      `externalId` and marked active.
 *   2. Every record already in the collection but NOT in
 *      data/kept_external_ids.json is ARCHIVED — isArchived: true plus a
 *      timestamp. Nothing is ever deleted: a pharmacy may already have copied
 *      one of those rows into its own inventory, and that Medicine keeps its
 *      `masterId` pointing at this record. Deleting would orphan real stock.
 *      Archiving only hides the row from catalogue search.
 *
 * Idempotent: a second run reports zero changes.
 *
 * This is the successor to seedMasterMedicines.js, which seeds the original
 * 18,706-record file. That script is left in place for a first-time setup of
 * the old dataset; this one is what brings a database to the current one.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

import MasterMedicine from '../models/MasterMedicine.js';
import Medicine from '../models/Medicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SEED_FILE = path.join(DATA_DIR, 'medzone_medicines_seed_10k.json');
const KEPT_FILE = path.join(DATA_DIR, 'kept_external_ids.json');
const BATCH_SIZE = 1000;

const apply = process.argv.includes('--apply');

/**
 * Map one seed record to a MasterMedicine document. Mirrors
 * seedMasterMedicines.js, plus the three quality flags this dataset adds and
 * the active-state fields. Only derives what the JSON doesn't carry: the two
 * lowercase search mirrors.
 */
const toMasterMedicineDoc = (row) => ({
    externalId: row.externalId,
    name: row.name,
    searchName: row.searchName,
    genericName: row.genericName ?? null,
    drugClass: row.drugClass ?? null,
    manufacturer: row.manufacturer ?? 'Unknown',
    strength: row.strength ?? '',
    category: row.category ?? 'Unclassified',
    dosageForm: row.dosageForm ?? '',
    genericNameSearch: row.genericName ? row.genericName.toLowerCase() : null,
    manufacturerSearch: row.manufacturer ? row.manufacturer.toLowerCase() : null,
    packSize: row.packSize ?? '',
    packagingType: row.packagingType ?? 'single_or_unknown',
    stripsPerPack: row.stripsPerPack ?? 1,
    unitsPerStrip: row.unitsPerStrip ?? 1,
    volumeMl: row.volumeMl ?? null,
    weightG: row.weightG ?? null,
    pricePerStrip: row.pricePerStrip ?? 0,
    pricePerUnit: row.pricePerUnit ?? 0,
    suggestedLoosePrice: row.suggestedLoosePrice ?? 0,
    sellableLoose: row.sellableLoose ?? false,
    prescriptionRequired: row.prescriptionRequired ?? false,
    isControlledDrug: row.isControlledDrug ?? false,
    barcode: row.barcode ?? null,
    classificationSource: {
        generic: row.classificationSource?.generic ?? null,
        category: row.classificationSource?.category ?? null,
        prescription: row.classificationSource?.prescription ?? null,
    },
    needsReview: row.needsReview ?? false,
    priceSuspect: row.priceSuspect ?? false,
    packagingConfident: row.packagingConfident ?? true,
    packagingInferred: row.packagingInferred ?? false,
    strengthAmbiguous: row.strengthAmbiguous ?? false,
    needsDrapCheck: row.needsDrapCheck ?? false,
    dataQuality: row.dataQuality ?? 'B',
    sourceUrl: row.sourceUrl ?? '',
    // A record can come back in a later dataset, so re-seeding clears any
    // earlier archive rather than leaving a stale timestamp behind.
    isArchived: false,
    archivedAt: null,
});

const readJsonArray = (file, label) => {
    if (!fs.existsSync(file)) {
        console.error(`${label} not found: ${file}`);
        process.exit(1);
    }
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(rows) || rows.length === 0) {
        console.error(`${label} is empty or not a JSON array — aborting.`);
        process.exit(1);
    }
    return rows;
};

async function run() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }

    console.log(apply ? '=== APPLY — the database will be written to ===' : '=== DRY RUN — nothing will be written ===\n');

    const rows = readJsonArray(SEED_FILE, 'Seed file');
    const keptIds = readJsonArray(KEPT_FILE, 'Kept-id file');
    const kept = new Set(keptIds);
    console.log(`Seed file : ${rows.length} records`);
    console.log(`Kept ids  : ${kept.size}`);

    // A seed record outside the kept list would be upserted as active and then
    // immediately archived by step 2 — the two inputs disagree, so stop.
    const seedOutsideKept = rows.filter((r) => !kept.has(r.externalId));
    if (seedOutsideKept.length > 0) {
        console.error(`\n${seedOutsideKept.length} seed record(s) are not in the kept-id list — the two files disagree. Aborting.`);
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected.\n');

    // ─── What the run would do ──────────────────────────────────────────────
    const before = await MasterMedicine.countDocuments();
    const existingIds = new Set(await MasterMedicine.distinct('externalId'));

    const toInsert = rows.filter((r) => !existingIds.has(r.externalId)).length;
    const toUpdate = rows.length - toInsert;
    const reactivating = await MasterMedicine.countDocuments({
        externalId: { $in: [...kept] },
        isArchived: true,
    });

    const archiveFilter = { externalId: { $nin: [...kept] } };
    const toArchiveTotal = await MasterMedicine.countDocuments(archiveFilter);
    const alreadyArchived = await MasterMedicine.countDocuments({ ...archiveFilter, isArchived: true });
    const newlyArchived = toArchiveTotal - alreadyArchived;

    // The safety check this whole approach exists for: how much pharmacy stock
    // points at a record that is about to be archived.
    const archiveDocs = await MasterMedicine.find(archiveFilter).select('_id externalId name').lean();
    const archiveObjectIds = archiveDocs.map((d) => d._id);
    const referenced = await Medicine.find({ masterId: { $in: archiveObjectIds } })
        .select('name masterId pharmacistId')
        .lean();
    const referencedMasterIds = new Set(referenced.map((m) => String(m.masterId)));

    console.log('─── Plan ──────────────────────────────────');
    console.log(`Catalogue records now          : ${before}`);
    console.log(`Upsert from file               : ${rows.length}`);
    console.log(`  of which update in place     : ${toUpdate}`);
    console.log(`  of which insert as new       : ${toInsert}`);
    console.log(`  currently archived, reactivated: ${reactivating}`);
    console.log(`To archive (not in kept list)  : ${toArchiveTotal}`);
    console.log(`  already archived, no change  : ${alreadyArchived}`);
    console.log(`  newly archived this run      : ${newlyArchived}`);
    console.log(`To-archive records referenced by pharmacy inventory: ${referencedMasterIds.size}`);
    if (referenced.length > 0) {
        console.log(`  ${referenced.length} Medicine document(s) affected — they keep working; only catalogue search hides the master record:`);
        const byId = new Map(archiveDocs.map((d) => [String(d._id), d]));
        referenced.slice(0, 20).forEach((m) => {
            const master = byId.get(String(m.masterId));
            console.log(`    - "${m.name}" -> ${master?.externalId} ${master?.name}`);
        });
        if (referenced.length > 20) console.log(`    ... and ${referenced.length - 20} more`);
    }
    console.log(`Records deleted                : 0 (this script never deletes)`);
    console.log('────────────────────────────────────────────');

    if (!apply) {
        console.log('\nDry run only. Re-run with --apply to write these changes.');
        await mongoose.disconnect();
        process.exit(0);
    }

    // ─── 1. Upsert the new catalogue ────────────────────────────────────────
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors = [];

    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const batch = rows.slice(i, i + BATCH_SIZE);
        const ops = [];
        for (const row of batch) {
            if (!row.externalId) {
                skipped += 1;
                errors.push(`Row missing externalId near index ${i}: ${row.name ?? '(no name)'}`);
                continue;
            }
            ops.push({
                updateOne: {
                    filter: { externalId: row.externalId },
                    update: { $set: toMasterMedicineDoc(row) },
                    upsert: true,
                },
            });
        }
        if (ops.length === 0) continue;

        try {
            const result = await MasterMedicine.bulkWrite(ops, { ordered: false });
            inserted += result.upsertedCount || 0;
            updated += result.modifiedCount || 0;
        } catch (err) {
            // ordered: false — one bad document doesn't stop the batch.
            const writeErrors = err.writeErrors || [];
            skipped += writeErrors.length;
            writeErrors.forEach((we) => errors.push(`externalId ${batch[we.index]?.externalId}: ${we.errmsg}`));
            if (err.result) {
                inserted += err.result.upsertedCount || 0;
                updated += err.result.modifiedCount || 0;
            }
        }
        console.log(`Upserted ${Math.min(i + BATCH_SIZE, rows.length)} / ${rows.length} ...`);
    }

    // ─── 2. Archive everything the new dataset dropped ──────────────────────
    // Guarded on isArchived so a second run matches nothing and the original
    // archivedAt timestamp is never overwritten.
    const archiveResult = await MasterMedicine.updateMany(
        { ...archiveFilter, isArchived: { $ne: true } },
        { $set: { isArchived: true, archivedAt: new Date() } }
    );

    const activeAfter = await MasterMedicine.countDocuments({ isArchived: { $ne: true } });
    const archivedAfter = await MasterMedicine.countDocuments({ isArchived: true });
    const totalAfter = await MasterMedicine.countDocuments();

    console.log('\n─── Result ────────────────────────────────');
    console.log(`Inserted  : ${inserted}`);
    console.log(`Updated   : ${updated}`);
    console.log(`Skipped   : ${skipped}`);
    console.log(`Archived  : ${archiveResult.modifiedCount}`);
    console.log(`Deleted   : 0`);
    console.log(`Now active: ${activeAfter}`);
    console.log(`Archived  : ${archivedAfter}`);
    console.log(`Total     : ${totalAfter} (was ${before})`);
    console.log('────────────────────────────────────────────');

    if (errors.length > 0) {
        console.log(`\n${errors.length} row(s) had problems (showing up to 20):`);
        errors.slice(0, 20).forEach((e) => console.log(`  - ${e}`));
    }

    await mongoose.disconnect();
    process.exit(errors.length > 0 && inserted + updated === 0 ? 1 : 0);
}

run().catch((err) => {
    console.error('Reseed failed:', err);
    process.exit(1);
});

/**
 * Seed the shared MasterMedicine catalogue from data/medzone_medicines_seed.json.
 *
 * This is reference data, not any pharmacy's inventory (see
 * docs/BUILD_BRIEF_feature1_medicine_catalogue.md §1). Run it manually — it is
 * never invoked on server boot.
 *
 *   node backend/scripts/seedMasterMedicines.js
 *
 * Idempotent: upserts on `externalId`, so re-running it updates existing rows
 * (e.g. a refreshed price snapshot) instead of duplicating them. Safe to run
 * as many times as needed.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

import MasterMedicine from '../models/MasterMedicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Script lives in backend/scripts/ — .env is one level up, in backend/.
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const SEED_FILE = path.join(__dirname, '..', '..', 'data', 'medzone_medicines_seed.json');
const BATCH_SIZE = 1000;

/**
 * Map one seed record to a MasterMedicine document. Whatever the JSON leaves
 * out falls to the schema's own default — this function only derives fields
 * the JSON doesn't carry directly (the two lowercase search mirrors).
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
    // Derived, not present in the JSON — see MasterMedicine.js. Used so a
    // prefix regex search can stay index-backed instead of scanning.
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
    dataQuality: row.dataQuality ?? 'B',
    sourceUrl: row.sourceUrl ?? '',
});

async function seed() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }

    if (!fs.existsSync(SEED_FILE)) {
        console.error(`Seed file not found: ${SEED_FILE}`);
        process.exit(1);
    }

    console.log(`Reading ${SEED_FILE} ...`);
    // 15MB — parsed once, held in memory as an array of upsert operations.
    // Not streamed: at 18,706 rows this is a one-shot admin script, not a hot
    // path, and streaming would add complexity with no real benefit here.
    const raw = fs.readFileSync(SEED_FILE, 'utf8');
    const rows = JSON.parse(raw);

    if (!Array.isArray(rows) || rows.length === 0) {
        console.error('Seed file is empty or not a JSON array — aborting.');
        process.exit(1);
    }
    console.log(`Loaded ${rows.length} records.`);

    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected.');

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
            // ordered: false means one bad doc in the batch doesn't stop the
            // rest — collect what MongoDB reports and keep going.
            const writeErrors = err.writeErrors || [];
            skipped += writeErrors.length;
            writeErrors.forEach((we) => errors.push(`externalId ${batch[we.index]?.externalId}: ${we.errmsg}`));
            const succeededInBatch = ops.length - writeErrors.length;
            if (err.result) {
                inserted += err.result.upsertedCount || 0;
                updated += err.result.modifiedCount || 0;
            }
            if (!err.result && succeededInBatch > 0) {
                // Fallback: driver didn't report partial counts, assume the rest went through.
                updated += succeededInBatch;
            }
        }

        console.log(`Processed ${Math.min(i + BATCH_SIZE, rows.length)} / ${rows.length} ...`);
    }

    console.log('\n─── Summary ───────────────────────────────');
    console.log(`Inserted: ${inserted}`);
    console.log(`Updated:  ${updated}`);
    console.log(`Skipped:  ${skipped}`);
    console.log('────────────────────────────────────────────');

    if (errors.length > 0) {
        console.log(`\n${errors.length} row(s) had problems (showing up to 20):`);
        errors.slice(0, 20).forEach((e) => console.log(`  - ${e}`));
    }

    await mongoose.disconnect();
    process.exit(errors.length > 0 && inserted + updated === 0 ? 1 : 0);
}

seed().catch((err) => {
    console.error('Seeding failed:', err);
    process.exit(1);
});

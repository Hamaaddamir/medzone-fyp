/**
 * Seed the SaltDictionary collection from data/salt_dictionary.json.
 *
 * Idempotent: upserts on saltName, so re-running updates existing entries
 * rather than duplicating them. Entries whose content is already identical are
 * counted as skipped and not rewritten.
 *
 * Run manually — never on server start:
 *     node backend/scripts/seedSaltDictionary.js
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import SaltDictionary from '../models/SaltDictionary.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '..', '.env') });

const DATA_FILE = path.resolve(here, '..', '..', 'data', 'salt_dictionary.json');

const FIELDS = [
    'saltName', 'aliases', 'drugClass', 'descriptionTemplate', 'uses',
    'sideEffects', 'pregnancyWarning', 'warnings', 'requiresPrescription', 'isControlled',
];

const cleanList = (value) =>
    Array.isArray(value) ? value.map((v) => String(v).trim()).filter(Boolean) : [];

const toDoc = (row) => ({
    saltName: String(row.saltName || '').trim(),
    aliases: cleanList(row.aliases),
    drugClass: String(row.drugClass || '').trim(),
    descriptionTemplate: String(row.descriptionTemplate || '').trim(),
    uses: cleanList(row.uses),
    sideEffects: cleanList(row.sideEffects),
    pregnancyWarning: String(row.pregnancyWarning || '').trim(),
    warnings: cleanList(row.warnings),
    requiresPrescription: row.requiresPrescription === true,
    isControlled: row.isControlled === true,
});

const sameContent = (existing, doc) =>
    FIELDS.every((f) => JSON.stringify(existing[f] ?? null) === JSON.stringify(doc[f] ?? null));

const run = async () => {
    const rows = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!Array.isArray(rows)) throw new Error('salt_dictionary.json must be an array');

    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);
    // Make sure the unique index exists before upserting against it.
    await SaltDictionary.init();

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const invalid = [];

    for (const row of rows) {
        const doc = toDoc(row);
        if (!doc.saltName || !doc.descriptionTemplate) {
            invalid.push(row?.saltName || '(no saltName)');
            skipped += 1;
            continue;
        }

        const existing = await SaltDictionary.findOne({ saltName: doc.saltName }).lean();
        if (existing && sameContent(existing, doc)) {
            skipped += 1;
            continue;
        }

        await SaltDictionary.updateOne({ saltName: doc.saltName }, { $set: doc }, { upsert: true });
        if (existing) updated += 1;
        else inserted += 1;
    }

    console.log(`[SaltDictionary] ${rows.length} entries read from ${path.relative(process.cwd(), DATA_FILE)}`);
    console.log(`[SaltDictionary] inserted: ${inserted}  updated: ${updated}  skipped: ${skipped}`);
    if (invalid.length) console.log(`[SaltDictionary] skipped as invalid: ${invalid.join(', ')}`);

    await mongoose.disconnect();
};

run().catch(async (err) => {
    console.error('[SaltDictionary] Seed failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});

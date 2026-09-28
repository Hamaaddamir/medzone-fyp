/**
 * Batch F1 — move every medicine onto the base-unit model.
 *
 *   node backend/scripts/migrateToBaseUnits.js          # dry run
 *   node backend/scripts/migrateToBaseUnits.js --apply  # writes
 *
 * Additive. `stockInBase` and `packLevels` are filled in alongside the
 * existing strip/loose pools, which are left exactly as they are — the POS,
 * checkout, storefront, stock adjustments and FEFO all still read them, and
 * nothing about a sale or a receipt changes in this batch.
 *
 * Three derivations, all from data already on the record:
 *
 *   baseUnit     from dosageForm, per DOSAGE_FORM_TO_BASE_UNIT below.
 *   packLevels   always a base level; a Strip level only when unitsPerStrip
 *                is above 1. No Box level — nothing in existing data maps to
 *                one, so it stays manual.
 *   stockInBase  stockInStrips * unitsPerStrip + stockLoose, falling back to
 *                the legacy stockQuantity when neither pool was ever written.
 *
 * MedicineBatch quantities are converted with the same multiplier, because
 * what quantityReceived/quantityRemaining COUNT changes from strips to base
 * units here. How they are consumed is Batch F2's problem, untouched.
 *
 * Idempotent: a medicine that already has packLevels is skipped.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

import Medicine from '../models/Medicine.js';
import MedicineBatch from '../models/MedicineBatch.js';
import MasterMedicine from '../models/MasterMedicine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

// ─── Batch F2 guard ─────────────────────────────────────────────────────────
// Batch F2 made routes/purchases.js /receive write MedicineBatch rows in
// base units DIRECTLY, stamping baseUnitsConverted: true at creation (see the
// note on that field in models/MedicineBatch.js). From that point on, a row
// with baseUnitsConverted: false can only be a strip-era row this script
// itself hasn't converted yet — never a fresh receipt slipping through.
//
// Re-running this script after F2 has landed is still SAFE in that sense, but
// it should never happen by accident once the batch is done: the whole point
// of this script was the one-time F1 conversion, and leaving it runnable
// without a second thought invites exactly the "ran it again, doubled every
// batch" mistake the flag exists to prevent. F2_LANDED is flipped by hand
// when that batch merges — never inferred from the database — and once it
// is, the script refuses to run at all unless told explicitly that this is
// a deliberate, reviewed exception.
const F2_LANDED = true;
if (F2_LANDED && !process.argv.includes('--i-know-f2-has-landed')) {
    console.error(
        'Batch F2 has landed: routes/purchases.js /receive now writes\n'
        + 'MedicineBatch rows in base units directly, stamping\n'
        + 'baseUnitsConverted: true at creation. This script exists only to\n'
        + 'convert strip-era rows (baseUnitsConverted: false) that predate F2 —\n'
        + 'there should be none left. Re-run with --i-know-f2-has-landed only if\n'
        + "you have confirmed that's genuinely still the case."
    );
    process.exit(1);
}

const apply = process.argv.includes('--apply');
// --sample=N widens the before/after listing when reviewing a dry run.
const sampleArg = process.argv.find((a) => a.startsWith('--sample='));
const SAMPLE = sampleArg ? Math.max(1, parseInt(sampleArg.split('=')[1], 10) || 10) : 10;

// Derived from the 10,001-record catalogue rather than invented. packagingType
// adds nothing — Syrup, Drops and Topical are all "liquid_or_tube" — so the
// dosage form carries it, except for injections where the pack size does.
const DOSAGE_FORM_TO_BASE_UNIT = {
    Tablet: 'Tablet',
    Capsule: 'Capsule',
    Syrup: 'Bottle',        // 100% liquid_or_tube, sized in ml
    Drops: 'Bottle',        // same
    Topical: 'Tube',        // liquid_or_tube but sized in GRAMS — tubes
    Sachet: 'Sachet',
    Inhalation: 'Unit',     // the enum has no inhaler
    Suppository: 'Unit',    // nor a suppository
};

/** Injections split on the pack size text: "10 Ampx1ml" vs "5 Vial". */
function injectionBaseUnit(packSize) {
    const text = String(packSize || '').toLowerCase();
    if (/\bamp/.test(text)) return 'Ampoule';            // 14.3% of injections
    if (/\bvial/.test(text)) return 'Vial';              // 82.9%
    if (/\bpfs\b|pre.?fill|syringe/.test(text)) return 'Unit'; // 2.0%, no enum value
    return 'Vial';                                        // 0.9% unmarked; the usual container
}

// The eight legacy medicines whose dosage form no catalogue row could settle,
// resolved one by one from the pharmacist's own record and confirmed by the
// project owner. All eight have unitsPerStrip 1, so this only decides the
// label — none of them gains a Strip level either way.
const LEGACY_BASE_UNIT = {
    // image is "voltaren-gel", description is about joints and muscles
    Voltaren: 'Tube',
    // 4 of 5 catalogue rows are tablets; the description is systemic
    Brufen: 'Tablet',
    // catalogue has tablets and drops; the description is seizures and panic
    Rivotril: 'Tablet',
    // catalogue has tablets and a syrup; the pharmacist's photo is tablets
    Amoxil: 'Tablet',
    // catalogue splits syrup/tablet; priced per single unit at Rs 38
    Motilium: 'Tablet',
    // The catalogue's majority says Tablet, but the real product (Getz) is
    // capsules, which is what the pharmacist is holding. Overridden knowingly.
    Risek: 'Capsule',
    // TIE: the catalogue has two syrups and two tablets for this brand and
    // nothing else separates them. Called as Tablet because it is priced per
    // single unit as an adult antibiotic. LOW CONFIDENCE — a pharmacist should
    // confirm this one against the pack and correct it if it is the syrup.
    Azomax: 'Tablet',
    // Suprax: deliberately absent. No catalogue row, and cefixime is sold as
    // both capsules and syrup — there is no evidence here to choose, so its
    // baseUnit is left unset for a pharmacist to fill in.
};

const fromForm = (form, packSize) => {
    const f = String(form || '').trim();
    if (!f) return null;
    if (f === 'Injection') return injectionBaseUnit(packSize);
    return DOSAGE_FORM_TO_BASE_UNIT[f] || null;
};

/**
 * Most inventory rows predate the catalogue and carry no dosageForm of their
 * own. The catalogue knows the same brands, so the form is looked up there:
 * first the row this medicine was copied from, then an exact brand-name match
 * where every catalogue row for that name agrees. A brand sold in more than
 * one form (Motilium as both syrup and tablet) is left to LEGACY_BASE_UNIT.
 */
const baseUnitFor = (med, catalogue) => {
    if (med.baseUnit) return { unit: med.baseUnit, via: 'already set' };

    const own = fromForm(med.dosageForm, med.packSize);
    if (own) return { unit: own, via: `own dosageForm (${med.dosageForm})` };

    const master = catalogue.byId.get(String(med.masterId || ''));
    if (master) {
        const unit = fromForm(master.dosageForm, master.packSize);
        if (unit) return { unit, via: `catalogue row it was copied from (${master.dosageForm})` };
    }

    const rows = catalogue.byName.get(String(med.name || '').trim().toLowerCase()) || [];
    const forms = [...new Set(rows.map((r) => r.dosageForm).filter(Boolean))];
    if (forms.length === 1) {
        const unit = fromForm(forms[0], rows[0].packSize);
        if (unit) return { unit, via: `${rows.length} catalogue row(s) agree on ${forms[0]}` };
    }

    if (LEGACY_BASE_UNIT[med.name]) {
        return { unit: LEGACY_BASE_UNIT[med.name], via: 'resolved by hand, see LEGACY_BASE_UNIT' };
    }
    return { unit: null, via: forms.length > 1 ? `catalogue disagrees: ${forms.join('/')}` : 'no evidence' };
};

/** A number that was never written is not the same as one written as zero. */
const absentOrZero = (field) => ({ $or: [{ [field]: { $exists: false } }, { [field]: 0 }] });

const money = (...candidates) => {
    for (const value of candidates) {
        const n = Number(value);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
};

function buildPackLevels(med, baseUnit) {
    const units = Math.max(1, Number(med.unitsPerStrip) || 1);
    const levels = [{
        unitName: baseUnit,
        factorFromBase: 1,
        // The loose price is what one base unit sells for. Where it was never
        // set, the single price field is the only number available.
        price: money(med.loosePrice, units === 1 ? med.stripPrice : null, units === 1 ? med.price : null),
        isPurchaseUnit: false,
        isSellingUnit: true,
    }];
    if (units > 1) {
        levels.push({
            unitName: 'Strip',
            factorFromBase: units,
            price: money(med.stripPrice, med.price),
            isPurchaseUnit: true,
            isSellingUnit: true,
        });
    }
    return levels;
}

async function run() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env before running this script.');
        process.exit(1);
    }
    console.log(apply ? '=== APPLY — the database will be written to ===\n'
        : '=== DRY RUN — nothing will be written ===\n');

    await mongoose.connect(process.env.MONGO_URI);

    // ─── medicines ──────────────────────────────────────────────────────────
    // Index the catalogue once: by _id for copied rows, by lowercase name for
    // the rest.
    const catalogue = { byId: new Map(), byName: new Map() };
    const masters = await MasterMedicine.find({})
        .select('name dosageForm packSize').lean();
    masters.forEach((m) => {
        catalogue.byId.set(String(m._id), m);
        const key = String(m.name || '').trim().toLowerCase();
        if (!key) return;
        if (!catalogue.byName.has(key)) catalogue.byName.set(key, []);
        catalogue.byName.get(key).push(m);
    });
    console.log(`catalogue indexed: ${catalogue.byName.size} distinct names
`);

    const meds = await Medicine.find({})
        .select('name dosageForm packSize unitsPerStrip stockInStrips stockLoose stockQuantity '
            + 'price stripPrice loosePrice baseUnit packLevels stockInBase masterId')
        .lean();

    const plan = [];
    const counts = { alreadyDone: 0, noBaseUnit: 0, withStrip: 0, fromStockQuantity: 0 };

    for (const med of meds) {
        if (Array.isArray(med.packLevels) && med.packLevels.length > 0) {
            counts.alreadyDone += 1;
            continue;
        }

        const { unit: baseUnit, via } = baseUnitFor(med, catalogue);
        if (!baseUnit) {
            counts.noBaseUnit += 1;
            console.log(`  left alone: "${med.name}" — ${via}`);
            continue;
        }

        const units = Math.max(1, Number(med.unitsPerStrip) || 1);
        const strips = Number(med.stockInStrips) || 0;
        const loose = Number(med.stockLoose) || 0;
        const poolsUnwritten = !strips && !loose;
        const stockInBase = poolsUnwritten
            ? Number(med.stockQuantity) || 0
            : (strips * units) + loose;
        if (poolsUnwritten) counts.fromStockQuantity += 1;

        const packLevels = buildPackLevels(med, baseUnit);
        if (packLevels.length > 1) counts.withStrip += 1;

        plan.push({
            _id: med._id,
            name: med.name,
            before: {
                dosageForm: med.dosageForm || null,
                unitsPerStrip: units,
                stockInStrips: strips,
                stockLoose: loose,
                stockQuantity: med.stockQuantity,
            },
            set: { baseUnit, packLevels, stockInBase },
            source: poolsUnwritten ? 'stockQuantity fallback' : 'strips x units + loose',
            via,
        });
    }

    // ─── batches ────────────────────────────────────────────────────────────
    // Only batches whose medicine actually has a multiplier change; x1 is a
    // no-op, so those are left untouched rather than rewritten.
    const unitsById = new Map(meds.map((m) => [String(m._id), Math.max(1, Number(m.unitsPerStrip) || 1)]));
    const batches = await MedicineBatch.find({})
        .select('medicineId batchNumber quantityReceived quantityRemaining baseUnitsConverted').lean();
    const batchPlan = batches
        .filter((b) => !b.baseUnitsConverted)
        .map((b) => ({ b, factor: unitsById.get(String(b.medicineId)) || 1 }))
        .filter(({ factor }) => factor > 1);

    // ─── report ─────────────────────────────────────────────────────────────
    console.log('─── Plan ──────────────────────────────────');
    console.log(`Medicines                          : ${meds.length}`);
    console.log(`  will be migrated                 : ${plan.length}`);
    console.log(`  already migrated, skipped        : ${counts.alreadyDone}`);
    console.log(`  no derivable base unit, left     : ${counts.noBaseUnit}`);
    console.log(`  getting a Strip level            : ${counts.withStrip}`);
    console.log(`  stock read from stockQuantity    : ${counts.fromStockQuantity}`);
    console.log(`MedicineBatch rows                 : ${batches.length}`);
    console.log(`  needing a x>1 conversion         : ${batchPlan.length}`);
    console.log('────────────────────────────────────────────');

    const byUnit = plan.reduce((acc, p) => {
        acc[p.set.baseUnit] = (acc[p.set.baseUnit] || 0) + 1;
        return acc;
    }, {});
    console.log('\nbase units assigned:');
    Object.entries(byUnit).sort((a, b) => b[1] - a[1])
        .forEach(([u, n]) => console.log(`   ${u.padEnd(10)} ${n}`));

    console.log(`
─── Sample, first ${Math.min(SAMPLE, plan.length)} of ${plan.length} ──────────────────`);
    plan.slice(0, SAMPLE).forEach((p) => {
        const levels = p.set.packLevels
            .map((l) => `${l.unitName}x${l.factorFromBase}@${l.price}`).join('  ');
        console.log(`\n  ${p.name}   [dosageForm: ${p.before.dosageForm || 'none'}]`);
        console.log(`     before  strips=${p.before.stockInStrips} loose=${p.before.stockLoose} `
            + `unitsPerStrip=${p.before.unitsPerStrip} stockQuantity=${p.before.stockQuantity}`);
        console.log(`     after   baseUnit=${p.set.baseUnit}  stockInBase=${p.set.stockInBase}  (${p.source})`);
        console.log(`             base unit via: ${p.via}`);
        console.log(`             packLevels: ${levels}`);
    });
    console.log('\n────────────────────────────────────────────');

    if (!apply) {
        console.log('\nDry run only. Re-run with --apply to write these changes.');
        await mongoose.disconnect();
        process.exit(0);
    }

    // ─── write ──────────────────────────────────────────────────────────────
    let medsWritten = 0;
    for (let i = 0; i < plan.length; i += 500) {
        const ops = plan.slice(i, i + 500).map((p) => ({
            updateOne: { filter: { _id: p._id }, update: { $set: p.set } },
        }));
        if (ops.length === 0) continue;
        const res = await Medicine.bulkWrite(ops, { ordered: false });
        medsWritten += res.modifiedCount || 0;
    }

    let batchesWritten = 0;
    for (const { b, factor } of batchPlan) {
        const res = await MedicineBatch.updateOne({ _id: b._id }, {
            $set: {
                quantityReceived: (Number(b.quantityReceived) || 0) * factor,
                quantityRemaining: (Number(b.quantityRemaining) || 0) * factor,
                // Marks the row as already counted in base units, so a second
                // run cannot multiply it again.
                baseUnitsConverted: true,
            },
        });
        batchesWritten += res.modifiedCount || 0;
    }

    console.log('\n─── Result ────────────────────────────────');
    console.log(`Medicines updated                  : ${medsWritten}`);
    console.log(`Batches converted                  : ${batchesWritten}`);
    console.log(`Medicines with packLevels now      : ${await Medicine.countDocuments({ 'packLevels.0': { $exists: true } })}`);
    console.log(`Medicines still without a baseUnit : ${await Medicine.countDocuments({ $or: [{ baseUnit: { $exists: false } }, { baseUnit: null }] })}`);
    console.log('────────────────────────────────────────────');

    await mongoose.disconnect();
    process.exit(0);
}

run().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});

/**
 * One-time cleanup: merges duplicate Medicine records the bulk-import commit
 * route used to create before it deduplicated by name (routes/bulkImport.js —
 * "Fix Bulk Import Commit Issues" pass). A custom (unmatched) row never
 * checked whether this pharmacist already had a medicine with the same name,
 * so the same real medicine (Dettol Antiseptic / dettol antiseptic, Voltaren,
 * Amlodipine, Buscopan, Losec, Gaviscon, ...) could end up as two or three
 * separate Medicine documents, each with its own price/stock/batches.
 *
 * For every (pharmacistId, normalizeForDedup(name)) group with more than one
 * Medicine:
 *   - the EARLIEST (by createdAt, falling back to _id) is kept
 *   - every other one's MedicineBatch rows are reassigned onto the keeper
 *     (skipping any that would exactly duplicate a batch the keeper — or an
 *     already-reassigned one — already has: same batch number AND expiry)
 *   - the keeper's aggregate stock (stockQuantity/stockInStrips/stockLoose/
 *     stockInBase) grows by the duplicates' stock, MINUS whatever stock
 *     belonged to a skipped duplicate batch (that stock is already
 *     represented on the keeper, so adding it again would double-count it)
 *   - the duplicate Medicine documents are deleted
 *
 * Nothing else is touched: an existing Order's `items[].medicineId` still
 * points at whichever duplicate it was sold against, exactly as it always
 * has — an order's line already carries its own frozen name/price/cogs
 * snapshot and was never going to be re-read from the live Medicine
 * document, so a dangling id there is the same, already-accepted shape as
 * any other historical order referencing a since-changed medicine.
 *
 * Run:  node scripts/mergeDuplicateMedicines.js          (report only)
 *       node scripts/mergeDuplicateMedicines.js --apply  (write)
 *       node scripts/mergeDuplicateMedicines.js --apply --pharmacist=<id>  (scope to one pharmacy)
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Medicine from '../models/Medicine.js';
import MedicineBatch from '../models/MedicineBatch.js';
import { normalizeForDedup } from '../utils/bulkImportMatch.js';

dotenv.config();

const apply = process.argv.includes('--apply');
const pharmacistArg = process.argv.find((a) => a.startsWith('--pharmacist='));
const scopedPharmacistId = pharmacistArg ? pharmacistArg.split('=')[1] : null;

/** Same rule the commit route now enforces going forward: a non-empty batch
 * number, equal after normalizeForDedup, and the same calendar day of
 * expiry. */
const isDuplicateBatch = (batchA, expiryA, batchB, expiryB) => {
    const a = normalizeForDedup(batchA);
    const b = normalizeForDedup(batchB);
    if (!a || !b || a !== b) return false;
    const da = new Date(expiryA);
    const db = new Date(expiryB);
    if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return false;
    return da.toISOString().slice(0, 10) === db.toISOString().slice(0, 10);
};

const run = async () => {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);

    const filter = scopedPharmacistId ? { pharmacistId: scopedPharmacistId } : {};
    const all = await Medicine.find(filter)
        .select('name pharmacistId stockQuantity stockInStrips stockLoose stockInBase unitsPerStrip createdAt')
        .sort({ createdAt: 1, _id: 1 })
        .lean();

    const groups = new Map(); // "pharmacistId::dedupKey" -> [medicine, ...] (already createdAt-sorted)
    for (const m of all) {
        const key = `${m.pharmacistId}::${normalizeForDedup(m.name)}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(m);
    }

    const duplicateGroups = [...groups.values()].filter((g) => g.length > 1);
    if (duplicateGroups.length === 0) {
        console.log('[MergeDuplicates] Nothing to merge — no medicine name is duplicated within any pharmacist\'s inventory.');
        await mongoose.disconnect();
        return;
    }

    console.log(`[MergeDuplicates] ${duplicateGroups.length} duplicate name group(s) found across ${apply ? 'all' : 'a dry run of'} pharmacists:`);

    let totalMerged = 0;
    for (const group of duplicateGroups) {
        const [keeper, ...dupes] = group;
        console.log(`\n  "${keeper.name}" (pharmacist ${keeper.pharmacistId}) — keeping ${keeper._id} (created ${keeper.createdAt?.toISOString?.() || 'unknown'}), merging ${dupes.length} duplicate(s):`);

        // Batches already on the keeper, plus any staged during this merge —
        // checked cumulatively so three duplicates all sharing one batch
        // number/expiry only keep the first copy.
        const keeperBatches = apply
            ? await MedicineBatch.find({ medicineId: keeper._id }).select('batchNumber expiryDate').lean()
            : [];
        let additionalStock = 0;

        for (const dupe of dupes) {
            const dupeBatches = await MedicineBatch.find({ medicineId: dupe._id }).lean();
            let reassigned = 0;
            let skippedAsDuplicate = 0;

            for (const batch of dupeBatches) {
                const isDup = keeperBatches.some((b) => isDuplicateBatch(batch.batchNumber, batch.expiryDate, b.batchNumber, b.expiryDate));
                if (isDup) {
                    skippedAsDuplicate += 1;
                    console.log(`    - batch "${batch.batchNumber || '(no number)'}" (exp ${new Date(batch.expiryDate).toISOString().slice(0, 10)}): already on the keeper, deleted rather than duplicated`);
                    if (apply) await MedicineBatch.deleteOne({ _id: batch._id });
                    continue;
                }
                reassigned += 1;
                additionalStock += batch.quantityReceived || 0;
                keeperBatches.push({ batchNumber: batch.batchNumber, expiryDate: batch.expiryDate });
                console.log(`    - batch "${batch.batchNumber || '(no number)'}" (exp ${new Date(batch.expiryDate).toISOString().slice(0, 10)}, qty ${batch.quantityRemaining}): reassigned to keeper`);
                if (apply) await MedicineBatch.updateOne({ _id: batch._id }, { $set: { medicineId: keeper._id } });
            }

            // A duplicate with no batches at all still had its own stock
            // figure (e.g. a custom row with no batch/expiry column) — that
            // stock has no batch to carry it over on, so it is added to the
            // keeper directly.
            if (dupeBatches.length === 0) {
                additionalStock += dupe.stockInBase || dupe.stockQuantity || 0;
                console.log(`    - no batches; carrying its stock (${dupe.stockInBase || dupe.stockQuantity || 0}) onto the keeper directly`);
            }

            console.log(`    -> deleting duplicate ${dupe._id} (${reassigned} batch(es) reassigned, ${skippedAsDuplicate} already present)`);
            if (apply) await Medicine.deleteOne({ _id: dupe._id });
            totalMerged += 1;
        }

        if (additionalStock > 0) {
            const unitsPerStrip = keeper.unitsPerStrip || 1;
            const newStockQuantity = (keeper.stockQuantity || 0) + additionalStock;
            console.log(`    stock: ${keeper.stockQuantity || 0} -> ${newStockQuantity}`);
            if (apply) {
                await Medicine.updateOne({ _id: keeper._id }, {
                    $set: {
                        stockQuantity: newStockQuantity,
                        stockInStrips: Math.floor(newStockQuantity / unitsPerStrip),
                        stockLoose: newStockQuantity % unitsPerStrip,
                        stockInBase: newStockQuantity,
                    },
                });
            }
        }
    }

    console.log(apply
        ? `\n[MergeDuplicates] Merged ${totalMerged} duplicate medicine(s) across ${duplicateGroups.length} group(s).`
        : `\n[MergeDuplicates] Dry run only — ${totalMerged} duplicate(s) across ${duplicateGroups.length} group(s) would be merged. Re-run with --apply to write.`);
    await mongoose.disconnect();
};

run().catch((err) => {
    console.error('[MergeDuplicates] Failed:', err);
    process.exit(1);
});

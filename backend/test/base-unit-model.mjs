/**
 * Batch F1 — the base-unit schema rules.
 *
 *   node backend/test/base-unit-model.mjs
 *
 * Validation only: nothing is saved, so this needs no running API and leaves
 * no fixtures behind. It pins the anchor rule that every conversion depends
 * on — exactly one packLevels entry at factorFromBase 1, and that entry IS
 * the base unit — plus the shapes the two Add flows have to produce.
 */
import mongoose from 'mongoose';
import Medicine from '../models/Medicine.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
    if (ok) { passed += 1; console.log(`PASS  ${name}`); }
    else { failed += 1; console.log(`FAIL  ${name}${detail ? `   ${detail}` : ''}`); }
};

const base = {
    name: 'Validation Fixture',
    price: 50,
    stockQuantity: 10,
    category: 'Pain Relief',
    expiryDate: new Date(Date.now() + 365 * 864e5),
    pharmacistId: new mongoose.Types.ObjectId(),
};

/** Returns the validation error message, or null when the document is valid. */
async function validate(doc) {
    try {
        await new Medicine({ ...base, ...doc }).validate();
        return null;
    } catch (err) {
        return err.message;
    }
}

console.log('--- a tablet with Tablet / Strip / Box, the shape the new form produces');
const threeLevels = await validate({
    baseUnit: 'Tablet',
    stockInBase: 300,
    packLevels: [
        { unitName: 'Tablet', factorFromBase: 1, price: 5, isSellingUnit: true },
        { unitName: 'Strip', factorFromBase: 10, price: 47, isPurchaseUnit: true, isSellingUnit: true },
        { unitName: 'Box', factorFromBase: 60, price: 270, isPurchaseUnit: true, isSellingUnit: true },
    ],
});
check('three ascending levels are accepted', threeLevels === null, threeLevels || '');

console.log('\n--- a syrup: one level, no strip');
const syrup = await validate({
    baseUnit: 'Bottle',
    stockInBase: 12,
    packLevels: [{ unitName: 'Bottle', factorFromBase: 1, price: 180, isSellingUnit: true }],
});
check('a single base level is accepted', syrup === null, syrup || '');

console.log('\n--- the anchor rule');
const twoAnchors = await validate({
    baseUnit: 'Tablet',
    packLevels: [
        { unitName: 'Tablet', factorFromBase: 1, price: 5 },
        { unitName: 'Piece', factorFromBase: 1, price: 6 },
    ],
});
check('two levels at factorFromBase 1 are rejected',
    !!twoAnchors && /exactly one level at factorFromBase 1/.test(twoAnchors), twoAnchors || 'accepted');

const noAnchor = await validate({
    baseUnit: 'Tablet',
    packLevels: [{ unitName: 'Strip', factorFromBase: 10, price: 47 }],
});
check('no level at factorFromBase 1 is rejected',
    !!noAnchor && /exactly one level at factorFromBase 1/.test(noAnchor), noAnchor || 'accepted');

const wrongAnchor = await validate({
    baseUnit: 'Tablet',
    packLevels: [
        { unitName: 'Bottle', factorFromBase: 1, price: 5 },
        { unitName: 'Strip', factorFromBase: 10, price: 47 },
    ],
});
check('the anchor must be the base unit itself',
    !!wrongAnchor && /must be the base unit/.test(wrongAnchor), wrongAnchor || 'accepted');

console.log('\n--- levels must strictly increase');
const duplicateFactor = await validate({
    baseUnit: 'Tablet',
    packLevels: [
        { unitName: 'Tablet', factorFromBase: 1, price: 5 },
        { unitName: 'Strip', factorFromBase: 10, price: 47 },
        { unitName: 'Card', factorFromBase: 10, price: 48 },
    ],
});
check('two levels at the same factor are rejected',
    !!duplicateFactor && /distinct and increasing/.test(duplicateFactor), duplicateFactor || 'accepted');

const repeatedName = await validate({
    baseUnit: 'Tablet',
    packLevels: [
        { unitName: 'Tablet', factorFromBase: 1, price: 5 },
        { unitName: 'Tablet', factorFromBase: 10, price: 47 },
    ],
});
check('a repeated unit name is rejected',
    !!repeatedName && /repeat a unit name/.test(repeatedName), repeatedName || 'accepted');

console.log('\n--- base unit');
const noBaseUnit = await validate({ packLevels: [] });
check('a new medicine must declare a base unit',
    !!noBaseUnit && /base unit/i.test(noBaseUnit), noBaseUnit || 'accepted');

const badUnit = await validate({ baseUnit: 'Jar', packLevels: [] });
check('a base unit outside the enum is rejected', !!badUnit, badUnit || 'accepted');

console.log('\n--- legacy documents are not retrofitted');
const legacy = new Medicine({ ...base, baseUnit: undefined });
legacy.isNew = false;
let legacyError = null;
try { await legacy.validate(); } catch (err) { legacyError = err.message; }
check('an existing record with no base unit still validates',
    legacyError === null, legacyError || '');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

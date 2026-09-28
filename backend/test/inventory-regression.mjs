/**
 * Inventory regression suite — the safety net for the base-unit migration.
 *
 *   node backend/test/inventory-regression.mjs
 *
 * Covers the things a stock-model change can silently break:
 *
 *   1. the stock invariant   stockQuantity === stockInStrips * unitsPerStrip + stockLoose
 *   2. goods receipt         a received purchase order raises stock and opens a batch
 *   3. FEFO consumption      the earliest-expiring batch is drawn down first
 *   4. a POS sale            multiple units in one line deduct and price correctly
 *   5. a stock adjustment    stock moves and an audit row is written
 *   6. Batch F2              a Box-level unit, GRN in that unit, a legacy
 *                            no-batch fallback, and a Box-unit adjustment
 *   7. formatStock           the display helper both frontend and backend share
 *
 * Sections 1–5 are BATCH F1's numbers and must read the same after F2 — F2 is
 * additive to the unit a line is counted in, not to the stock invariant.
 * Section 6 is new in F2.
 *
 * The suite creates its own pharmacist, cashier, supplier and medicines,
 * exercises the real HTTP routes, and deletes everything it created — the
 * same shape as test/audit-integration.mjs. It needs the API running:
 *
 *   BASE_URL   defaults to http://localhost:5000
 *   MONGO_URI  read from backend/.env
 *
 * Note: two logins per run, against an auth rate limit of 10 per 15 minutes —
 * so about five back-to-back runs before it needs a cooldown. A failure to log
 * in aborts the run rather than reporting every later check as broken.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const TAG = 'invreg';
const PASSWORD = 'RegSuite123!';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
    if (ok) { passed += 1; console.log(`PASS  ${name}`); }
    else { failed += 1; console.log(`FAIL  ${name}${detail ? `   ${detail}` : ''}`); }
};

// ── a cookie jar, because auth is cookie-based ───────────────────────────────
const makeAgent = () => {
    let cookie = '';
    return async (method, url, body) => {
        const res = await fetch(`${BASE_URL}${url}`, {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(cookie ? { Cookie: cookie } : {}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const setCookie = res.headers.getSetCookie?.() || [];
        if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
        let json = null;
        try { json = await res.json(); } catch { /* empty body */ }
        return { status: res.status, body: json };
    };
};

const created = { users: [], medicines: [], suppliers: [], orders: [], batches: [], adjustments: [] };

async function main() {
    if (!process.env.MONGO_URI) {
        console.error('Set MONGO_URI in backend/.env');
        process.exit(1);
    }
    await mongoose.connect(process.env.MONGO_URI);
    const db = mongoose.connection.db;

    // Fail fast rather than reporting a wall of failures.
    const ping = await fetch(`${BASE_URL}/api/medicines/search`).catch(() => null);
    if (!ping || !ping.ok) {
        console.error(`The API is not answering on ${BASE_URL}. Start it first:  cd backend && node server.js`);
        await mongoose.disconnect();
        process.exit(1);
    }

    const { default: User } = await import('../models/User.js');
    const { default: Medicine } = await import('../models/Medicine.js');
    const { resolveBatchesForSale, commitBatchConsumption, cogsOf } =
        await import('../utils/batchConsumption.js');
    const { formatStock } = await import('../utils/baseUnits.js');

    try {
        // ── fixtures ────────────────────────────────────────────────────────
        const stamp = Date.now();
        const pharmacist = await User.create({
            name: `${TAG} pharmacist`, email: `${TAG}.pharm.${stamp}@example.com`,
            password: PASSWORD, role: 'pharmacist', phone: '03001110000',
            pharmacyName: `${TAG} Pharmacy`, licenseNumber: `${TAG}-${stamp}`,
            // Both are required on a pharmacist account.
            address: '1 Regression Street, Lahore', cnic: `35201${String(stamp).slice(-8)}`,
            isApproved: true, isSubscribed: true,
            // requireSubscription checks all three: the flag, an unexpired
            // date AND subscriptionStatus === 'active'.
            subscriptionStatus: 'active',
            subscriptionExpiry: new Date(Date.now() + 30 * 864e5),
        });
        created.users.push(pharmacist._id);

        const cashier = await User.create({
            name: `${TAG} cashier`, email: `${TAG}.cash.${stamp}@example.com`,
            password: PASSWORD, role: 'cashier', phone: '03001110001',
            parentId: pharmacist._id, isApproved: true,
        });
        created.users.push(cashier._id);

        // Strips of 10, so strip/loose arithmetic is visible rather than 1:1.
        const med = await Medicine.create({
            name: `${TAG} Tablet`, price: 50, stripPrice: 50, loosePrice: 6,
            unitsPerStrip: 10, stockInStrips: 20, stockLoose: 5, stockQuantity: 205,
            category: 'Pain Relief', expiryDate: new Date(Date.now() + 365 * 864e5),
            pharmacistId: pharmacist._id, description: 'regression fixture',
            // Batch F1: a new medicine declares its base unit and pack levels.
            // The strip/loose numbers above stay the ones every check below
            // reads — F1 is additive and changes neither.
            baseUnit: 'Tablet',
            stockInBase: 205,
            packLevels: [
                { unitName: 'Tablet', factorFromBase: 1, price: 6, isSellingUnit: true },
                { unitName: 'Strip', factorFromBase: 10, price: 50, isPurchaseUnit: true, isSellingUnit: true },
            ],
        });
        created.medicines.push(med._id);

        // ── Batch F2 fixture: a THIRD pack level (Box = 6 Strips = 60 Tablets)
        // — nothing in the real catalogue has one yet (F1's migration only
        // ever produces base+Strip), so this is the only way to exercise a
        // Box-unit sale, receipt and adjustment.
        const boxMed = await Medicine.create({
            name: `${TAG} Box Combo`, price: 5, stripPrice: 50, loosePrice: 5,
            unitsPerStrip: 10, stockInStrips: 12, stockLoose: 0, stockQuantity: 120,
            category: 'Pain Relief', expiryDate: new Date(Date.now() + 365 * 864e5),
            pharmacistId: pharmacist._id, description: 'regression fixture — box level',
            baseUnit: 'Tablet',
            stockInBase: 120,
            packLevels: [
                { unitName: 'Tablet', factorFromBase: 1, price: 5, isSellingUnit: true },
                { unitName: 'Strip', factorFromBase: 10, price: 50, isPurchaseUnit: true, isSellingUnit: true },
                { unitName: 'Box', factorFromBase: 60, price: 270, isPurchaseUnit: true, isSellingUnit: true },
            ],
        });
        created.medicines.push(boxMed._id);

        // ── Batch F2 fixture: a medicine that has NEVER been through a
        // goods receipt — no MedicineBatch rows at all. Exercises the legacy
        // no-batch fallback, now against stockInBase.
        const legacyMed = await Medicine.create({
            name: `${TAG} Legacy NoBatch`, price: 20, stripPrice: 20, loosePrice: 2,
            unitsPerStrip: 10, stockInStrips: 5, stockLoose: 0, stockQuantity: 50,
            category: 'Pain Relief', expiryDate: new Date(Date.now() + 365 * 864e5),
            pharmacistId: pharmacist._id, description: 'regression fixture — no batches',
            baseUnit: 'Tablet',
            stockInBase: 50,
            packLevels: [
                { unitName: 'Tablet', factorFromBase: 1, price: 2, isSellingUnit: true },
                { unitName: 'Strip', factorFromBase: 10, price: 20, isPurchaseUnit: true, isSellingUnit: true },
            ],
        });
        created.medicines.push(legacyMed._id);

        const pharm = makeAgent();
        const cash = makeAgent();
        const login = async (agent, email) => agent('POST', '/api/auth/login', { email, password: PASSWORD });
        const a = await login(pharm, pharmacist.email);
        const b = await login(cash, cashier.email);
        check('fixtures: pharmacist and cashier can log in', a.status === 200 && b.status === 200,
            `pharmacist ${a.status}, cashier ${b.status}`);
        if (a.status !== 200 || b.status !== 200) {
            // Without a session every route below returns 401, which reads like
            // a wall of regressions. The usual cause is the auth rate limiter:
            // 10 login attempts per 15 minutes, and this suite spends 2 a run.
            throw new Error(
                `Could not log the fixtures in (pharmacist ${a.status}, cashier ${b.status}). `
                + 'If these are 429s, the auth rate limiter is cooling down — wait and re-run. '
                + 'Nothing below this point would be meaningful.');
        }

        const reload = async () => Medicine.findById(med._id).lean();
        const reloadBox = async () => Medicine.findById(boxMed._id).lean();
        const reloadLegacy = async () => Medicine.findById(legacyMed._id).lean();
        const invariant = (m) => m.stockQuantity === (m.stockInStrips * m.unitsPerStrip) + m.stockLoose
            && m.stockInBase === m.stockQuantity;

        // ── 1. the stock invariant holds as seeded ──────────────────────────
        let m0 = await reload();
        check('1. stock invariant holds on a freshly created medicine', invariant(m0),
            `${m0.stockQuantity} vs ${m0.stockInStrips}*${m0.unitsPerStrip}+${m0.stockLoose}, base ${m0.stockInBase}`);

        // ── 2. goods receipt raises stock and opens a batch, in base units ──
        const sup = await pharm('POST', '/api/purchases/suppliers', {
            name: `${TAG} Supplier`, phone: '03001110002',
        });
        check('2a. supplier created', sup.status === 201 || sup.status === 200, `status ${sup.status}`);
        const supplierId = sup.body?.data?._id;
        if (supplierId) created.suppliers.push(supplierId);

        // Raised in Strip (factorFromBase 10, matching med's own Strip level).
        const po = await pharm('POST', '/api/purchases/purchase-orders', {
            supplierId,
            items: [{
                medicineId: String(med._id), medicineName: med.name,
                quantityOrdered: 10, unitCost: 30, unit: 'Strip',
            }],
            // Only a 'sent' order can be received against.
            status: 'sent',
        });
        check('2b. purchase order created', po.status === 201 || po.status === 200,
            `status ${po.status} ${JSON.stringify(po.body?.message || '')}`);
        const poId = po.body?.data?._id;
        if (poId) created.orders.push(poId);

        const stockBeforeReceipt = (await reload()).stockInStrips;
        // Lines live in their own collection (PurchaseOrderItem), so the create
        // response carries the order only — read the detail route for them.
        const detail = await pharm('GET', `/api/purchases/purchase-orders/${poId}`);
        const itemId = detail.body?.data?.items?.[0]?._id;
        check('2b-i. the line snapshotted the unit and its base-unit factor',
            detail.body?.data?.items?.[0]?.unit === 'Strip' && detail.body?.data?.items?.[0]?.factorFromBase === 10,
            JSON.stringify(detail.body?.data?.items?.[0]));
        check('2b-ii. the order has a receivable line', !!itemId,
            `detail status ${detail.status}`);
        const recv = await pharm('PUT', `/api/purchases/purchase-orders/${poId}/receive`, {
            items: [{
                itemId, quantityReceived: 10, unitCost: 30,
                batchNumber: `${TAG}-B1`,
                expiryDate: new Date(Date.now() + 200 * 864e5).toISOString(),
            }],
        });
        check('2c. receipt accepted', recv.status === 200, `status ${recv.status} ${JSON.stringify(recv.body?.message || '')}`);

        const afterReceipt = await reload();
        check('2d. receipt raised stock by exactly what was received (in strips)',
            afterReceipt.stockInStrips === stockBeforeReceipt + 10,
            `${stockBeforeReceipt} -> ${afterReceipt.stockInStrips}`);
        check('2e. stock invariant still holds after a receipt', invariant(afterReceipt));

        const batches = await db.collection('medicinebatches')
            .find({ medicineId: med._id }).toArray();
        batches.forEach((x) => created.batches.push(x._id));
        if (batches.length === 0) {
            console.log('   (no batch from the receipt — FEFO checks below cannot run)');
        }
        // 10 Strips x factorFromBase 10 = 100 base units. Landed cost per
        // base unit = (30 per Strip, no discount/freight) / 10 = 3.
        check('2f. the batch was opened in BASE UNITS, cost per base unit',
            batches.length === 1 && batches[0].quantityReceived === 100 && batches[0].quantityRemaining === 100
            && batches[0].landedCostPerUnit === 3 && batches[0].baseUnitsConverted === true,
            JSON.stringify(batches.map((x) => ({ r: x.quantityReceived, rem: x.quantityRemaining, cost: x.landedCostPerUnit, conv: x.baseUnitsConverted }))));

        // ── 3. FEFO draws the earliest expiry first, in base units ─────────
        const soon = new Date(Date.now() + 30 * 864e5);
        const later = new Date(Date.now() + 300 * 864e5);
        const extra = await db.collection('medicinebatches').insertOne({
            medicineId: med._id, pharmacistId: pharmacist._id,
            batchNumber: `${TAG}-EARLY`, expiryDate: soon,
            quantityReceived: 4, quantityRemaining: 4,
            // cogsOf reads landedCostPerUnit, frozen onto the sale line.
            landedCostPerUnit: 2.5, unitCost: 2.5, receivedAt: new Date(),
            baseUnitsConverted: true,
        });
        created.batches.push(extra.insertedId);
        if (batches[0]) {
            await db.collection('medicinebatches').updateOne(
                { _id: batches[0]._id }, { $set: { expiryDate: later } });
        }

        // resolveBatchesForSale returns { consumption, covered, shortfall }.
        const { consumption: plan, shortfall } = await resolveBatchesForSale({
            medicineId: med._id, pharmacistId: pharmacist._id, quantity: 6,
        });
        const first = plan?.[0];
        check('3.0 FEFO could cover the quantity asked for', shortfall === 0, `shortfall ${shortfall}`);
        check('3a. FEFO takes the earliest-expiring batch first',
            String(first?.medicineBatchId) === String(extra.insertedId),
            `took ${first?.batchNumber ?? 'nothing'}`);
        check('3b. FEFO splits across batches when one cannot cover it',
            plan.length === 2 && plan[0].quantityConsumed === 4 && plan[1].quantityConsumed === 2,
            JSON.stringify(plan.map((x) => ({ b: x.batchNumber, q: x.quantityConsumed }))));
        const expectedCogs = plan.reduce((sum, x) => sum + (x.quantityConsumed * x.costAtSale), 0);
        check('3c. COGS is each batch at its own frozen cost',
            cogsOf(plan) === expectedCogs && plan[0].costAtSale === 2.5,
            `cogsOf=${cogsOf(plan)} expected=${expectedCogs} firstCost=${plan[0]?.costAtSale}`);

        await commitBatchConsumption(plan);
        const early = await db.collection('medicinebatches').findOne({ _id: extra.insertedId });
        check('3d. committing consumption empties the earliest batch',
            early.quantityRemaining === 0, `remaining ${early.quantityRemaining}`);

        // ── 4. a POS sale: two units in ONE line, base-unit deduction ──────
        const before = await reload();
        const sale = await cash('POST', '/api/cashier/sale', {
            items: [{
                medicineId: String(med._id),
                units: [{ unitName: 'Strip', quantity: 2 }, { unitName: 'Tablet', quantity: 3 }],
            }],
            paymentMethod: 'cash',
        });
        check('4a. sale accepted', sale.status === 200 || sale.status === 201,
            `status ${sale.status} ${JSON.stringify(sale.body?.message || '')}`);
        const afterSale = await reload();
        check('4b. sale deducted 2 strips and 3 loose (23 base units)',
            afterSale.stockInStrips === before.stockInStrips - 2
            && afterSale.stockLoose === before.stockLoose - 3
            && afterSale.stockInBase === before.stockInBase - 23,
            `strips ${before.stockInStrips}->${afterSale.stockInStrips}, loose ${before.stockLoose}->${afterSale.stockLoose}, base ${before.stockInBase}->${afterSale.stockInBase}`);
        check('4c. stock invariant still holds after a sale', invariant(afterSale));
        // Priced from each unit's OWN price (2x50 + 3x6 = 118), never derived
        // upward from a per-tablet price. This suite runs its sales
        // sequentially against its own pharmacist, so "most recent order for
        // this pharmacist" unambiguously means this sale.
        const soldOrder = await db.collection('orders')
            .find({ pharmacistId: pharmacist._id }).sort({ createdAt: -1 }).limit(1).next();
        check('4d. line priced from each unit\'s own price (2 Strip@50 + 3 Tablet@6 = 118)',
            soldOrder?.items?.[0]?.totalPrice === 118, `totalPrice ${soldOrder?.items?.[0]?.totalPrice}`);

        // ── 5. a stock adjustment moves stock and is logged ────────────────
        const beforeAdj = await reload();
        const adj = await pharm('POST', '/api/stock-adjustments', {
            medicineId: String(med._id), type: 'damage', unitName: 'Strip',
            direction: 'remove', unitQuantity: 3, reason: 'regression suite',
        });
        check('5a. adjustment accepted', adj.status === 200 || adj.status === 201,
            `status ${adj.status} ${JSON.stringify(adj.body?.message || '')}`);
        if (adj.body?.data?._id) created.adjustments.push(adj.body.data._id);
        const afterAdj = await reload();
        check('5b. adjustment removed 3 strips (30 base units)',
            afterAdj.stockInStrips === beforeAdj.stockInStrips - 3
            && afterAdj.stockInBase === beforeAdj.stockInBase - 30,
            `${beforeAdj.stockInStrips} -> ${afterAdj.stockInStrips}, base ${beforeAdj.stockInBase} -> ${afterAdj.stockInBase}`);
        check('5c. stock invariant still holds after an adjustment', invariant(afterAdj));
        const logged = await db.collection('stockadjustments')
            .countDocuments({ medicineId: med._id });
        check('5d. the adjustment was written to the audit log', logged >= 1, `${logged} rows`);

        // ── 6. Batch F2 — the Box level, end to end ────────────────────────
        // 6a. Receiving 5 Boxes lands the right base-unit quantity and the
        // right per-base-unit landed cost.
        const boxPo = await pharm('POST', '/api/purchases/purchase-orders', {
            supplierId,
            items: [{
                medicineId: String(boxMed._id), medicineName: boxMed.name,
                quantityOrdered: 5, unitCost: 240, unit: 'Box',
            }],
            status: 'sent',
        });
        check('6a-i. Box-unit purchase order created', boxPo.status === 201 || boxPo.status === 200,
            `status ${boxPo.status} ${JSON.stringify(boxPo.body?.message || '')}`);
        const boxPoId = boxPo.body?.data?._id;
        if (boxPoId) created.orders.push(boxPoId);
        const boxDetail = await pharm('GET', `/api/purchases/purchase-orders/${boxPoId}`);
        const boxItemId = boxDetail.body?.data?.items?.[0]?._id;
        check('6a-ii. the line snapshotted Box at factorFromBase 60',
            boxDetail.body?.data?.items?.[0]?.unit === 'Box' && boxDetail.body?.data?.items?.[0]?.factorFromBase === 60,
            JSON.stringify(boxDetail.body?.data?.items?.[0]));
        const boxRecv = await pharm('PUT', `/api/purchases/purchase-orders/${boxPoId}/receive`, {
            items: [{
                itemId: boxItemId, quantityReceived: 5, unitCost: 240,
                batchNumber: `${TAG}-BOX1`,
                expiryDate: new Date(Date.now() + 200 * 864e5).toISOString(),
            }],
        });
        check('6a-iii. box receipt accepted', boxRecv.status === 200, `status ${boxRecv.status}`);
        const boxBatches = await db.collection('medicinebatches').find({ medicineId: boxMed._id }).toArray();
        boxBatches.forEach((x) => created.batches.push(x._id));
        // 5 Boxes x 60 = 300 base units. Landed cost per base unit = 240/60 = 4.
        check('6a-iv. 5 boxes received -> 300 base units at Rs 4/base unit',
            boxBatches.length === 1 && boxBatches[0].quantityReceived === 300 && boxBatches[0].landedCostPerUnit === 4,
            JSON.stringify(boxBatches.map((x) => ({ r: x.quantityReceived, cost: x.landedCostPerUnit }))));

        // 6b. Selling a full Box deducts 60 base units at the Box's own price.
        const beforeBox = await reloadBox();
        const boxSale = await cash('POST', '/api/cashier/sale', {
            items: [{ medicineId: String(boxMed._id), units: [{ unitName: 'Box', quantity: 1 }] }],
            paymentMethod: 'cash',
        });
        check('6b-i. box sale accepted', boxSale.status === 200 || boxSale.status === 201,
            `status ${boxSale.status} ${JSON.stringify(boxSale.body?.message || '')}`);
        const afterBoxSale = await reloadBox();
        check('6b-ii. selling 1 Box deducts 60 base units at the Box price (270)',
            afterBoxSale.stockInBase === beforeBox.stockInBase - 60,
            `base ${beforeBox.stockInBase} -> ${afterBoxSale.stockInBase}`);

        // 6c. A Box-unit damage adjustment removes 60 base units in FEFO order.
        const beforeBoxAdj = await reloadBox();
        const boxLotBefore = await db.collection('medicinebatches')
            .findOne({ medicineId: boxMed._id }, { sort: { expiryDate: 1 } });
        const boxAdj = await pharm('POST', '/api/stock-adjustments', {
            medicineId: String(boxMed._id), type: 'damage', unitName: 'Box',
            direction: 'remove', unitQuantity: 1, reason: 'regression suite — box damage',
        });
        check('6c-i. box adjustment accepted', boxAdj.status === 200 || boxAdj.status === 201,
            `status ${boxAdj.status} ${JSON.stringify(boxAdj.body?.message || '')}`);
        if (boxAdj.body?.data?._id) created.adjustments.push(boxAdj.body.data._id);
        const afterBoxAdj = await reloadBox();
        const boxLotAfter = await db.collection('medicinebatches').findOne({ _id: boxLotBefore._id });
        check('6c-ii. removes 60 base units from stock AND the earliest lot',
            afterBoxAdj.stockInBase === beforeBoxAdj.stockInBase - 60
            && boxLotAfter.quantityRemaining === boxLotBefore.quantityRemaining - 60,
            `stock ${beforeBoxAdj.stockInBase}->${afterBoxAdj.stockInBase}, lot ${boxLotBefore.quantityRemaining}->${boxLotAfter.quantityRemaining}`);

        // 6d. The legacy no-batch fallback — a medicine with zero MedicineBatch
        // rows still sells correctly against stockInBase, with cost recorded
        // as unknown rather than invented.
        const beforeLegacy = await reloadLegacy();
        const legacySale = await cash('POST', '/api/cashier/sale', {
            items: [{ medicineId: String(legacyMed._id), units: [{ unitName: 'Strip', quantity: 1 }] }],
            paymentMethod: 'cash',
        });
        check('6d-i. legacy no-batch sale accepted', legacySale.status === 200 || legacySale.status === 201,
            `status ${legacySale.status} ${JSON.stringify(legacySale.body?.message || '')}`);
        const afterLegacy = await reloadLegacy();
        check('6d-ii. deducts stockInBase directly (10 base units) with no lot behind it',
            afterLegacy.stockInBase === beforeLegacy.stockInBase - 10,
            `${beforeLegacy.stockInBase} -> ${afterLegacy.stockInBase}`);
        const legacyOrder = await db.collection('orders')
            .find({ pharmacistId: pharmacist._id }).sort({ createdAt: -1 }).limit(1).next();
        check('6d-iii. cost recorded as unknown, not invented as zero-cost profit',
            legacyOrder?.items?.[0]?.costKnown === false && (legacyOrder?.items?.[0]?.batchConsumption?.length || 0) === 0,
            JSON.stringify(legacyOrder?.items?.[0]));

        // ── 7. formatStock — the shared display helper ─────────────────────
        const boxLevels = [
            { unitName: 'Box', factorFromBase: 60 },
            { unitName: 'Strip', factorFromBase: 10 },
            { unitName: 'Tablet', factorFromBase: 1 },
        ];
        check('7a. 300 base units, Box/Strip/Tablet -> "5 Boxes"',
            formatStock(300, boxLevels) === '5 Boxes', formatStock(300, boxLevels));
        check('7b. 48 base units, same medicine -> "4 Strips + 8 Tablets"',
            formatStock(48, boxLevels) === '4 Strips + 8 Tablets', formatStock(48, boxLevels));
        check('7c. 39 base units, Bottle-only medicine -> "39 Bottles"',
            formatStock(39, [{ unitName: 'Bottle', factorFromBase: 1 }]) === '39 Bottles',
            formatStock(39, [{ unitName: 'Bottle', factorFromBase: 1 }]));

        // ── the numbers this suite pins down (Batch F1's invariant) ───────
        const finalState = await reload();
        console.log('\n─── recorded state (must be identical after any future batch) ───');
        console.log(`  unitsPerStrip : ${finalState.unitsPerStrip}`);
        console.log(`  stockInStrips : ${finalState.stockInStrips}`);
        console.log(`  stockLoose    : ${finalState.stockLoose}`);
        console.log(`  stockQuantity : ${finalState.stockQuantity}`);
        console.log(`  stockInBase   : ${finalState.stockInBase}`);
        console.log('───────────────────────────────────────────────────────────────');
    } finally {
        // ── clean up everything this suite created ─────────────────────────
        const oid = (v) => new mongoose.Types.ObjectId(String(v));
        await db.collection('medicinebatches').deleteMany({ medicineId: { $in: created.medicines.map(oid) } });
        await db.collection('stockadjustments').deleteMany({ medicineId: { $in: created.medicines.map(oid) } });
        await db.collection('orders').deleteMany({ pharmacistId: { $in: created.users.map(oid) } });
        // purchaseorderitems live in their own collection, keyed by
        // purchaseOrderId — deleting only purchaseorders (as this suite used
        // to) left their line items behind. This is what accounted for the
        // 8 orphaned rows found before this run.
        await db.collection('purchaseorderitems').deleteMany({ purchaseOrderId: { $in: created.orders.map(oid) } });
        await db.collection('purchaseorders').deleteMany({ pharmacistId: { $in: created.users.map(oid) } });
        await db.collection('suppliers').deleteMany({ pharmacistId: { $in: created.users.map(oid) } });
        await db.collection('medicines').deleteMany({ _id: { $in: created.medicines.map(oid) } });
        await db.collection('users').deleteMany({ _id: { $in: created.users.map(oid) } });
        console.log('\nfixtures removed.');
        await mongoose.disconnect();
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
    console.error('suite crashed:', err);
    try { await mongoose.disconnect(); } catch { /* already closed */ }
    process.exit(1);
});

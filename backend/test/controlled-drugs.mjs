/**
 * Controlled drug compliance — online block, POS register, packing register.
 *
 *   node backend/test/controlled-drugs.mjs
 *
 * Starts its OWN server on port 5058, creates its own pharmacist / cashier /
 * customer / admin / medicines / lot, drives the real routes, and deletes
 * everything it created.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const PORT = 5058;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TAG = 'ctrldrug';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
    if (ok) { passed += 1; console.log(`PASS  ${name}`); }
    else { failed += 1; console.log(`FAIL  ${name}${detail ? `   ${detail}` : ''}`); }
};

const api = async (token, method, url, body) => {
    const res = await fetch(`${BASE_URL}${url}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* empty */ }
    return { status: res.status, body: json };
};

const created = { users: [], medicines: [], orders: [], batches: [] };
let server = null;

async function main() {
    await mongoose.connect(process.env.MONGO_URI);
    const { default: User } = await import('../models/User.js');
    const { default: Order } = await import('../models/Order.js');
    const { default: Medicine } = await import('../models/Medicine.js');
    const { default: MedicineBatch } = await import('../models/MedicineBatch.js');
    const { default: ControlledDrugLog } = await import('../models/ControlledDrugLog.js');
    const { default: ControlledDrugBlockLog } = await import('../models/ControlledDrugBlockLog.js');
    const { generateToken } = await import('../utils/jwt.js');

    server = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, PORT: String(PORT) },
        stdio: 'ignore',
    });
    for (let i = 0; i < 60; i += 1) {
        const ok = await fetch(`${BASE_URL}/api/medicines/search`).then((r) => r.ok).catch(() => false);
        if (ok) break;
        await sleep(500);
        if (i === 59) throw new Error('test server did not start');
    }

    try {
        const stamp = Date.now();
        const mk = async (fields) => {
            const u = new User({
                password: 'CtrlDrug123!', phone: '03001116666',
                email: `${TAG}.${fields.role}.${stamp}@example.com`, ...fields,
            });
            await u.save({ validateBeforeSave: false });
            created.users.push(u._id);
            return u;
        };
        const pharmacist = await mk({
            role: 'pharmacist', name: 'pharm', pharmacyName: `${TAG} Pharmacy`, licenseNumber: `${TAG}-${stamp}`,
            address: '1 Test Street', cnic: `35201${String(stamp).slice(-8)}`, isApproved: true, isSubscribed: true,
            subscriptionStatus: 'active', subscriptionExpiry: new Date(Date.now() + 30 * 864e5),
        });
        const cashier = await mk({ role: 'cashier', name: 'cash', parentId: pharmacist._id, isApproved: true });
        const customer = await mk({ role: 'user', name: 'cust', isApproved: true });
        const admin = await mk({ role: 'admin', name: 'adm', isApproved: true });
        const [cTok, cashTok, pTok, aTok] = [customer, cashier, pharmacist, admin].map((u) => generateToken(u._id));

        const expiry = new Date(Date.now() + 365 * 864e5);
        const med = async (name, price, extra = {}) => {
            const m = await Medicine.create({
                name: `${TAG} ${name}`, price, stockQuantity: 100, stockInBase: 100, category: 'Pain Relief',
                expiryDate: expiry, pharmacistId: pharmacist._id, description: 'fixture', baseUnit: 'Tablet',
                packLevels: [{ unitName: 'Tablet', factorFromBase: 1, price, isSellingUnit: true }], ...extra,
            });
            created.medicines.push(m._id);
            return m;
        };
        const ctrl = await med('Alprazolam', 200, { isControlledDrug: true });
        const plain = await med('Panadol', 200);
        const lot = await MedicineBatch.create({
            medicineId: ctrl._id, pharmacistId: pharmacist._id, batchNumber: 'LOT-CD-77', expiryDate: expiry,
            quantityReceived: 100, quantityRemaining: 100, landedCostPerUnit: 50, costKnown: true,
        });
        created.batches.push(lot._id);

        const address = { street: '1 Test St', city: 'Lahore', state: 'Punjab', zipCode: '54000' };
        const buy = (items, extra = {}) => api(cTok, 'POST', '/api/orders/user', {
            items: items.map((m) => ({ medicineId: String(m._id), units: [{ unitName: 'Tablet', quantity: 1 }] })),
            deliveryAddress: address, contactNumber: '03001116666', paymentMethod: 'COD', ...extra,
        });

        // ── Part 1: the online channel is closed ───────────────────────────
        const before = (await api(aTok, 'GET', '/api/admin/controlled-blocked')).body?.data?.count || 0;

        const r1 = await buy([ctrl]);
        check('COD order with a controlled drug -> 403 CONTROLLED_DRUG_BLOCKED',
            r1.status === 403 && r1.body?.code === 'CONTROLLED_DRUG_BLOCKED', JSON.stringify(r1.body));
        check('the refusal says to visit the pharmacy in person', /visit the pharmacy in person/.test(r1.body?.message || ''));
        check('no order was created', (await Order.countDocuments({ customerId: customer._id })) === 0);
        check('no stock was taken', (await Medicine.findById(ctrl._id)).stockInBase === 100);

        const r2 = await api(cTok, 'POST', '/api/payments/create-checkout-session', {
            items: [{ medicineId: String(ctrl._id), units: [{ unitName: 'Tablet', quantity: 1 }] }],
            deliveryAddress: address, contactNumber: '03001116666',
            successUrl: 'http://localhost:5173/ok', cancelUrl: 'http://localhost:5173/no',
        });
        check('Stripe route refuses a controlled drug too, before any payment',
            r2.status === 403 && r2.body?.code === 'CONTROLLED_DRUG_BLOCKED', JSON.stringify(r2.body));

        const r3 = await buy([ctrl], { orderType: 'pickup', deliveryAddress: undefined });
        check('a PICKUP order with a controlled drug is refused as well', r3.status === 403 && r3.body?.code === 'CONTROLLED_DRUG_BLOCKED',
            JSON.stringify(r3.body));

        const r4 = await buy([plain, ctrl]);
        check('a mixed cart is refused outright', r4.status === 403 && r4.body?.code === 'CONTROLLED_DRUG_BLOCKED');
        check('nothing from the mixed cart was ordered', (await Order.countDocuments({ customerId: customer._id })) === 0
            && (await Medicine.findById(plain._id)).stockInBase === 100);

        const logs = await ControlledDrugBlockLog.find({ customerId: customer._id }).lean();
        check('each blocked attempt is logged (customer, medicine, name, time, channel online)',
            logs.length === 4 && logs.every((l) => String(l.medicineId) === String(ctrl._id)
                && l.medicineName === ctrl.name && l.channel === 'online' && l.attemptedAt), `rows=${logs.length}`);
        const after = (await api(aTok, 'GET', '/api/admin/controlled-blocked')).body?.data?.count || 0;
        check('admin stat counts the blocked attempts this month', after - before === 4, `${before} -> ${after}`);

        const ok = await buy([plain]);
        check('a non-controlled order still goes through normally', ok.status >= 200 && ok.status < 300, JSON.stringify(ok.body));
        const placed = await Order.findOne({ customerId: customer._id });
        if (placed) created.orders.push(placed._id);

        // ── Part 2: POS ────────────────────────────────────────────────────
        const sale = (info) => api(cashTok, 'POST', '/api/cashier/sale', {
            items: [{ medicineId: String(ctrl._id), units: [{ unitName: 'Tablet', quantity: 2 }] }],
            paymentMethod: 'cash', ...(info ? { controlledDrugInfo: info } : {}),
        });
        const good = {
            patientName: 'Test Patient', patientCNIC: '4220112345671', prescriptionRefNumber: 'RX-100',
            doctorName: 'Dr Test', doctorPMDC: 'PMDC-555',
        };

        const s1 = await sale(null);
        check('POS sale with no controlled details is refused', s1.status === 400 && s1.body?.code === 'CONTROLLED_DRUG_INFO_REQUIRED',
            JSON.stringify(s1.body));
        const s2 = await sale({ ...good, patientCNIC: '123' });
        check('a malformed CNIC is refused', s2.status === 400 && s2.body?.code === 'INVALID_CNIC', JSON.stringify(s2.body));
        const s3 = await sale({ ...good, doctorPMDC: '   ' });
        check('a blank doctor PMDC is refused', s3.status === 400 && s3.body?.code === 'CONTROLLED_DRUG_INFO_REQUIRED');
        check('refused attempts left no sale and no register row',
            (await ControlledDrugLog.countDocuments({ sellingPharmacistId: pharmacist._id })) === 0
            && (await Medicine.findById(ctrl._id)).stockInBase === 100);

        const s4 = await sale(good);
        check('a fully filled sale completes', s4.status >= 200 && s4.status < 300, JSON.stringify(s4.body));
        const row = await ControlledDrugLog.findOne({ sellingPharmacistId: pharmacist._id });
        if (row) created.orders.push(row.orderId);
        check('register row has every required field',
            row && row.medicineName === ctrl.name && row.quantitySold === 2 && row.patientName === 'Test Patient'
            && row.prescriptionRefNumber === 'RX-100' && row.doctorName === 'Dr Test' && row.doctorPMDC === 'PMDC-555'
            && String(row.sellingPharmacistId) === String(pharmacist._id) && String(row.cashierId) === String(cashier._id)
            && row.orderId && row.soldAt, JSON.stringify(row));
        check('CNIC is stored in dashed form', row?.patientCNIC === '42201-1234567-1', row?.patientCNIC);
        check('batch number comes from the lot that was consumed', row?.batchNumber === 'LOT-CD-77', row?.batchNumber);

        // ── Packing an assigned order that contains a controlled drug ──────
        const packed = await Order.create({
            customerId: customer._id, customerName: 'cust', pharmacistId: pharmacist._id,
            items: [{
                medicineId: ctrl._id, name: ctrl.name, quantity: 3, unitPrice: 200, totalPrice: 600,
                isControlledDrug: true,
                batchConsumption: [{ medicineBatchId: lot._id, quantityConsumed: 3, costAtSale: 50 }],
            }],
            totalAmount: 600, orderType: 'pickup', paymentMethod: 'cod', paymentStatus: 'COD',
            orderStatus: 'Preparing', assignedTo: cashier._id, contactNumber: '03001116666',
        });
        created.orders.push(packed._id);
        const pack = (info) => api(cashTok, 'POST', '/api/cashier/sale', {
            items: [{ medicineId: String(ctrl._id), units: [{ unitName: 'Tablet', quantity: 3 }] }],
            paymentMethod: 'cash', ...(info ? { controlledDrugInfo: info } : {}),
        });
        const p1 = await pack(null);
        check('packing a controlled order without details is refused', p1.status === 400 && p1.body?.code === 'CONTROLLED_DRUG_INFO_REQUIRED');
        check('and the order stays in hand', (await Order.findById(packed._id)).orderStatus === 'Preparing');
        const p2 = await pack(good);
        check('packing with details completes (ORDER_READY)', p2.status === 200 && p2.body?.code === 'ORDER_READY', JSON.stringify(p2.body));
        const prow = await ControlledDrugLog.findOne({ orderId: packed._id });
        check('the packing path now writes the register row (with the order lot as batch number)',
            prow && prow.quantitySold === 3 && prow.batchNumber === 'LOT-CD-77' && prow.patientCNIC === '42201-1234567-1',
            JSON.stringify(prow));
        check('a retry does not duplicate the row', (await ControlledDrugLog.countDocuments({ orderId: packed._id })) === 1);

        // ── Part 3: the register ───────────────────────────────────────────
        const reg = await api(pTok, 'GET', '/api/controlled-drugs');
        check('register lists the POS sale and the packed order, nothing else',
            reg.status === 200 && reg.body?.count === 2, JSON.stringify(reg.body?.count));
        check('every register row carries the full record',
            (reg.body?.data || []).every((r) => r.patientCNIC && r.patientName && r.prescriptionRefNumber
                && r.doctorName && r.doctorPMDC && r.medicineName && r.batchNumber && r.cashierId?.name));
        check('no online-channel order appears in the register',
            (reg.body?.data || []).every((r) => String(r.orderId) !== String(placed?._id)));
    } finally {
        const { default: Order } = await import('../models/Order.js');
        const { default: User } = await import('../models/User.js');
        const { default: Medicine } = await import('../models/Medicine.js');
        const { default: MedicineBatch } = await import('../models/MedicineBatch.js');
        const { default: ControlledDrugLog } = await import('../models/ControlledDrugLog.js');
        const { default: ControlledDrugBlockLog } = await import('../models/ControlledDrugBlockLog.js');
        const { default: Notification } = await import('../models/Notification.js');
        await ControlledDrugBlockLog.deleteMany({ customerId: { $in: created.users } });
        await ControlledDrugLog.deleteMany({ sellingPharmacistId: { $in: created.users } });
        await Notification.deleteMany({ userId: { $in: created.users } });
        await Order.deleteMany({ $or: [{ _id: { $in: created.orders } }, { pharmacistId: { $in: created.users } }, { customerId: { $in: created.users } }] });
        await MedicineBatch.deleteMany({ $or: [{ _id: { $in: created.batches } }, { pharmacistId: { $in: created.users } }] });
        await Medicine.deleteMany({ _id: { $in: created.medicines } });
        await User.deleteMany({ _id: { $in: created.users } });
        if (server) server.kill();
        await mongoose.disconnect();
    }
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}

main().catch((e) => {
    console.error(e);
    if (server) server.kill();
    process.exit(1);
});

/**
 * POS unit selection + packing shortfall.
 *
 *   node backend/test/pos-shortfall.mjs
 *
 * Starts its OWN server on port 5056, creates its own pharmacist / cashier /
 * customer / medicines / orders, drives the real HTTP routes, and deletes
 * everything it created. Covers:
 *
 *   1. GET /cashier/medicines returns packLevels and baseUnit (the till rebuilt
 *      levels as "Unit" without them).
 *   2. A regular sale in real pack units succeeds; "Unit" is still refused.
 *   3. Packing an assigned order where one item has zero stock: record the
 *      shortfall and the pick completes; the order, totals, missed sale and
 *      notifications all reflect it.
 *   4. 4 requested / 2 available: add 2, record 2 short, complete.
 *   5. A pick that does not add up (picked + short != ordered) is still refused.
 *   6. An order with nothing suppliable is refused with ORDER_FULLY_SHORT.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const PORT = 5056;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TAG = 'posshort';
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

const created = { users: [], medicines: [], orders: [] };
let server = null;

async function main() {
    await mongoose.connect(process.env.MONGO_URI);
    const { default: User } = await import('../models/User.js');
    const { default: Order } = await import('../models/Order.js');
    const { default: Medicine } = await import('../models/Medicine.js');
    const { default: MissedSale } = await import('../models/MissedSale.js');
    const { default: Notification } = await import('../models/Notification.js');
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
                password: 'PosShort123!', phone: '03001118888',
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
        const cashTok = generateToken(cashier._id);

        const expiry = new Date(Date.now() + 365 * 864e5);
        const med = async (fields) => {
            const m = await Medicine.create({
                category: 'Pain Relief', expiryDate: expiry, pharmacistId: pharmacist._id,
                description: 'fixture', baseUnit: 'Tablet', ...fields,
            });
            created.medicines.push(m._id);
            return m;
        };
        const pan = await med({
            name: `${TAG} Panadol Extra`, price: 5, stripPrice: 50, loosePrice: 5, unitsPerStrip: 10,
            stockInStrips: 10, stockLoose: 0, stockQuantity: 100, stockInBase: 100,
            packLevels: [
                { unitName: 'Tablet', factorFromBase: 1, price: 5, isSellingUnit: true },
                { unitName: 'Strip', factorFromBase: 10, price: 50, isPurchaseUnit: true, isSellingUnit: true },
            ],
        });
        const adf = await med({
            name: `${TAG} AD Folic`, price: 20, stockQuantity: 0, stockInBase: 0,
            packLevels: [{ unitName: 'Tablet', factorFromBase: 1, price: 20, isSellingUnit: true }],
        });
        const asp = await med({
            name: `${TAG} Aspirin`, price: 10, stockQuantity: 2, stockInBase: 2,
            packLevels: [{ unitName: 'Tablet', factorFromBase: 1, price: 10, isSellingUnit: true }],
        });

        // ── 1. the till's medicine list carries the base-unit fields ───────
        const list = await api(cashTok, 'GET', '/api/cashier/medicines');
        const listed = (list.body?.data || []).find((m) => String(m._id) === String(pan._id));
        check('POS medicine list includes packLevels (Tablet + Strip)',
            Array.isArray(listed?.packLevels) && listed.packLevels.map((l) => l.unitName).join() === 'Tablet,Strip',
            JSON.stringify(listed));
        check('POS medicine list includes baseUnit and stockInBase',
            listed?.baseUnit === 'Tablet' && listed?.stockInBase === 100);

        // ── 2. a regular sale ──────────────────────────────────────────────
        const sale = await api(cashTok, 'POST', '/api/cashier/sale', {
            items: [{ medicineId: String(pan._id), units: [{ unitName: 'Strip', quantity: 1 }, { unitName: 'Tablet', quantity: 3 }] }],
            paymentMethod: 'cash',
        });
        check('regular sale in real pack units succeeds', sale.status >= 200 && sale.status < 300, JSON.stringify(sale.body));
        const afterSale = await Medicine.findById(pan._id);
        check('13 tablets deducted', afterSale.stockInBase === 87, String(afterSale.stockInBase));
        const bad = await api(cashTok, 'POST', '/api/cashier/sale', {
            items: [{ medicineId: String(pan._id), units: [{ unitName: 'Unit', quantity: 1 }] }],
            paymentMethod: 'cash',
        });
        check('a made-up "Unit" is still refused', bad.status === 400 && /not a sellable unit/.test(bad.body?.message || ''),
            JSON.stringify(bad.body));

        // ── packing fixtures ───────────────────────────────────────────────
        const newOrder = async (lines, extra = {}) => {
            const items = lines.map(([m, quantity, unitPrice]) => ({
                medicineId: m._id, name: m.name, quantity, unitPrice, totalPrice: quantity * unitPrice,
            }));
            const o = await Order.create({
                customerId: customer._id, customerName: 'cust', pharmacistId: pharmacist._id,
                items, totalAmount: items.reduce((s, i) => s + i.totalPrice, 0),
                orderType: 'online', paymentMethod: 'online', paymentStatus: 'Paid',
                orderStatus: 'Preparing', assignedTo: cashier._id, contactNumber: '03001118888',
                deliveryAddress: { street: '1 St', city: 'DHA', state: 'Punjab', zipCode: '54000' }, ...extra,
            });
            created.orders.push(o._id);
            return o;
        };
        const pack = (cart, shortfalls) => api(cashTok, 'POST', '/api/cashier/sale', {
            items: cart.map(([m, unitName, quantity]) => ({ medicineId: String(m._id), units: [{ unitName, quantity }] })),
            shortfalls: shortfalls.map(([m, quantity]) => ({ medicineId: String(m._id), quantity })),
            paymentMethod: 'cash',
        });

        // ── 3. an item with zero stock ─────────────────────────────────────
        const a = await newOrder([[adf, 4, 20], [pan, 2, 5]]);
        const ra = await pack([[pan, 'Tablet', 2]], [[adf, 4]]);
        check('packing with a zero-stock item: record the shortfall and complete', ra.status === 200 && ra.body?.code === 'ORDER_READY',
            JSON.stringify(ra.body));
        check('response lists what was not supplied', ra.body?.shortfalls?.length === 1 && ra.body.shortfalls[0].quantity === 4);
        const aDb = await Order.findById(a._id);
        check('order keeps only the fulfilled line', aDb.items.length === 1 && String(aDb.items[0].medicineId) === String(pan._id));
        check('order total is reduced by the missing value (Rs 90 -> Rs 10)', aDb.totalAmount === 10, String(aDb.totalAmount));
        check('shortfall recorded on the order, refund flagged for a prepaid order',
            aDb.shortfall.amount === 80 && aDb.shortfall.refundDue === true);
        check('order status moved forward', ['Ready', 'available_for_pickup'].includes(aDb.orderStatus), aDb.orderStatus);
        const msA = await MissedSale.findOne({ orderId: a._id });
        check('a missed sale is logged against the order', msA && msA.requestedQty === 4 && msA.reason === 'out_of_stock');
        const nA = await Notification.findOne({ userId: customer._id, relatedId: String(a._id), title: 'Part of your order is unavailable' })
            || await Notification.findOne({ userId: customer._id, title: 'Part of your order is unavailable' });
        check('customer is notified of the shortfall', !!nA && /AD Folic/.test(nA.body), nA?.body);
        const mA = await Notification.findOne({ userId: pharmacist._id, title: 'Refund owed to customer' });
        check('manager is told a refund is owed', !!mA);
        check('stock was not put back for the missing units', (await Medicine.findById(adf._id)).stockInBase === 0);

        // ── 4. 4 requested, only 2 available ───────────────────────────────
        const b = await newOrder([[asp, 4, 10]]);
        const rb = await pack([[asp, 'Tablet', 2]], [[asp, 2]]);
        check('4 requested / 2 packed / 2 short completes', rb.status === 200 && rb.body?.code === 'ORDER_READY', JSON.stringify(rb.body));
        const bDb = await Order.findById(b._id);
        check('fulfilled quantity is 2 with a shortfall of 2 noted',
            bDb.items[0].quantity === 2 && bDb.items[0].shortfallQty === 2 && bDb.totalAmount === 20,
            JSON.stringify(bDb.items[0]));
        check('missed sale logged for the 2 missing', (await MissedSale.findOne({ orderId: b._id }))?.requestedQty === 2);

        // ── 5. a pick that does not add up is still refused ────────────────
        const c = await newOrder([[pan, 3, 5]]);
        const rc = await pack([[pan, 'Tablet', 2]], [[pan, 2]]);
        check('picked 2 + short 2 against an order of 3 is refused', rc.status === 400 && rc.body?.code === 'ORDER_MISMATCH',
            JSON.stringify(rc.body));
        check('a refused check leaves the order untouched',
            (await Order.findById(c._id)).orderStatus === 'Preparing' && (await Order.findById(c._id)).totalAmount === 15);
        const rc2 = await pack([[pan, 'Tablet', 1]], [[pan, 2]]);
        check('correcting it (1 picked + 2 short) completes', rc2.status === 200 && rc2.body?.code === 'ORDER_READY', JSON.stringify(rc2.body));

        // ── 6. nothing suppliable ──────────────────────────────────────────
        const d = await newOrder([[adf, 2, 20]]);
        const rd = await pack([[pan, 'Tablet', 1]], [[adf, 2]]);
        check('an order with nothing suppliable is refused', rd.status === 400 && rd.body?.code === 'ORDER_FULLY_SHORT',
            JSON.stringify(rd.body));
        check('and stays in hand', (await Order.findById(d._id)).orderStatus === 'Preparing');
    } finally {
        const { default: Order } = await import('../models/Order.js');
        const { default: User } = await import('../models/User.js');
        const { default: Medicine } = await import('../models/Medicine.js');
        const { default: MissedSale } = await import('../models/MissedSale.js');
        const { default: Notification } = await import('../models/Notification.js');
        await Notification.deleteMany({ userId: { $in: created.users } });
        await MissedSale.deleteMany({ pharmacistId: { $in: created.users } });
        await Order.deleteMany({ $or: [{ _id: { $in: created.orders } }, { pharmacistId: { $in: created.users } }] });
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

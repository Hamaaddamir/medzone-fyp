/**
 * Delivery minimum order — the Rs 150 floor applies to the MEDICINE subtotal only.
 *
 *   node backend/test/min-order.mjs
 *
 * Starts its OWN server on port 5057, creates its own pharmacist / customer /
 * medicines, drives the real routes, and deletes everything it created.
 *
 *   - Rs 100 of medicine (+ Rs 100 fee would make 200): refused, COD and online
 *   - Rs 150 of medicine: accepted; stored total 150, delivery fee 100 (pays Rs 250)
 *   - a pickup order has no minimum
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const PORT = 5057;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TAG = 'minord';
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
                password: 'MinOrd123!', phone: '03001117777',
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
        const customer = await mk({ role: 'user', name: 'cust', isApproved: true });
        const tok = generateToken(customer._id);

        const med = async (name, price) => {
            const m = await Medicine.create({
                name: `${TAG} ${name}`, price, stockQuantity: 100, stockInBase: 100, category: 'Pain Relief',
                expiryDate: new Date(Date.now() + 365 * 864e5), pharmacistId: pharmacist._id, description: 'fixture',
                baseUnit: 'Tablet',
                packLevels: [{ unitName: 'Tablet', factorFromBase: 1, price, isSellingUnit: true }],
            });
            created.medicines.push(m._id);
            return m;
        };
        const m100 = await med('Rs100', 100);
        const m150 = await med('Rs150', 150);
        const m50 = await med('Rs50', 50);

        const address = { street: '1 Test St', city: 'Lahore', state: 'Punjab', zipCode: '54000' };
        const order = (m, extra = {}) => api(tok, 'POST', '/api/orders/user', {
            items: [{ medicineId: String(m._id), units: [{ unitName: 'Tablet', quantity: 1 }] }],
            deliveryAddress: address, contactNumber: '03001117777', paymentMethod: 'COD', ...extra,
        });

        // ── below the minimum ──────────────────────────────────────────────
        const low = await order(m100);
        check('Rs 100 of medicine is refused (cash on delivery)', low.status === 400 && low.body?.code === 'MIN_ORDER_NOT_MET',
            JSON.stringify(low.body));
        check('the message says the delivery fee is extra',
            /Minimum order of Rs 150 required for delivery/.test(low.body?.message || '')
            && /delivery fee is extra/.test(low.body?.message || ''), low.body?.message);
        const lowStock = await Medicine.findById(m100._id);
        check('no stock was taken for the refused order', lowStock.stockInBase === 100, String(lowStock.stockInBase));

        const lowOnline = await api(tok, 'POST', '/api/payments/create-checkout-session', {
            items: [{ medicineId: String(m100._id), units: [{ unitName: 'Tablet', quantity: 1 }] }],
            deliveryAddress: address, contactNumber: '03001117777',
            successUrl: 'http://localhost:5173/ok', cancelUrl: 'http://localhost:5173/no',
        });
        check('Rs 100 of medicine is refused for online payment too',
            lowOnline.status === 400 && lowOnline.body?.code === 'MIN_ORDER_NOT_MET', JSON.stringify(lowOnline.body));

        // ── exactly the minimum ────────────────────────────────────────────
        const ok = await order(m150);
        check('Rs 150 of medicine is accepted', ok.status >= 200 && ok.status < 300, JSON.stringify(ok.body));
        const placed = await Order.findOne({ customerId: customer._id }).sort({ createdAt: -1 });
        if (placed) created.orders.push(placed._id);
        check('stored medicine total is Rs 150 and delivery fee Rs 100 (customer pays Rs 250)',
            placed && placed.totalAmount === 150 && placed.deliveryFee === 100,
            placed && `${placed.totalAmount} + ${placed.deliveryFee}`);

        // ── pickup is exempt ───────────────────────────────────────────────
        const pickup = await order(m50, { orderType: 'pickup', deliveryAddress: undefined });
        check('a Rs 50 pickup order is allowed (no delivery, no minimum)', pickup.status >= 200 && pickup.status < 300,
            JSON.stringify(pickup.body));
        const pk = await Order.findOne({ customerId: customer._id, orderType: 'pickup' });
        if (pk) created.orders.push(pk._id);
    } finally {
        const { default: Order } = await import('../models/Order.js');
        const { default: User } = await import('../models/User.js');
        const { default: Medicine } = await import('../models/Medicine.js');
        const { default: Notification } = await import('../models/Notification.js');
        await Notification.deleteMany({ userId: { $in: created.users } });
        await Order.deleteMany({ $or: [{ _id: { $in: created.orders } }, { pharmacistId: { $in: created.users } }, { customerId: { $in: created.users } }] });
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

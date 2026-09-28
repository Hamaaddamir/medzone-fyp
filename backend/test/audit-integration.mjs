// Temporary audit verification script — creates disposable fixtures, exercises the
// fixed endpoints over real HTTP, then removes everything it created.
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from '../models/User.js';
import Medicine from '../models/Medicine.js';
import Order from '../models/Order.js';
import Conversation from '../models/Conversation.js';

dotenv.config();
const API = 'http://localhost:5000/api';
const TAG = 'audit-fixture-';
const PW = 'auditPass123';

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { fail++; console.log(`  FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

await mongoose.connect(process.env.MONGO_URI);

// ── Fixtures ──────────────────────────────────────────────────────────────
const cleanup = async () => {
    const users = await User.find({ email: { $regex: `^${TAG}` } }).select('_id');
    const ids = users.map((u) => u._id);
    await Order.deleteMany({ $or: [{ customerId: { $in: ids } }, { pharmacistId: { $in: ids } }, { soldBy: { $in: ids } }] });
    await Conversation.deleteMany({ participants: { $in: ids } });
    await Medicine.deleteMany({ pharmacistId: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
};
await cleanup();

const year = new Date(); year.setFullYear(year.getFullYear() + 2);

const manager = await User.create({
    name: 'Audit Manager', email: `${TAG}manager@example.com`, password: PW,
    role: 'pharmacist', pharmacyName: 'Audit Pharmacy', licenseNumber: 'AUD-1',
    cnic: '12345-1234567-1', address: 'Audit Street', isApproved: true,
    isSubscribed: true, subscriptionStatus: 'active', subscriptionExpiry: year,
});
const customer = await User.create({ name: 'Audit Customer', email: `${TAG}customer@example.com`, password: PW, role: 'user' });
const customer2 = await User.create({ name: 'Audit Customer 2', email: `${TAG}customer2@example.com`, password: PW, role: 'user' });
const cashier = await User.create({
    name: 'Audit Cashier', email: `${TAG}cashier@example.com`, password: PW,
    role: 'cashier', parentId: manager._id, isApproved: true, isActive: true,
});
// Batch F1 — a NEW medicine must declare a base unit (Medicine.js's
// pre('validate') hook).
const med = await Medicine.create({
    name: 'Audit Tablet', price: 500, stockQuantity: 100, category: 'Other',
    expiryDate: year, pharmacistId: manager._id, baseUnit: 'Unit',
});
const rx = await Medicine.create({
    name: 'Audit Controlled', price: 900, stockQuantity: 50, category: 'Antibiotics',
    expiryDate: year, prescriptionRequired: true, pharmacistId: manager._id, baseUnit: 'Unit',
});

// ── HTTP helpers (cookie jar per identity) ────────────────────────────────
const login = async (email) => {
    const r = await fetch(`${API}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PW }),
    });
    const setCookie = r.headers.getSetCookie?.() || [];
    const token = setCookie.map((c) => c.split(';')[0]).find((c) => c.startsWith('token='));
    if (!token) throw new Error(`login failed for ${email}: ${r.status} ${await r.text()}`);
    return { cookie: token, setCookie };
};

const call = async (session, method, path, body) => {
    const r = await fetch(`${API}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Cookie: session.cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    return { status: r.status, json };
};

const asCustomer = await login(customer.email);
const asCustomer2 = await login(customer2.email);
const asManager = await login(manager.email);
const asCashier = await login(cashier.email);

const stockOf = async (id) => (await Medicine.findById(id).select('stockQuantity').lean()).stockQuantity;

console.log('\n=== 7. Bug #1: session cookie has no expiry ===');
check('login Set-Cookie carries no Expires/Max-Age',
    !/expires=|max-age=/i.test(asCustomer.setCookie.join(';')),
    asCustomer.setCookie.join(';'));

console.log('\n=== 1. Stripe checkout: client cannot set the price ===');
{
    const before = await stockOf(med._id);
    const r = await call(asCustomer, 'POST', '/payments/create-checkout-session', {
        items: [{ medicineId: med._id, name: 'Free stuff', quantity: 1, unitPrice: 1, totalPrice: 1 }],
        totalAmount: 1, pharmacyId: customer._id, contactNumber: '0300',
    });
    // Stripe may not be reachable/configured; what matters is the stored order.
    const order = await Order.findOne({ customerId: customer._id }).sort({ createdAt: -1 }).lean();
    if (order) {
        check('order total is the DB price, not the Rs 1 the client sent', order.totalAmount === 500, `got ${order.totalAmount}`);
        check('line unitPrice is the DB price', order.items?.[0]?.unitPrice === 500, `got ${order.items?.[0]?.unitPrice}`);
        check('line name is the DB name, not the client string', order.items?.[0]?.name === 'Audit Tablet', `got ${order.items?.[0]?.name}`);
        check('pharmacistId derived from the medicine, not the client', String(order.pharmacistId) === String(manager._id), `got ${order.pharmacistId}`);
    } else {
        check('checkout rejected outright (Stripe unavailable) rather than trusting client price', r.status >= 400, JSON.stringify(r.json));
        check('no stock leaked on the failed path', (await stockOf(med._id)) === before, `${before} -> ${await stockOf(med._id)}`);
    }
}
{
    const r = await call(asCustomer, 'POST', '/payments/create-checkout-session', {
        items: [{ name: 'Phantom line', quantity: 1, unitPrice: 5 }], contactNumber: '0300',
    });
    check('item with no medicineId is rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
}

console.log('\n=== 2. POS: cashier cannot set the sale price ===');
{
    const before = await stockOf(med._id);
    const r = await call(asCashier, 'POST', '/cashier/sale', {
        items: [{ medicineId: med._id, units: [{ unitName: 'Unit', quantity: 2 }] }],
        paymentMethod: 'cash', totalAmount: 2,
    });
    check('sale accepted', r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
    check('sale total is DB price x qty (1000), not the 2 the cashier sent', r.json?.totalAmount === 1000, `got ${r.json?.totalAmount}`);
    const sale = await Order.findById(r.json?.orderId).lean();
    check('stored order total is 1000', sale?.totalAmount === 1000, `got ${sale?.totalAmount}`);
    check('stock deducted by 2', (await stockOf(med._id)) === before - 2);
}
{
    const before = await stockOf(med._id);
    const r = await call(asCashier, 'POST', '/cashier/sale', {
        items: [{ medicineId: med._id, units: [{ unitName: 'Unit', quantity: -5 }] }], paymentMethod: 'cash',
    });
    check('negative quantity rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    check('negative quantity did NOT inflate stock', (await stockOf(med._id)) === before, `${before} -> ${await stockOf(med._id)}`);
}

console.log('\n=== 3. Prescription requirement cannot be bypassed ===');
{
    const before = await stockOf(rx._id);
    const r = await call(asCustomer, 'POST', '/orders/user', {
        items: [{ medicineId: rx._id, quantity: 1 }], prescriptionUrl: 'x',
        deliveryAddress: { street: 'a' }, contactNumber: '0300', paymentMethod: 'COD',
    });
    check('fake prescriptionUrl "x" rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    check('stock rolled back after the rejection', (await stockOf(rx._id)) === before, `${before} -> ${await stockOf(rx._id)}`);
}
{
    const r = await call(asCustomer, 'POST', '/orders/user', {
        items: [{ medicineId: rx._id, quantity: 1 }],
        prescriptionUrl: '/uploads/prescriptions/../../../.env',
        deliveryAddress: { street: 'a' }, contactNumber: '0300', paymentMethod: 'COD',
    });
    check('traversal prescriptionUrl rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
}
{
    const r = await call(asCustomer, 'POST', '/orders/user', {
        items: [{ medicineId: rx._id, quantity: 1 }],
        prescriptionUrl: '/uploads/prescriptions/never-uploaded-9999.jpg',
        deliveryAddress: { street: 'a' }, contactNumber: '0300', paymentMethod: 'COD',
    });
    check('well-formed but non-existent prescription file rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
}

console.log('\n=== 14. COD paymentMethod is persisted / order still works ===');
let codOrderId = null;
{
    const before = await stockOf(med._id);
    const r = await call(asCustomer, 'POST', '/orders/user', {
        items: [{ medicineId: med._id, quantity: 3 }],
        deliveryAddress: { street: 'a', city: 'b' }, contactNumber: '0300', paymentMethod: 'COD',
    });
    check('REGRESSION: plain COD order still succeeds', r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
    const o = r.json?.data?.[0];
    codOrderId = o?._id;
    check('COD order stores paymentMethod "cod"', o?.paymentMethod === 'cod', `got ${o?.paymentMethod}`);
    check('COD total is server-computed (1500)', o?.totalAmount === 1500, `got ${o?.totalAmount}`);
    check('stock deducted by 3', (await stockOf(med._id)) === before - 3);
}
{
    const before = await stockOf(med._id);
    const r = await call(asCustomer, 'POST', '/orders/user', {
        items: [{ medicineId: med._id, quantity: 1.5 }],
        deliveryAddress: { street: 'a' }, contactNumber: '0300', paymentMethod: 'COD',
    });
    check('fractional quantity rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    check('fractional quantity left stock untouched', (await stockOf(med._id)) === before);
}

console.log('\n=== 13. Order status skipping ===');
{
    const r = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Delivered' });
    check('Pending -> Delivered blocked', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    const r2 = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Dispatched' });
    check('Pending -> Dispatched blocked', r2.status === 400, `${r2.status} ${JSON.stringify(r2.json)}`);
    const r3 = await call(asManager, 'PUT', `/orders/${codOrderId}/accept`);
    check('REGRESSION: Pending -> Confirmed still allowed', r3.status === 200, `${r3.status} ${JSON.stringify(r3.json)}`);
    const r4 = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Dispatched' });
    check(
        'Confirmed -> Dispatched now blocked until the cashier marks it Ready',
        r4.status === 400 && r4.json?.message === 'Order must be marked Ready by cashier before dispatching',
        `${r4.status} ${JSON.stringify(r4.json)}`
    );
    const r4b = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Ready' });
    check('REGRESSION: Confirmed -> Ready still allowed (manager can mark ready without a cashier)', r4b.status === 200, `${r4b.status} ${JSON.stringify(r4b.json)}`);
    const r4c = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Dispatched' });
    check('Ready -> Dispatched allowed', r4c.status === 200, `${r4c.status} ${JSON.stringify(r4c.json)}`);
    const r5 = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Delivered' });
    check('REGRESSION: Dispatched -> Delivered still allowed', r5.status === 200, `${r5.status} ${JSON.stringify(r5.json)}`);
    const r6 = await call(asManager, 'PUT', `/orders/${codOrderId}/status`, { status: 'Pending' });
    check('terminal order cannot be reopened', r6.status === 400, `${r6.status}`);
}

console.log('\n=== 6. Rejecting an order returns its stock ===');
{
    const before = await stockOf(med._id);
    const place = await call(asCustomer, 'POST', '/orders/user', {
        items: [{ medicineId: med._id, quantity: 4 }],
        deliveryAddress: { street: 'a' }, contactNumber: '0300', paymentMethod: 'COD',
    });
    const id = place.json?.data?.[0]?._id;
    check('stock reserved on placement', (await stockOf(med._id)) === before - 4, `${before} -> ${await stockOf(med._id)}`);
    const rej = await call(asManager, 'PUT', `/orders/${id}/reject`);
    check('reject succeeds', rej.status === 200, `${rej.status} ${JSON.stringify(rej.json)}`);
    check('stock fully restored after reject', (await stockOf(med._id)) === before, `expected ${before}, got ${await stockOf(med._id)}`);
    const again = await call(asManager, 'PUT', `/orders/${id}/reject`);
    check('double reject blocked', again.status === 400, `${again.status}`);
    check('double reject did not double-credit stock', (await stockOf(med._id)) === before, `expected ${before}, got ${await stockOf(med._id)}`);
}

console.log('\n=== 5. Chat conversations are restricted to real relationships ===');
{
    const r = await call(asCustomer, 'POST', '/chat/conversations', { participantId: String(customer2._id) });
    check('customer -> customer blocked', r.status === 403, `${r.status} ${JSON.stringify(r.json)}`);
    const r2 = await call(asCustomer, 'POST', '/chat/conversations', { participantId: String(cashier._id) });
    check('customer -> cashier blocked', r2.status === 403, `${r2.status} ${JSON.stringify(r2.json)}`);
    const r3 = await call(asCustomer, 'POST', '/chat/conversations', { participantId: String(manager._id) });
    check('REGRESSION: customer -> pharmacy still allowed', r3.status === 200 || r3.status === 201, `${r3.status} ${JSON.stringify(r3.json)}`);
    const r4 = await call(asCashier, 'POST', '/chat/conversations', { participantId: String(manager._id) });
    check('REGRESSION: cashier -> own manager still allowed', r4.status === 200 || r4.status === 201, `${r4.status} ${JSON.stringify(r4.json)}`);
}

console.log('\n=== 10. session-status does not leak other customers ===');
{
    // Create a REAL session as customer 1, then try to read it as customer 2.
    const mk = await call(asCustomer, 'POST', '/payments/create-checkout-session', {
        items: [{ medicineId: med._id, quantity: 1 }], contactNumber: '0300',
    });
    const sid = mk.json?.sessionId;
    check('a real checkout session was created for the test', !!sid, JSON.stringify(mk.json));
    if (sid) {
        const mine = await call(asCustomer, 'GET', `/payments/session-status?session_id=${sid}`);
        check('REGRESSION: the buyer can still read their own session', mine.status === 200, `${mine.status} ${JSON.stringify(mine.json)}`);
        const theirs = await call(asCustomer2, 'GET', `/payments/session-status?session_id=${sid}`);
        check('another customer is refused with 403', theirs.status === 403, `${theirs.status} ${JSON.stringify(theirs.json)}`);
        check('and no email/amount leaked in the refusal', !theirs.json?.customer_email && !theirs.json?.amount_total, JSON.stringify(theirs.json));
    }
}

console.log('\n=== 11. Subscription plan cannot be chosen by raw priceId ===');
{
    const r = await call(asManager, 'POST', '/payments/create-subscription', { priceId: 'price_arbitrary_enterprise' });
    check('raw priceId path removed', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    const r2 = await call(asManager, 'POST', '/payments/create-subscription', { planId: 'enterprise_annual' });
    check('pharmacist cannot select a CEO plan', r2.status === 400, `${r2.status} ${JSON.stringify(r2.json)}`);
}

console.log('\n=== 4. Private uploads are authenticated ===');
{
    const anon = await fetch('http://localhost:5000/uploads/chat/whatever.jpg');
    check('anonymous chat image -> 401', anon.status === 401, `${anon.status}`);
    const anonDoc = await fetch('http://localhost:5000/uploads/documents/whatever.pdf');
    check('anonymous document -> 401', anonDoc.status === 401, `${anonDoc.status}`);
    const stranger = await fetch('http://localhost:5000/uploads/documents/whatever.pdf', { headers: { Cookie: asCustomer2.cookie } });
    check('logged-in stranger cannot read a document', stranger.status === 403 || stranger.status === 404, `${stranger.status}`);
    const pub = await fetch('http://localhost:5000/uploads/medicines/whatever.png');
    check('REGRESSION: medicine images stay public (404, not 401)', pub.status === 404, `${pub.status}`);
}

console.log('\n=== 12. Admin reject is scoped to pending pharmacists ===');
{
    // Admin credentials come from the environment. They used to be a hardcoded
    // 'admin123' matching the seed script's committed default — which is exactly
    // the credential that should not exist in the repository. With none supplied
    // the block below falls through to its non-admin assertion, so the suite
    // still runs and still proves the endpoint is role-guarded.
    const adminLogin = async () => {
        const email = process.env.ADMIN_EMAIL;
        const password = process.env.ADMIN_PASSWORD;
        if (!email || !password) return null;

        const r = await fetch(`${API}/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password }),
        });
        const c = (r.headers.getSetCookie?.() || []).map((x) => x.split(';')[0]).find((x) => x.startsWith('token='));
        return c ? { cookie: c } : null;
    };
    const asAdmin = await adminLogin();
    if (!asAdmin) {
        console.log('  SKIP  ADMIN_EMAIL/ADMIN_PASSWORD not set — asserting via a non-admin caller instead');
        const r = await call(asManager, 'DELETE', `/admin/pharmacists/${customer._id}/reject`);
        check('non-admin cannot call the reject endpoint', r.status === 403, `${r.status}`);
    } else {
        const r = await call(asAdmin, 'DELETE', `/admin/pharmacists/${customer._id}/reject`);
        check('admin cannot delete a customer through the pharmacist-reject route', r.status === 404, `${r.status}`);
        check('the customer still exists', !!(await User.findById(customer._id)), 'user was deleted!');
        const r2 = await call(asAdmin, 'DELETE', `/admin/pharmacists/${manager._id}/reject`);
        check('admin cannot delete an APPROVED pharmacy through it either', r2.status === 404, `${r2.status}`);
        check('the approved pharmacy still exists', !!(await User.findById(manager._id)), 'manager was deleted!');
    }
}

console.log(`\n================  ${pass} passed, ${fail} failed  ================`);
await cleanup();
await mongoose.disconnect();
process.exit(fail ? 1 : 0);

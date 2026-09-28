// The till while an assigned order is in hand.
//
// A cashier picks an assigned order AT the till: they add the items, complete
// the sale, and that checks the basket against the assignment. So while an order
// is in hand the till belongs to it — a basket that doesn't match is refused
// before anything is written, and a basket that matches marks the order Ready.
//
// A match must NOT create a walk-in sale: a delivery order's stock was already
// deducted when the customer checked out, so ringing it up again would deduct
// twice and invent a second order for goods already sold.
//
// Run with the API up:  node test/pos-gate-test.mjs
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';

dotenv.config();

const API = 'http://localhost:5000/api';
const TAG = 'pos-fixture-';
const PW = 'posAuditPass123';

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { fail++; console.log(`  FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

await mongoose.connect(process.env.MONGO_URI);

const cleanup = async () => {
    const users = await User.find({ email: { $regex: `^${TAG}` } }).select('_id');
    const ids = users.map((u) => u._id);
    await Order.deleteMany({
        $or: [
            { customerId: { $in: ids } }, { pharmacistId: { $in: ids } },
            { assignedTo: { $in: ids } }, { soldBy: { $in: ids } },
        ],
    });
    await Medicine.deleteMany({ pharmacistId: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
};
await cleanup();

const manager = await User.create({
    name: 'POS Manager', email: `${TAG}manager@example.com`, password: PW, role: 'pharmacist',
    pharmacyName: 'POS Pharmacy', licenseNumber: 'POS-1', cnic: '12345-1234567-1',
    address: 'POS Street', isApproved: true,
    isSubscribed: true, subscriptionStatus: 'active',
    subscriptionExpiry: new Date(Date.now() + 365 * 24 * 3600 * 1000),
});
const cashier = await User.create({
    name: 'POS Cashier', email: `${TAG}cashier@example.com`, password: PW, role: 'cashier',
    parentId: manager._id, isApproved: true, isActive: true,
});
const customer = await User.create({
    name: 'POS Customer', email: `${TAG}customer@example.com`, password: PW, role: 'user',
});

const expiry = new Date();
expiry.setFullYear(expiry.getFullYear() + 2);

// Two medicines, so a wrong pick can be built: right item wrong count, and
// right count wrong item.
// Batch F1 — a NEW medicine must declare a base unit (Medicine.js's
// pre('validate') hook). 'Unit' matches what effectivePackLevels() would
// synthesise for one of these anyway (no dosageForm set), so the cart()
// helper's own 'Unit' selling level lines up with the real record.
const panadol = await Medicine.create({
    name: 'POS Panadol', price: 200, stockQuantity: 500, category: 'Other',
    expiryDate: expiry, pharmacistId: manager._id, baseUnit: 'Unit',
});
const immodium = await Medicine.create({
    name: 'POS Immodium', price: 150, stockQuantity: 500, category: 'Other',
    expiryDate: expiry, pharmacistId: manager._id, baseUnit: 'Unit',
});
const amoxyl = await Medicine.create({
    name: 'POS Amoxyl', price: 300, stockQuantity: 500, category: 'Antibiotics',
    expiryDate: expiry, pharmacistId: manager._id, baseUnit: 'Unit',
});

const login = async (email) => {
    const r = await fetch(`${API}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PW }),
    });
    const cookie = (r.headers.getSetCookie?.() || [])
        .map((c) => c.split(';')[0]).find((c) => c.startsWith('token='));
    if (!cookie) throw new Error(`login failed ${email}: ${r.status}`);
    return { cookie };
};

const call = async (session, method, path, body) => {
    const r = await fetch(`${API}${path}`, {
        method, headers: { 'Content-Type': 'application/json', Cookie: session.cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    return { status: r.status, json };
};

const asCashier = await login(cashier.email);

const line = (med, quantity) => ({
    medicineId: med._id, name: med.name, quantity,
    unitPrice: med.price, totalPrice: med.price * quantity,
});

// The order the manager assigned: 3 Panadol + 3 Immodium.
const ORDER_ITEMS = () => [line(panadol, 3), line(immodium, 3)];

const makeAssignedOrder = async (status, orderType = 'online', items = null) => Order.create({
    customerId: customer._id, customerName: customer.name,
    pharmacistId: manager._id, branchId: manager._id, assignedTo: cashier._id,
    orderType, orderStatus: status,
    paymentMethod: 'cod', paymentStatus: 'COD',
    totalAmount: 1050, contactNumber: '03001234567',
    deliveryAddress: orderType === 'online' ? { street: 'a', city: 'b' } : undefined,
    items: items || ORDER_ITEMS(),
});

// Batch F2/F3 — the sale endpoint now takes a unit off the medicine's own
// packLevels. None of these fixtures set unitsPerStrip/baseUnit, so
// effectivePackLevels() synthesises a single base level named 'Unit' at
// factorFromBase 1 — quantity in that unit IS base units, so this stays a
// 1:1 stand-in for the old flat { medicineId, quantity }.
const cart = (...pairs) => pairs.map(([med, qty]) => ({
    medicineId: String(med._id), units: [{ unitName: 'Unit', quantity: qty }],
}));

const sell = (items = cart([panadol, 1])) =>
    call(asCashier, 'POST', '/cashier/sale', { items, paymentMethod: 'cash' });

const stockOf = async (id) => (await Medicine.findById(id).select('stockQuantity').lean()).stockQuantity;
const clearOrders = () => Order.deleteMany({ assignedTo: cashier._id });

console.log('\n=== With nothing in hand, the till rings up walk-ins ===');
for (const [status, orderType, label] of [
    ['Ready', 'online', 'while an order waits on the manager'],
    ['ready_for_pickup', 'pickup', 'while a pickup waits at the counter'],
    ['Assigned', 'online', 'while an order is assigned but not started'],
]) {
    await clearOrders();
    await makeAssignedOrder(status, orderType);
    const r = await sell();
    check(`walk-in allowed ${label}`, r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
}
{
    await clearOrders();
    const r = await sell();
    check('walk-in allowed with nothing assigned', r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
}

console.log('\n=== A wrong pick is refused, and nothing is written ===');
{
    await clearOrders();
    const order = await makeAssignedOrder('Preparing');
    const beforePanadol = await stockOf(panadol._id);
    const beforeAmoxyl = await stockOf(amoxyl._id);
    // Counted rather than time-windowed: the walk-in section above legitimately
    // created some, and a "nothing in the last minute" check would catch those.
    const walkinsBefore = await Order.countDocuments({ soldBy: cashier._id, orderType: 'walkin' });

    // 3 Panadol + 3 Amoxyl — right count, wrong second medicine.
    const r = await sell(cart([panadol, 3], [amoxyl, 3]));

    check('refused with 400', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    check('  code is ORDER_MISMATCH', r.json?.code === 'ORDER_MISMATCH', JSON.stringify(r.json));
    check('  names the order being packed', r.json?.orderId === order.orderId, JSON.stringify(r.json));
    check('  no stock was deducted', await stockOf(panadol._id) === beforePanadol
        && await stockOf(amoxyl._id) === beforeAmoxyl);
    check('  no walk-in order was created',
        await Order.countDocuments({ soldBy: cashier._id, orderType: 'walkin' }) === walkinsBefore);
    check('  the order is still Preparing',
        (await Order.findById(order._id).select('orderStatus').lean()).orderStatus === 'Preparing');

    const rows = r.json?.mismatches || [];
    const byName = new Map(rows.map((m) => [m.name, m]));
    check('  reports the missing item', byName.get('POS Immodium')?.picked === 0
        && byName.get('POS Immodium')?.required === 3, JSON.stringify(rows));
    check('  reports the item that does not belong', byName.get('POS Amoxyl')?.picked === 3
        && byName.get('POS Amoxyl')?.required === 0, JSON.stringify(rows));
    check('  does not flag the line that was correct', !byName.has('POS Panadol'), JSON.stringify(rows));
}

console.log('\n=== A wrong QUANTITY is refused too ===');
{
    await clearOrders();
    await makeAssignedOrder('Preparing');
    const r = await sell(cart([panadol, 3], [immodium, 2]));
    check('refused', r.json?.code === 'ORDER_MISMATCH', `${r.status} ${JSON.stringify(r.json)}`);
    const row = (r.json?.mismatches || []).find((m) => m.name === 'POS Immodium');
    check('  shows picked 2 vs required 3', row?.picked === 2 && row?.required === 3, JSON.stringify(row));
}

console.log('\n=== The correct pick marks the order Ready ===');
{
    await clearOrders();
    const order = await makeAssignedOrder('Preparing');
    const beforePanadol = await stockOf(panadol._id);
    const beforeImmodium = await stockOf(immodium._id);

    const r = await sell(cart([panadol, 3], [immodium, 3]));

    check('accepted', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
    check('  code is ORDER_READY', r.json?.code === 'ORDER_READY', JSON.stringify(r.json));
    check('  the order is now Ready',
        (await Order.findById(order._id).select('orderStatus').lean()).orderStatus === 'Ready');
    check('  stock was NOT deducted a second time',
        await stockOf(panadol._id) === beforePanadol && await stockOf(immodium._id) === beforeImmodium,
        'the customer already paid for this stock at checkout');
    check('  no duplicate walk-in order was created',
        !(await Order.exists({ soldBy: cashier._id, orderType: 'walkin', totalAmount: 1050 })));
}

console.log('\n=== A pickup order goes to ready_for_pickup, not Ready ===');
{
    await clearOrders();
    const order = await makeAssignedOrder('Preparing', 'pickup');
    const r = await sell(cart([panadol, 3], [immodium, 3]));
    check('accepted', r.json?.code === 'ORDER_READY', `${r.status} ${JSON.stringify(r.json)}`);
    check('  status is ready_for_pickup',
        (await Order.findById(order._id).select('orderStatus').lean()).orderStatus === 'ready_for_pickup');
}

console.log('\n=== Once Ready, the till is a till again ===');
{
    await clearOrders();
    await makeAssignedOrder('Ready');
    const before = await stockOf(panadol._id);
    const r = await sell(cart([panadol, 1]));
    check('an unrelated walk-in completes', r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
    check('  and it DOES deduct stock', await stockOf(panadol._id) === before - 1);
}

console.log('\n=== One order in hand at a time ===');
{
    await clearOrders();
    const busy = await makeAssignedOrder('Preparing');
    const next = await makeAssignedOrder('Assigned');

    const r = await call(asCashier, 'PUT', `/cashier/orders/${next._id}/prepare`);
    check('cannot start a second order while packing one', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
    check('  names the order to finish first',
        !!r.json?.message?.includes(busy.orderId), JSON.stringify(r.json));
    check('  carries a machine-readable code', r.json?.code === 'ORDER_IN_PROGRESS', JSON.stringify(r.json));
}

console.log('\n=== Marking Ready frees the cashier — no wait for dispatch ===');
{
    await clearOrders();
    // Ready, NOT Dispatched: the manager has not touched it yet.
    await makeAssignedOrder('Ready');
    const next = await makeAssignedOrder('Assigned');

    const r = await call(asCashier, 'PUT', `/cashier/orders/${next._id}/prepare`);
    check('the next order can be started once the first is Ready', r.status === 200,
        `${r.status} ${JSON.stringify(r.json)} — 400 means the cashier is still stuck waiting for dispatch`);
}

console.log('\n=== A pickup awaiting collection does not hold the queue ===');
{
    await clearOrders();
    await makeAssignedOrder('ready_for_pickup', 'pickup');
    const next = await makeAssignedOrder('Assigned');

    const r = await call(asCashier, 'PUT', `/cashier/orders/${next._id}/prepare`);
    check('the next order can be started', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
}

console.log('\n=== Re-pressing Start on the SAME order is not self-blocking ===');
{
    await clearOrders();
    const only = await makeAssignedOrder('Assigned');
    const first = await call(asCashier, 'PUT', `/cashier/orders/${only._id}/prepare`);
    check('first press starts it', first.status === 200, `${first.status}`);
    const again = await call(asCashier, 'PUT', `/cashier/orders/${only._id}/prepare`);
    check('a repeat press does not blame the order on itself',
        again.json?.code !== 'ORDER_IN_PROGRESS', JSON.stringify(again.json));
}

console.log(`\n================  ${pass} passed, ${fail} failed  ================`);
await cleanup();
await mongoose.disconnect();
process.exit(fail ? 1 : 0);

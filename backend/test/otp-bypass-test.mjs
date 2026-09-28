// Live verification that the delivery-OTP handover cannot be brute-forced.
//
// The bug this guards: verify-delivery-otp counted wrong guesses, reported
// "0 attempts left", and then compared the next guess anyway — and the rider's
// own arrived-customer route reset the counter to 0 on demand. Together those
// made the 4-digit code walkable inside its 15-minute TTL, so a rider could
// complete a delivery without ever meeting the customer.
//
// Run with the API up:  node test/otp-bypass-test.mjs
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';

dotenv.config();

const API = 'http://localhost:5000/api';
const TAG = 'otp-fixture-';
const PW = 'otpAuditPass123';

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) {
        pass++;
        console.log(`  PASS  ${name}`);
    } else {
        fail++;
        console.log(`  FAIL  ${name}${detail ? ` -> ${detail}` : ''}`);
    }
};

await mongoose.connect(process.env.MONGO_URI);

const cleanup = async () => {
    const users = await User.find({ email: { $regex: `^${TAG}` } }).select('_id');
    const ids = users.map((u) => u._id);
    await Order.deleteMany({
        $or: [{ customerId: { $in: ids } }, { riderId: { $in: ids } }, { pharmacistId: { $in: ids } }],
    });
    await Medicine.deleteMany({ pharmacistId: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
};
await cleanup();

const rider = await User.create({
    name: 'OTP Rider', email: `${TAG}rider@example.com`, password: PW, role: 'rider',
    isApproved: true, isActive: true, phone: '03001234567', zone: 'Gulberg',
});
const customer = await User.create({
    name: 'OTP Customer', email: `${TAG}customer@example.com`, password: PW, role: 'user',
});
const manager = await User.create({
    name: 'OTP Manager', email: `${TAG}manager@example.com`, password: PW, role: 'pharmacist',
    pharmacyName: 'OTP Pharmacy', licenseNumber: 'OTP-1', cnic: '12345-1234567-1',
    address: 'OTP Street', isApproved: true,
});

const expiry = new Date();
expiry.setFullYear(expiry.getFullYear() + 2);
// Batch F1 — a NEW medicine must declare a base unit (Medicine.js's
// pre('validate') hook), unrelated to what this suite actually tests.
const medicine = await Medicine.create({
    name: 'OTP Tablet', price: 500, stockQuantity: 100, category: 'Other',
    expiryDate: expiry, pharmacistId: manager._id, baseUnit: 'Unit',
});

// An order already mid-delivery. The OTP guard is what is under test here, not
// the route taken to reach this state.
const order = await Order.create({
    customerId: customer._id, pharmacistId: manager._id, riderId: rider._id,
    orderType: 'online', orderStatus: 'Dispatched', paymentMethod: 'cod', paymentStatus: 'COD',
    customerName: customer.name,
    totalAmount: 500, contactNumber: '03001234567',
    deliveryAddress: { street: 'a', city: 'b' },
    items: [{ medicineId: medicine._id, name: 'OTP Tablet', quantity: 1, unitPrice: 500, totalPrice: 500 }],
    riderPickedUpAt: new Date(),
});

const login = async (email, path) => {
    const r = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PW }),
    });
    const cookie = (r.headers.getSetCookie?.() || [])
        .map((c) => c.split(';')[0])
        .find((c) => c.startsWith('token='));
    if (!cookie) throw new Error(`login failed ${email}: ${r.status} ${await r.text()}`);
    return { cookie };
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

const asRider = await login(rider.email, '/rider/login');
const asCustomer = await login(customer.email, '/auth/login');

const oid = String(order._id);
const dbOrder = async () => Order.findById(oid).select('+deliveryOTP').lean();
const wrongCode = (realCode) => (realCode === '0000' ? '1111' : '0000');

console.log('\n=== Arrival issues a code, and does not reveal it to the rider ===');
{
    const r = await call(asRider, 'POST', `/rider/orders/${oid}/arrived-customer`);
    check('arrived-customer accepted', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
    const o = await dbOrder();
    check('a 4-digit code was stored', /^\d{4}$/.test(o.deliveryOTP || ''), `got ${o.deliveryOTP}`);
    check(
        'the response does NOT contain the code',
        !JSON.stringify(r.json).includes(o.deliveryOTP),
        JSON.stringify(r.json)
    );
}

console.log('\n=== The guess budget is enforced, not merely counted ===');
let real = (await dbOrder()).deliveryOTP;
{
    for (let i = 1; i <= 3; i++) {
        const r = await call(asRider, 'POST', `/rider/orders/${oid}/verify-delivery-otp`, { otp: wrongCode(real) });
        check(`wrong guess ${i} refused with 400`, r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
        check(`  attemptsRemaining = ${3 - i}`, r.json?.attemptsRemaining === 3 - i, `got ${r.json?.attemptsRemaining}`);
    }
    const o = await dbOrder();
    check('otpAttempts persisted as 3', o.otpAttempts === 3, `got ${o.otpAttempts}`);

    const r4 = await call(asRider, 'POST', `/rider/orders/${oid}/verify-delivery-otp`, { otp: wrongCode(real) });
    check('4th guess is LOCKED (429), not compared', r4.status === 429, `${r4.status} ${JSON.stringify(r4.json)}`);
    check('  code is OTP_LOCKED', r4.json?.code === 'OTP_LOCKED', JSON.stringify(r4.json));
}

console.log('\n=== Even the CORRECT code is refused while locked ===');
{
    const r = await call(asRider, 'POST', `/rider/orders/${oid}/verify-delivery-otp`, { otp: real });
    check('correct code refused while locked', r.status === 429, `${r.status} ${JSON.stringify(r.json)}`);
    const o = await dbOrder();
    check('order still NOT verified', o.otpVerified !== true, `otpVerified=${o.otpVerified}`);
}

console.log('\n=== THE BYPASS: rider re-arrival must NOT restore the budget ===');
{
    const r = await call(asRider, 'POST', `/rider/orders/${oid}/arrived-customer`);
    check('re-arrival still accepted', r.status === 200, `${r.status}`);
    const o = await dbOrder();
    check(
        'otpAttempts NOT reset by the rider',
        o.otpAttempts === 3,
        `got ${o.otpAttempts} — 0 would mean the bypass is still open`
    );
    real = o.deliveryOTP;
    const g = await call(asRider, 'POST', `/rider/orders/${oid}/verify-delivery-otp`, { otp: real });
    check('still locked after re-arrival', g.status === 429, `${g.status} ${JSON.stringify(g.json)}`);
}

console.log('\n=== The customer-driven resend IS the escape hatch ===');
{
    // The route enforces a 60s cooldown against otpIssuedAt; wind it back so the
    // test does not have to wait it out.
    await Order.updateOne({ _id: oid }, { $set: { otpIssuedAt: new Date(Date.now() - 90 * 1000) } });
    const r = await call(asCustomer, 'POST', `/orders/${oid}/resend-otp`);
    check('customer resend accepted', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
    const o = await dbOrder();
    check('otpAttempts reset to 0 by the customer', o.otpAttempts === 0, `got ${o.otpAttempts}`);
    real = o.deliveryOTP;
}

console.log('\n=== REGRESSION: the honest path still works ===');
{
    const bad = await call(asRider, 'POST', `/rider/orders/${oid}/verify-delivery-otp`, { otp: wrongCode(real) });
    check('a wrong guess is compared again after the reset', bad.status === 400, `${bad.status} ${JSON.stringify(bad.json)}`);
    const good = await call(asRider, 'POST', `/rider/orders/${oid}/verify-delivery-otp`, { otp: real });
    check('correct code verifies', good.status === 200, `${good.status} ${JSON.stringify(good.json)}`);
    const o = await dbOrder();
    check('order marked otpVerified', o.otpVerified === true, `got ${o.otpVerified}`);
}

console.log(`\n================  ${pass} passed, ${fail} failed  ================`);
await cleanup();
await mongoose.disconnect();
process.exit(fail ? 1 : 0);

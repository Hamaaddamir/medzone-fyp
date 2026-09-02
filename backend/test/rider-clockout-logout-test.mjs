// A rider must clock out before logging out.
//
// riderStatus is set to 'online' by clocking in and 'offline' by clocking out,
// and the manager's rider dropdown is filtered on it. Nothing else ever changes
// it — no heartbeat, no socket-disconnect handler, no shift time limit — so a
// rider who leaves without clocking out stays listed as available to managers
// indefinitely, and their COD deposit deadline never starts.
//
// The rider layout prompts for this, but a prompt is only a prompt. This covers
// the server-side rule underneath it.
//
// Run with the API up:  node test/rider-clockout-logout-test.mjs
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from '../models/User.js';
import Order from '../models/Order.js';
import RiderShift from '../models/RiderShift.js';

dotenv.config();

const API = 'http://localhost:5000/api';
const TAG = 'logout-fixture-';
const PW = 'logoutAuditPass123';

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
    await RiderShift.deleteMany({ riderId: { $in: ids } });
    await Order.deleteMany({ riderId: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
};
await cleanup();

const makeRider = (suffix, extra = {}) => User.create({
    name: `Logout Rider ${suffix}`, email: `${TAG}${suffix}@example.com`, password: PW,
    role: 'rider', isApproved: true, isActive: true, phone: '03001234567', zone: 'Gulberg',
    ...extra,
});

const login = async (email, path = '/rider/login') => {
    const r = await fetch(`${API}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PW }),
    });
    const cookie = (r.headers.getSetCookie?.() || [])
        .map((c) => c.split(';')[0]).find((c) => c.startsWith('token='));
    if (!cookie) throw new Error(`login failed ${email}: ${r.status} ${await r.text()}`);
    return { cookie };
};

const call = async (session, method, path, body) => {
    const r = await fetch(`${API}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(session ? { Cookie: session.cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    // Whether the server told the browser to drop the cookie.
    const cleared = (r.headers.getSetCookie?.() || []).some(
        (c) => c.startsWith('token=') && /token=;|Expires=Thu, 01 Jan 1970/i.test(c)
    );
    return { status: r.status, json, cleared };
};

console.log('\n=== On shift: logout is refused ===');
{
    const rider = await makeRider('onshift');
    const session = await login(rider.email);

    const clockIn = await call(session, 'POST', '/rider/clock-in');
    check('clock-in works', clockIn.status === 201, `${clockIn.status} ${JSON.stringify(clockIn.json)}`);
    check('  and marks the rider online',
        (await User.findById(rider._id).select('riderStatus').lean()).riderStatus === 'online');

    const out = await call(session, 'POST', '/auth/logout');
    check('logout refused with 400', out.status === 400, `${out.status} ${JSON.stringify(out.json)}`);
    check('  code is SHIFT_OPEN', out.json?.code === 'SHIFT_OPEN', JSON.stringify(out.json));
    check('  the cookie was NOT cleared', !out.cleared,
        'clearing it would sign them out while the shift stays open — the exact bug');
    check('  the shift is still open',
        !!(await RiderShift.exists({ riderId: rider._id, isActive: true })));
    check('  the session still works', (await call(session, 'GET', '/rider/me')).status === 200);
}

console.log('\n=== Clock out, then logout succeeds ===');
{
    const rider = await makeRider('clean');
    const session = await login(rider.email);
    await call(session, 'POST', '/rider/clock-in');

    const co = await call(session, 'POST', '/rider/clock-out');
    check('clock-out works', co.status === 200, `${co.status} ${JSON.stringify(co.json)}`);
    check('  rider is now offline',
        (await User.findById(rider._id).select('riderStatus').lean()).riderStatus === 'offline');

    const out = await call(session, 'POST', '/auth/logout');
    check('logout now succeeds', out.status === 200, `${out.status} ${JSON.stringify(out.json)}`);
    check('  and the cookie is cleared', out.cleared);
}

console.log('\n=== Never clocked in: logout is unaffected ===');
{
    const rider = await makeRider('neverin');
    const session = await login(rider.email);
    const out = await call(session, 'POST', '/auth/logout');
    check('logout succeeds', out.status === 200, `${out.status} ${JSON.stringify(out.json)}`);
}

console.log('\n=== A non-rider is never held to this ===');
{
    const customer = await User.create({
        name: 'Logout Customer', email: `${TAG}customer@example.com`, password: PW, role: 'user',
    });
    const session = await login(customer.email, '/auth/login');
    const out = await call(session, 'POST', '/auth/logout');
    check('a customer logs out freely', out.status === 200, `${out.status} ${JSON.stringify(out.json)}`);
}

console.log('\n=== An evicted rider is not trapped in the session ===');
{
    const rider = await makeRider('banned');
    const session = await login(rider.email);
    await call(session, 'POST', '/rider/clock-in');
    // Admin bans them mid-shift. They are being pushed out, not leaving.
    await User.updateOne({ _id: rider._id }, { $set: { isBanned: true, banReason: 'test' } });

    const out = await call(session, 'POST', '/auth/logout');
    check('a banned rider can still log out', out.status === 200, `${out.status} ${JSON.stringify(out.json)}`);
    check('  and the cookie is cleared', out.cleared);
}

console.log('\n=== No token at all still clears cleanly ===');
{
    const out = await call(null, 'POST', '/auth/logout');
    check('an anonymous logout succeeds', out.status === 200, `${out.status} ${JSON.stringify(out.json)}`);
}

console.log(`\n================  ${pass} passed, ${fail} failed  ================`);
await cleanup();
await mongoose.disconnect();
process.exit(fail ? 1 : 0);

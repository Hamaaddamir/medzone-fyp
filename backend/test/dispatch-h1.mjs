/**
 * Batch H1 — rider-picks dispatch, end to end.
 *
 *   node backend/test/dispatch-h1.mjs
 *
 * Starts its OWN server on port 5055 (never touches a dev server on 5000),
 * creates its own pharmacist / customer / riders / orders, drives the real HTTP
 * routes and real socket.io connections, and deletes everything it created.
 * Takes about 70 seconds because it waits out the 30s / 60s escalation.
 *
 * Covers: broadcast reaches only riders in range and only with the area (never the
 * street); two simultaneous accepts -> exactly one 200 and one 409 {taken}; the
 * winner / loser / manager / customer events; the downstream rider flow
 * (arrived-pharmacy, picked-up) still works after a broadcast accept; widening to
 * 5 km at 30s; order_stuck at 60s; the manager fallback taking over a live
 * broadcast and clearing the other riders' cards.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { spawn } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const require = createRequire(import.meta.url);
const { io: ioClient } = require(path.join(__dirname, '..', '..', 'medzone-fyp', 'node_modules', 'socket.io-client'));

const PORT = 5055;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TAG = 'disph1';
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

const created = { users: [], orders: [], medicines: [] };
let server = null;
const sockets = [];

const listen = (token, label) => new Promise((resolve, reject) => {
    const socket = ioClient(BASE_URL, { auth: { token }, transports: ['websocket'] });
    const events = [];
    socket.onAny((event, payload) => events.push({ event, payload, at: Date.now() }));
    socket.on('connect', () => resolve({ socket, events, label }));
    socket.on('connect_error', (e) => reject(new Error(`${label}: ${e.message}`)));
    sockets.push(socket);
});
const got = (l, event) => l.events.filter((e) => e.event === event);

async function main() {
    await mongoose.connect(process.env.MONGO_URI);
    const { default: User } = await import('../models/User.js');
    const { default: Order } = await import('../models/Order.js');
    const { default: Medicine } = await import('../models/Medicine.js');
    const { generateToken } = await import('../utils/jwt.js');

    server = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, PORT: String(PORT) },
        stdio: 'ignore',
    });
    for (let i = 0; i < 40; i += 1) {
        const ok = await fetch(`${BASE_URL}/api/medicines/search`).then((r) => r.ok).catch(() => false);
        if (ok) break;
        await sleep(500);
        if (i === 39) throw new Error('test server did not start');
    }

    try {
        const stamp = Date.now();
        const mk = async (fields) => {
            const u = new User({
                password: 'DispH1Suite123!', phone: '03001119999',
                email: `${TAG}.${fields.role}.${fields.name}.${stamp}@example.com`, ...fields,
            });
            await u.save({ validateBeforeSave: false });
            created.users.push(u._id);
            return u;
        };

        // The pharmacy sits at a known point; riders are placed by longitude
        // offset (0.01 deg of longitude ~ 0.95 km at Lahore's latitude).
        const LAT = 31.5204; const LNG = 74.3587;
        const pharmacist = await mk({
            role: 'pharmacist', name: 'pharm', pharmacyName: `${TAG} Pharmacy`,
            licenseNumber: `${TAG}-${stamp}`, address: '1 Test Street', cnic: `35201${String(stamp).slice(-8)}`,
            isApproved: true, isSubscribed: true, subscriptionStatus: 'active',
            subscriptionExpiry: new Date(Date.now() + 30 * 864e5), latitude: LAT, longitude: LNG,
        });
        const customer = await mk({ role: 'user', name: 'cust', isApproved: true });
        const riderBase = {
            role: 'rider', isApproved: true, isActive: true, riderStatus: 'online',
            zone: 'Gulberg',
        };
        // Positions are no longer stored on the user: each rider reports where it
        // is over the socket (Batch H2), exactly as the rider app does.
        const near1 = await mk({ ...riderBase, name: 'near1' });
        const near2 = await mk({ ...riderBase, name: 'near2' });
        const mid = await mk({ ...riderBase, name: 'mid' });
        const far = await mk({ ...riderBase, name: 'far' });
        const silent = await mk({ ...riderBase, name: 'silent' }); // online, never reports a position

        const med = await Medicine.create({
            name: `${TAG} Med`, price: 100, stockQuantity: 100, category: 'Pain Relief',
            expiryDate: new Date(Date.now() + 365 * 864e5), pharmacistId: pharmacist._id, description: 'fixture',
            baseUnit: 'Tablet', stockInBase: 100,
            packLevels: [{ unitName: 'Tablet', factorFromBase: 1, price: 100, isSellingUnit: true }],
        });
        created.medicines.push(med._id);

        const tok = (u) => generateToken(u._id);
        const newOrder = async (status = 'Preparing') => {
            const o = await Order.create({
                customerId: customer._id, customerName: 'cust', pharmacistId: pharmacist._id,
                medicines: [{ medicineId: med._id, name: med.name, quantity: 1, price: 100 }],
                totalAmount: 100, paymentMethod: 'online', paymentStatus: 'Paid',
                orderType: 'online', orderStatus: status, contactNumber: '03001119999',
                deliveryAddress: { street: '12 Secret Lane', city: 'DHA Phase 5', state: 'Punjab', zipCode: '54000' },
            });
            created.orders.push(o._id);
            return o;
        };

        const P = await listen(tok(pharmacist), 'pharmacist');
        const C = await listen(tok(customer), 'customer');
        const R = {
            near1: await listen(tok(near1), 'near1'),
            near2: await listen(tok(near2), 'near2'),
            mid: await listen(tok(mid), 'mid'),
            far: await listen(tok(far), 'far'),
            silent: await listen(tok(silent), 'silent'),
        };
        const place = (l, lat, lng, source = 'gps') =>
            l.socket.emit('rider_location_update', { lat, lng, timestamp: Date.now(), source });
        place(R.near1, LAT, LNG);
        place(R.near2, LAT, LNG + 0.03);          // ~2.8 km
        place(R.mid, LAT, LNG + 0.045, 'zone');   // ~4.2 km, on the zone fallback
        place(R.far, LAT + 0.1, LNG);             // ~11 km
        await sleep(400);

        // ── 1. Broadcast: right riders, right payload, within a second ─────
        const o1 = await newOrder();
        const t0 = Date.now();
        const ready = await api(tok(pharmacist), 'PUT', `/api/orders/${o1._id}/status`, { status: 'Ready' });
        check('manager Ready returns 200', ready.status === 200, JSON.stringify(ready.body));
        await sleep(1000);
        check('in-range riders receive new_order_available within 1s',
            got(R.near1, 'new_order_available').length === 1 && got(R.near2, 'new_order_available').length === 1);
        check('first arrival is under 1s',
            got(R.near1, 'new_order_available')[0] && got(R.near1, 'new_order_available')[0].at - t0 < 1000);
        check('4 km and 11 km riders are NOT in the first wave',
            got(R.mid, 'new_order_available').length === 0 && got(R.far, 'new_order_available').length === 0);
        const card = got(R.near1, 'new_order_available')[0]?.payload || {};
        check('card carries pharmacy, earnings 90, fee 100, distance and a 30s expiry',
            card.pharmacyName === `${TAG} Pharmacy` && card.riderEarnings === 90 && card.deliveryFee === 100
            && typeof card.distanceKm === 'number' && card.expiresAt - t0 > 25000 && card.expiresAt - t0 < 31500,
            JSON.stringify(card));
        const c2 = got(R.near2, 'new_order_available')[0]?.payload || {};
        check('dispatch measured from the coordinates the rider reported (near2 ~2.8 km)',
            typeof c2.distanceKm === 'number' && Math.abs(c2.distanceKm - 2.8) < 0.3, JSON.stringify(c2));
        check('card carries the pharmacy point for live re-sorting',
            card.pharmacyLat === LAT && card.pharmacyLng === LNG);
        check('a rider who never reported a position is not matched against a default',
            got(R.silent, 'new_order_available').length === 0);
        check('card shows the area only, never the street',
            card.customerArea === 'DHA Phase 5' && !JSON.stringify(card).includes('Secret Lane'));
        check('order status is available_for_pickup',
            (await Order.findById(o1._id)).orderStatus === 'available_for_pickup');

        // ── 2. The race ────────────────────────────────────────────────────
        const [a, b] = await Promise.all([
            api(tok(near1), 'POST', `/api/orders/${o1._id}/rider-accept`),
            api(tok(near2), 'POST', `/api/orders/${o1._id}/rider-accept`),
        ]);
        const statuses = [a.status, b.status].sort();
        check('simultaneous accepts -> exactly one 200 and one 409', statuses[0] === 200 && statuses[1] === 409,
            `${a.status}/${b.status}`);
        const loser = a.status === 409 ? a : b;
        const winnerUser = a.status === 200 ? near1 : near2;
        const winnerL = a.status === 200 ? R.near1 : R.near2;
        const loserL = a.status === 200 ? R.near2 : R.near1;
        check('loser gets { taken: true }', loser.body?.taken === true, JSON.stringify(loser.body));
        const win = (a.status === 200 ? a : b).body?.data;
        check('winner response reveals the full address', win?.deliveryAddress?.street === '12 Secret Lane');
        await sleep(600);
        const after = await Order.findById(o1._id);
        check('order -> Ready with the winner attached and accepted',
            after.orderStatus === 'Ready' && String(after.riderId) === String(winnerUser._id) && !!after.riderAcceptedAt);
        check('both riders were told order_taken', got(winnerL, 'order_taken').length === 1 && got(loserL, 'order_taken').length === 1);
        check('manager gets order_accepted', got(P, 'order_accepted').length === 1);
        check('customer gets rider_on_the_way', got(C, 'rider_on_the_way').length === 1);
        check('winner is now on-delivery', (await User.findById(winnerUser._id)).riderStatus === 'on-delivery');

        // ── 3. Downstream flow untouched ───────────────────────────────────
        const ap = await api(tok(winnerUser), 'POST', `/api/rider/orders/${o1._id}/arrived-pharmacy`);
        const pu = await api(tok(winnerUser), 'POST', `/api/rider/orders/${o1._id}/picked-up`);
        check('arrived-pharmacy still works after a broadcast accept', ap.status === 200, JSON.stringify(ap.body));
        check('picked-up still works and sets Dispatched',
            pu.status === 200 && (await Order.findById(o1._id)).orderStatus === 'Dispatched', JSON.stringify(pu.body));

        // ── 4. Escalation + stuck, then the manager fallback ───────────────
        const o2 = await newOrder();
        const t2 = Date.now();
        await api(tok(pharmacist), 'PUT', `/api/orders/${o2._id}/status`, { status: 'Ready' });
        await sleep(31500);
        const mid2 = got(R.mid, 'new_order_available').filter((e) => e.at >= t2);
        check('after 30s the 5 km wave reaches the 4 km rider', mid2.length === 1);
        check('riders already notified are not re-notified',
            got(R.near2, 'new_order_available').filter((e) => e.at >= t2).length <= 1);
        check('the 11 km rider is still out of range', got(R.far, 'new_order_available').length === 0);
        check('no order_stuck yet at ~31s', got(P, 'order_stuck').length === 0);
        await sleep(30000);
        check('after 60s the manager gets order_stuck', got(P, 'order_stuck').length === 1);
        const stuck = await Order.findById(o2._id);
        check('stuck order stays available_for_pickup with dispatchStartedAt set',
            stuck.orderStatus === 'available_for_pickup' && !!stuck.dispatchStartedAt);
        const late = await api(tok(mid), 'POST', `/api/orders/${o2._id}/rider-accept`);
        check('a rider cannot accept after the window closed', late.status === 409 && late.body?.expired === true,
            JSON.stringify(late.body));
        const manual = await api(tok(pharmacist), 'PUT', `/api/orders/${o2._id}/assign-rider`, { riderId: String(mid._id) });
        check('manager can assign a stuck order from the dropdown endpoint', manual.status === 200, JSON.stringify(manual.body));
        check('stuck order moved back to Ready with an offer',
            (await Order.findById(o2._id)).orderStatus === 'Ready');

        // ── 5. Manager fallback during a LIVE broadcast ────────────────────
        const o3 = await newOrder();
        const t3 = Date.now();
        await api(tok(pharmacist), 'PUT', `/api/orders/${o3._id}/status`, { status: 'Ready' });
        await sleep(800);
        const live = got(R.near2, 'new_order_available').filter((e) => e.at >= t3).length
            + got(R.near1, 'new_order_available').filter((e) => e.at >= t3).length;
        // near1/near2 may still be on-delivery from step 2-3 and so not notified;
        // `far` is out of range — use the dropdown on whichever rider is idle.
        check('third broadcast opened', (await Order.findById(o3._id)).orderStatus === 'available_for_pickup');
        const taker = await api(tok(pharmacist), 'PUT', `/api/orders/${o3._id}/assign-rider`, { riderId: String(far._id) });
        check('manager dropdown takes over a live broadcast', taker.status === 200, JSON.stringify(taker.body));
        await sleep(600);
        const clearedFor = [R.near1, R.near2, R.mid].filter((l) =>
            got(l, 'order_taken').some((e) => e.at >= t3));
        check('riders who saw the card are told order_taken', live === 0 || clearedFor.length >= 1,
            `notified=${live} cleared=${clearedFor.length}`);
        const racer = await api(tok(mid), 'POST', `/api/orders/${o3._id}/rider-accept`);
        check('accepting after a manager takeover is refused', racer.status === 409, JSON.stringify(racer.body));
        await sleep(32000);
        check('no stray order_stuck fires for the taken-over order', got(P, 'order_stuck').length === 1);
    } finally {
        sockets.forEach((s) => s.close());
        const { default: Order } = await import('../models/Order.js');
        const { default: User } = await import('../models/User.js');
        const { default: Medicine } = await import('../models/Medicine.js');
        const { default: Notification } = await import('../models/Notification.js');
        const { default: Conversation } = await import('../models/Conversation.js');
        await Order.deleteMany({ _id: { $in: created.orders } });
        await Conversation.deleteMany({ orderId: { $in: created.orders } });
        await Notification.deleteMany({ userId: { $in: created.users } });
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

/**
 * PHASE A BACKEND ROUTE VERIFICATION TEST SCRIPT
 * ----------------------------------------------
 * Verifies Phase A backend routes (cashier, employee management, order
 * assignment, CEO) against a running backend at http://localhost:5000.
 *
 * Run from the repo root:
 *   node backend/test/phaseA-test.js
 *
 * Credentials can be supplied via env vars or CLI args (otherwise defaults
 * are attempted, and if they fail the script lists what it found in the DB):
 *   PHARMACIST_EMAIL / PHARMACIST_PASSWORD   (or --pharma-email/--pharma-pass)
 *   CUSTOMER_EMAIL   / CUSTOMER_PASSWORD     (or --cust-email/--cust-pass)
 *
 * Dependencies: uses Node's built-in `fetch` (Node 18+). Requires mongoose
 * (from backend/node_modules) to read real medicine IDs and create the test
 * CEO directly in the database.
 */
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load backend/.env (MONGO_URI, JWT, etc.) — script lives in backend/test/
dotenv.config({ path: path.join(__dirname, '..', '.env') });

import User from '../models/User.js';
import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';

const BASE = process.env.API_BASE || 'http://localhost:5000';

// ──────────────────────────── Test harness ────────────────────────────────
let passed = 0;
let failed = 0;
const failures = [];

function record(ok, label, detail = '') {
    if (ok) {
        passed += 1;
        console.log(`  ✅ ${label} ... PASS${detail ? ` (${detail})` : ''}`);
    } else {
        failed += 1;
        failures.push(label);
        console.log(`  ❌ ${label} ... FAIL${detail ? ` (${detail})` : ''}`);
    }
    return ok;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ──────────────────────────── HTTP helpers ────────────────────────────────
async function request(method, route, { token, body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}${route}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-JSON body */ }
    return { status: res.status, data, headers: res.headers };
}

async function login(email, password) {
    const res = await request('POST', '/api/auth/login', { body: { email, password } });
    let token = null;
    const sc = res.headers.get('set-cookie');
    if (sc) {
        const m = sc.match(/token=([^;]+)/);
        if (m) token = m[1];
    }
    // Some setups also echo the token in the body — accept either.
    if (!token && res.data && res.data.token) token = res.data.token;
    const user = res.data && res.data.user ? res.data.user : null;
    return { status: res.status, token, user, data: res.data };
}

// ──────────────────────────── CLI / env parsing ───────────────────────────
function argVal(name) {
    const i = process.argv.indexOf(name);
    return i !== -1 ? process.argv[i + 1] : undefined;
}

const givenPharmaEmail = process.env.PHARMACIST_EMAIL || argVal('--pharma-email');
const givenPharmaPass = process.env.PHARMACIST_PASSWORD || argVal('--pharma-pass');
const givenCustEmail = process.env.CUSTOMER_EMAIL || argVal('--cust-email');
const givenCustPass = process.env.CUSTOMER_PASSWORD || argVal('--cust-pass');
// ──────────────────────────── Main flow ───────────────────────────────────
async function main() {
    console.log('==============================================================');
    console.log('   PHASE A BACKEND ROUTE VERIFICATION');
    console.log(`   Target backend: ${BASE}`);
    console.log('==============================================================');

    let dbConnected = false;
    try {
        await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
        dbConnected = true;
        console.log('  ✔ Connected to MongoDB (real IDs / CEO creation / cleanup)');
    } catch (e) {
        console.log(`  ⚠️  Could not connect to MongoDB: ${e.message}`);
        console.log('     -> CEO creation & DB-based cleanup will be skipped.');
    }

    const pharmaEmail = givenPharmaEmail || 'pharmacist@example.com';
    const pharmaPass = givenPharmaPass || '123456';
    const custEmail = givenCustEmail || 'customer@example.com';
    const custPass = givenCustPass || '123456';

    const created = { cashier1Id: null, cashier2Id: null, ceoId: null, orders: [], medicineId: null, restocked: new Set() };

    try {
        console.log('\n--- 1. EXISTING FUNCTIONALITY ---');

        // Logins first (needed to obtain tokens for the rest of the suite).
        const pharma = await login(pharmaEmail, pharmaPass);
        const customer = await login(custEmail, custPass);

        // If no explicit credentials were supplied and the defaults failed,
        // help the user pick real accounts from the DB.
        if (!givenPharmaEmail && pharma.status !== 200 && dbConnected) {
            try {
                const found = await User.findOne({ role: 'pharmacist', isApproved: true }).select('email');
                if (found) {
                    console.log(`\n  ⚠️  Default pharmacist login failed. Found approved pharmacist in DB: ${found.email}`);
                    console.log('     Re-run passing its password, e.g.:');
                    console.log(`       node backend/test/phaseA-test.js --pharma-email ${found.email} --pharma-pass <password>`);
                    process.exitCode = 1;
                    return;
                }
            } catch (_) { /* ignore */ }
        }
        if (!givenCustEmail && customer.status !== 200 && dbConnected) {
            try {
                const found = await User.findOne({ role: 'user' }).select('email');
                if (found) {
                    console.log(`\n  ⚠️  Default customer login failed. Found a user in DB: ${found.email}`);
                    console.log('     Re-run passing its password, e.g.:');
                    console.log(`       node backend/test/phaseA-test.js --cust-email ${found.email} --cust-pass <password>`);
                    process.exitCode = 1;
                    return;
                }
            } catch (_) { /* ignore */ }
        }

        // 1c) Pharmacist login
        const phRole = pharma.user?.role;
        record(
            pharma.status === 200 && phRole === 'pharmacist',
            '1c) POST /api/auth/login (pharmacist)',
            `status=${pharma.status} role=${phRole || 'none'}`
        );
        const pharmaToken = pharma.token;
        const pharmaId = pharma.user?._id?.toString();

        // 1d) Customer login
        const custRole = customer.user?.role;
        record(
            customer.status === 200 && custRole === 'user',
            '1d) POST /api/auth/login (customer)',
            `status=${customer.status} role=${custRole || 'none'}`
        );
        const custToken = customer.token;

        // 1a) GET /api/medicines (requires pharmacist token)
        if (pharmaToken) {
            const r = await request('GET', '/api/medicines', { token: pharmaToken });
            record(r.status === 200 && Array.isArray(r.data?.data), '1a) GET /api/medicines', `status=${r.status}`);
        } else {
            record(false, '1a) GET /api/medicines', 'no pharmacist token');
        }

        // 1b) GET /api/pharmacies (public)
        {
            const r = await request('GET', '/api/pharmacies');
            record(r.status === 200 && Array.isArray(r.data?.data), '1b) GET /api/pharmacies', `status=${r.status}`);
        }

        if (!pharmaToken || !custToken) {
            console.log('\n  ❌ Required logins failed — cannot proceed with route tests.');
            return;
        }
// ─────────────── 2. CASHIER ROUTES ───────────────
        console.log('\n--- 2. CASHIER ROUTES ---');

        // 2a) Create test cashier (as pharmacist)
        let cashier1Id = null;
        {
            const r = await request('POST', '/api/employees', {
                token: pharmaToken,
                body: { name: 'Test Cashier', email: 'testcashier123@test.com', password: '123456', phone: '03001234567' },
            });
            cashier1Id = r.data?.data?._id || null;
            created.cashier1Id = cashier1Id;
            record(r.status === 201 && cashier1Id, '2a) POST /api/employees (create cashier)', `status=${r.status} id=${cashier1Id || 'none'}`);
        }

        // 2b) Login as cashier
        let cashierToken = null;
        if (cashier1Id) {
            const l = await login('testcashier123@test.com', '123456');
            cashierToken = l.token;
            record(l.status === 200 && l.user?.role === 'cashier', '2b) POST /api/auth/login (cashier)', `status=${l.status} role=${l.user?.role || 'none'}`);
        } else {
            record(false, '2b) POST /api/auth/login (cashier)', 'cashier not created');
        }

        // 2c) GET /api/cashier/medicines (cashier)
        let saleMedicineId = null;
        let saleUnitName = 'Tablet';
        if (cashierToken) {
            const r = await request('GET', '/api/cashier/medicines', { token: cashierToken });
            const arr = r.data?.data || [];
            // Prefer a well-stocked medicine so sale (qty 1) + order (qty 1) both succeed.
            const meds = arr.filter((m) => (m.stockQuantity ?? 0) >= 2);
            const saleMedicine = (meds.length ? meds[0] : arr[0]) || null;
            saleMedicineId = saleMedicine?._id || null;
            created.medicineId = saleMedicineId;
            // Batch F2/F3 — the sale endpoint now takes a unit off the
            // medicine's own packLevels rather than a bare quantity; the base
            // level (factorFromBase 1) is always packLevels[0] when the
            // medicine has any, else its own baseUnit field.
            saleUnitName = saleMedicine?.packLevels?.[0]?.unitName || saleMedicine?.baseUnit || 'Tablet';
            record(r.status === 200 && Array.isArray(arr) && arr.length > 0 && saleMedicineId,
                '2c) GET /api/cashier/medicines', `status=${r.status} count=${arr.length}`);
        } else {
            record(false, '2c) GET /api/cashier/medicines', 'no cashier token');
        }

        // 2d) POST /api/cashier/sale (cashier)
        let saleOrderId = null;
        if (cashierToken && saleMedicineId) {
            const r = await request('POST', '/api/cashier/sale', {
                token: cashierToken,
                body: { items: [{ medicineId: saleMedicineId, units: [{ unitName: saleUnitName, quantity: 1 }] }], paymentMethod: 'cash' },
            });
            saleOrderId = r.data?.orderId || null;
            if (saleOrderId) created.orders.push(saleOrderId);
            record(r.status === 200 || r.status === 201, '2d) POST /api/cashier/sale', `status=${r.status} orderId=${saleOrderId || 'none'}`);
        } else {
            record(false, '2d) POST /api/cashier/sale', 'missing cashier token or medicine');
        }

        // 2e) GET /api/cashier/my-sales (cashier)
        if (cashierToken) {
            const r = await request('GET', '/api/cashier/my-sales', { token: cashierToken });
            const ts = r.data?.data?.totalSales;
            record(r.status === 200 && typeof ts === 'number' && ts >= 50, '2e) GET /api/cashier/my-sales', `status=${r.status} totalSales=${ts}`);
        } else {
            record(false, '2e) GET /api/cashier/my-sales', 'no cashier token');
        }

        // 2f) GET /api/cashier/my-orders (cashier)
        if (cashierToken) {
            const r = await request('GET', '/api/cashier/my-orders', { token: cashierToken });
            record(r.status === 200 && Array.isArray(r.data?.data), '2f) GET /api/cashier/my-orders', `status=${r.status}`);
        } else {
            record(false, '2f) GET /api/cashier/my-orders', 'no cashier token');
        }
// ─────────────── 3. MANAGER MANAGES CASHIERS ───────────────
        console.log('\n--- 3. MANAGER MANAGES CASHIERS ---');

        let beforeToggle = null;
        // 3a) GET /api/employees includes Test Cashier
        {
            const r = await request('GET', '/api/employees', { token: pharmaToken });
            const arr = r.data?.data || [];
            const found = arr.find((u) => u._id?.toString() === cashier1Id);
            beforeToggle = found ? found.isActive : null;
            record(r.status === 200 && !!found, '3a) GET /api/employees (includes cashier)', `status=${r.status} found=${!!found}`);
        }

        // 3b) PATCH toggle
        let toggledValue = null;
        if (pharmaToken && cashier1Id) {
            const r = await request('PATCH', `/api/employees/${cashier1Id}/toggle`, { token: pharmaToken });
            toggledValue = r.data?.data?.isActive;
            record(r.status === 200 && toggledValue !== beforeToggle && toggledValue !== null,
                '3b) PATCH /api/employees/:id/toggle', `status=${r.status} isActive=${toggledValue}`);
        } else {
            record(false, '3b) PATCH /api/employees/:id/toggle', 'missing token/id');
        }

        // 3c) PUT reset-password
        if (pharmaToken && cashier1Id) {
            const r = await request('PUT', `/api/employees/${cashier1Id}/reset-password`, {
                token: pharmaToken,
                body: { newPassword: 'newpass123' },
            });
            record(r.status === 200, '3c) PUT /api/employees/:id/reset-password', `status=${r.status}`);
        } else {
            record(false, '3c) PUT /api/employees/:id/reset-password', 'missing token/id');
        }

        // 3d) Login with new password
        {
            const l = await login('testcashier123@test.com', 'newpass123');
            record(l.status === 200 && l.user?.role === 'cashier', '3d) Login with reset password', `status=${l.status}`);
        }

        // 3e) DELETE cashier
        if (pharmaToken && cashier1Id) {
            const r = await request('DELETE', `/api/employees/${cashier1Id}`, { token: pharmaToken });
            record(r.status === 200, '3e) DELETE /api/employees/:id', `status=${r.status}`);
        } else {
            record(false, '3e) DELETE /api/employees/:id', 'missing token/id');
        }
// ─────────────── 4. ORDER ASSIGNMENT ───────────────
        console.log('\n--- 4. ORDER ASSIGNMENT ---');

        // 4a) Create online order as customer using a medicine owned by our pharmacist
        let onlineOrderId = null;
        if (custToken && saleMedicineId) {
            const r = await request('POST', '/api/orders/user', {
                token: custToken,
                body: {
                    pharmacistId: pharmaId,
                    medicines: [{ medicineId: saleMedicineId, name: 'TestMed', quantity: 1, price: 100 }],
                    totalAmount: 100,
                    paymentMethod: 'cod',
                    deliveryAddress: 'Test',
                    contactNumber: '0300',
                },
            });
            const arr = r.data?.data || [];
            onlineOrderId = (Array.isArray(arr) && arr[0]) ? (arr[0]._id || null) : null;
            if (onlineOrderId) created.orders.push(onlineOrderId);
            record(r.status === 201 && onlineOrderId, '4a) POST /api/orders/user', `status=${r.status} orderId=${onlineOrderId || 'none'}`);
        } else {
            record(false, '4a) POST /api/orders/user', 'missing customer token or medicine');
        }

        // 4b) Accept order (pharmacist)
        if (pharmaToken && onlineOrderId) {
            const r = await request('PUT', `/api/orders/${onlineOrderId}/accept`, { token: pharmaToken });
            record(r.status === 200, '4b) PUT /api/orders/:id/accept', `status=${r.status}`);
        } else {
            record(false, '4b) PUT /api/orders/:id/accept', 'no token/id');
        }

        // 4c) Recreate cashier (cashier1 was deleted in 3e)
        let cashier2Id = null;
        {
            const r = await request('POST', '/api/employees', {
                token: pharmaToken,
                body: { name: 'Test Cashier 2', email: 'testcashier222@test.com', password: '123456', phone: '03001234568' },
            });
            cashier2Id = r.data?.data?._id || null;
            created.cashier2Id = cashier2Id;
            record(r.status === 201 && cashier2Id, '4c) POST /api/employees (recreate cashier)', `status=${r.status}`);
        }

        // 4d) Assign order to cashier2
        if (pharmaToken && onlineOrderId && cashier2Id) {
            const r = await request('PUT', `/api/orders/${onlineOrderId}/assign`, {
                token: pharmaToken,
                body: { cashierId: cashier2Id },
            });
            // The assign endpoint does NOT echo orderStatus in its `data` object — it
            // returns { orderId, assignedTo, cashierName }. Verify via assignedTo and,
            // when the DB is reachable, the actual persisted order status.
            const assignedTo = r.data?.data?.assignedTo?.toString?.() || null;
            let assigned = r.status === 200 && assignedTo === cashier2Id;
            let detail = `status=${r.status} assignedTo=${assignedTo || 'none'}`;
            if (dbConnected) {
                try {
                    const o = await Order.findById(onlineOrderId);
                    detail += ` dbStatus=${o?.orderStatus}`;
                    assigned = assigned && o?.orderStatus === 'Assigned';
                } catch (_) { /* fall back to assignedTo check */ }
            }
            record(assigned, '4d) PUT /api/orders/:id/assign', detail);
        } else {
            record(false, '4d) PUT /api/orders/:id/assign', 'no token/order/cashier');
        }

        // ─────────────── 5. CEO ROUTES ───────────────
        console.log('\n--- 5. CEO ROUTES ---');

        // 5a) Create test CEO directly in DB (bypasses auth; pre-save hashes password)
        if (dbConnected) {
            try {
                await User.deleteOne({ email: 'testceo123@test.com' }); // idempotency
                const ceo = await User.create({
                    name: 'Test CEO',
                    email: 'testceo123@test.com',
                    password: '123456',
                    role: 'ceo',
                    businessScale: 'large',
                    isApproved: true,
                    isActive: true,
                });
                created.ceoId = ceo._id.toString();
                record(true, '5a) Create test CEO (DB insert)', 'created');
            } catch (e) {
                record(false, '5a) Create test CEO (DB insert)', e.message);
            }
        } else {
            record(false, '5a) Create test CEO (DB insert)', 'no DB connection');
        }

        // 5b) Login as CEO
        let ceoToken = null;
        {
            const l = await login('testceo123@test.com', '123456');
            ceoToken = l.token;
            record(l.status === 200 && l.user?.role === 'ceo', '5b) POST /api/auth/login (CEO)', `status=${l.status} role=${l.user?.role || 'none'}`);
        }

        // 5c/5d/5e) CEO protected routes
        if (ceoToken) {
            const d = await request('GET', '/api/ceo/dashboard', { token: ceoToken });
            record(d.status === 200, '5c) GET /api/ceo/dashboard', `status=${d.status}`);
            const b = await request('GET', '/api/ceo/branches', { token: ceoToken });
            record(b.status === 200, '5d) GET /api/ceo/branches', `status=${b.status}`);
            const t = await request('GET', '/api/ceo/top-employees', { token: ceoToken });
            record(t.status === 200, '5e) GET /api/ceo/top-employees', `status=${t.status}`);
        } else {
            record(false, '5c) GET /api/ceo/dashboard', 'no CEO token');
            record(false, '5d) GET /api/ceo/branches', 'no CEO token');
            record(false, '5e) GET /api/ceo/top-employees', 'no CEO token');
        }
    } finally {
        await cleanup(created, dbConnected);
    }
}
// ──────────────────────────── Cleanup ─────────────────────────────────────
async function cleanup(created, dbConnected) {
    console.log('\n--- 6. CLEANUP ---');
    if (!dbConnected) {
        console.log('  ⚠️  No DB connection — skipping automated cleanup (manual cleanup required).');
        return;
    }
    const ids = [created.cashier1Id, created.cashier2Id].filter(Boolean);
    for (const id of ids) {
        try {
            await User.findByIdAndDelete(id);
            console.log(`  🧹 Deleted test cashier ${id}`);
        } catch (e) { console.log(`  ⚠️  Failed to delete cashier ${id}: ${e.message}`); }
    }
    if (created.ceoId) {
        try {
            await User.findByIdAndDelete(created.ceoId);
            console.log(`  🧹 Deleted test CEO ${created.ceoId}`);
        } catch (e) { console.log(`  ⚠️  Failed to delete CEO: ${e.message}`); }
    }
    for (const oid of created.orders) {
        try {
            // Restore stock consumed by the test order before deleting it.
            const order = await Order.findById(oid);
            if (order && order.medicines) {
                for (const it of order.medicines) {
                    const key = it.medicineId?.toString();
                    if (key && !created.restocked.has(key)) {
                        await Medicine.findByIdAndUpdate(key, { $inc: { stockQuantity: it.quantity } });
                        created.restocked.add(key);
                    }
                }
            }
            await Order.findByIdAndDelete(oid);
            console.log(`  🧹 Deleted test order ${oid}`);
        } catch (e) { console.log(`  ⚠️  Failed to clean order ${oid}: ${e.message}`); }
    }
}

// ──────────────────────────── Final summary ───────────────────────────────
function printSummary() {
    console.log('\n==============================================================');
    console.log('   === PHASE A VERIFICATION COMPLETE ===');
    console.log(`   PASSED: ${passed}   FAILED: ${failed}`);
    if (failures.length) {
        console.log('\n   Failed tests:');
        failures.forEach((f) => console.log(`     ❌ ${f}`));
    }
    console.log('==============================================================');
    process.exitCode = failed > 0 ? 1 : 0;
}

main()
    .catch((e) => {
        console.error('\n  ❌ Unhandled error during test run:', e);
        process.exitCode = 1;
    })
    .finally(() => {
        try {
            if (mongoose.connection && mongoose.connection.readyState === 1) mongoose.connection.close();
        } catch (_) { /* ignore */ }
        printSummary();
    });
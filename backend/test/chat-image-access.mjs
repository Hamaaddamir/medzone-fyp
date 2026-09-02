// Chat images: a participant can fetch the full-size file, nobody else can.
//
// This is the URL the message bubble's thumbnail AND its full-size viewer both
// use, so it is the one request that has to work for a photo to be openable.
//
// Run with the API up:  node test/chat-image-access.mjs
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import User from '../models/User.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';

dotenv.config();

const API = 'http://localhost:5000/api';
const ORIGIN = 'http://localhost:5000';
const TAG = 'img-fixture-';
const PW = 'imgAuditPass123';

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
    const convos = await Conversation.find({ participants: { $in: ids } }).select('_id');
    await Message.deleteMany({ conversationId: { $in: convos.map((c) => c._id) } });
    await Conversation.deleteMany({ _id: { $in: convos.map((c) => c._id) } });
    await User.deleteMany({ _id: { $in: ids } });
};
await cleanup();

// Reuse a real file already in uploads/chat so nothing new is written to disk.
const chatDir = path.resolve('uploads', 'chat');
const existing = fs.existsSync(chatDir)
    ? fs.readdirSync(chatDir).filter((f) => /\.(jpe?g|png|webp|gif)$/i.test(f))
    : [];

if (!existing.length) {
    console.log('  SKIP  no image in uploads/chat to test against');
    await mongoose.disconnect();
    process.exit(0);
}
// Copy one to a fixture-owned filename. Pointing at a file that a REAL message
// already references would make the guard resolve that message's conversation
// instead of ours — Message.findOne({imageUrl}) keys on the URL — and the
// fixture users would be correctly refused for a conversation they aren't in.
const source = existing.find((f) => !f.startsWith(TAG)) || existing[0];
const filename = `${TAG}${Date.now()}${path.extname(source)}`;
fs.copyFileSync(path.join(chatDir, source), path.join(chatDir, filename));

const imageUrl = `/uploads/chat/${filename}`;
const onDiskBytes = fs.statSync(path.join(chatDir, filename)).size;

const customer = await User.create({
    name: 'Img Customer', email: `${TAG}customer@example.com`, password: PW, role: 'user',
});
const pharmacist = await User.create({
    name: 'Img Pharmacist', email: `${TAG}pharmacist@example.com`, password: PW, role: 'pharmacist',
    pharmacyName: 'Img Pharmacy', licenseNumber: 'IMG-1', cnic: '12345-1234567-1',
    address: 'Img Street', isApproved: true,
});
const outsider = await User.create({
    name: 'Img Outsider', email: `${TAG}outsider@example.com`, password: PW, role: 'user',
});

const convo = await Conversation.create({ participants: [customer._id, pharmacist._id] });
await Message.create({
    conversationId: convo._id,
    sender: customer._id,
    receiver: pharmacist._id,
    content: '',
    messageType: 'image',
    imageUrl,
});

const login = async (email) => {
    const r = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PW }),
    });
    const cookie = (r.headers.getSetCookie?.() || [])
        .map((c) => c.split(';')[0])
        .find((c) => c.startsWith('token='));
    if (!cookie) throw new Error(`login failed ${email}: ${r.status}`);
    return cookie;
};

const fetchImage = (cookie) =>
    fetch(`${ORIGIN}${imageUrl}`, cookie ? { headers: { Cookie: cookie } } : undefined);

console.log('\n=== The recipient can open the full-size image ===');
{
    const r = await fetchImage(await login(pharmacist.email));
    check('pharmacist gets 200', r.status === 200, `${r.status}`);
    check('served as an image', (r.headers.get('content-type') || '').startsWith('image/'),
        r.headers.get('content-type'));
    check('rendered inline, not forced as a download',
        (r.headers.get('content-disposition') || '').startsWith('inline'),
        r.headers.get('content-disposition'));
    const bytes = (await r.arrayBuffer()).byteLength;
    check('full file, not a truncated thumbnail', bytes === onDiskBytes, `${bytes} vs ${onDiskBytes} on disk`);
}

console.log('\n=== The sender can too ===');
{
    const r = await fetchImage(await login(customer.email));
    check('customer gets 200', r.status === 200, `${r.status}`);
}

console.log('\n=== Nobody else can ===');
{
    const r = await fetchImage(await login(outsider.email));
    check('a logged-in non-participant is refused', r.status === 403, `${r.status}`);
    const anon = await fetchImage(null);
    check('an anonymous request is refused', anon.status === 401, `${anon.status}`);
}

console.log(`\n================  ${pass} passed, ${fail} failed  ================`);
await cleanup();
// Remove the copy this run made.
try { fs.unlinkSync(path.join(chatDir, filename)); } catch { /* already gone */ }
await mongoose.disconnect();
process.exit(fail ? 1 : 0);

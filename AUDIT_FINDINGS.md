# MedZone — Audit Findings Not Applied

Companion to the remediation pass. Everything here was **found and verified but deliberately not changed**, either because it would block a flow the FYP demo depends on, or because it is Low severity and the fix costs more risk than it removes.

Each item carries the exact patch, so applying one later is a copy-paste rather than a re-investigation.

---

## A. Deferred by decision — correct, but they break working flows

These three are real. They were held back because each blocks something the demo currently does.

### A1. Orders are fulfillable without payment — **High**

`backend/routes/order.js:222`, `backend/routes/payments.js:361-377`

An order is created with `paymentStatus: 'Pending'` *before* Stripe confirms anything, and **no handler anywhere checks `paymentStatus`** before advancing an order. `grep -n "paymentStatus" backend/routes/order.js backend/routes/rider.js` returns only the creation site, two query-filter uses, and one read.

Two consequences:

- `POST /api/orders/user` with `paymentMethod: "online"` creates a fully fulfillable order with **no Stripe session at all**. Free goods.
- A Stripe order abandoned at checkout stays `Pending` and remains dispatchable until `checkout.session.expired` fires, up to 24h later.

**Why deferred:** any half-finished checkout already in the demo database becomes undispatchable the moment this lands.

**Patch** — add to `backend/utils/orderFlow.js`:

```js
// Statuses that hand goods to a customer. Reaching one without settled payment
// gives the order away.
const FULFILMENT_STATUSES = ['Dispatched', 'Delivered', 'ready_for_pickup', 'picked_up'];

export function paymentSettled(order) {
    // COD settles at the door; 'Paid' settled at checkout.
    return order.paymentStatus === 'COD' || order.paymentStatus === 'Paid';
}

export function requiresSettledPayment(order, next) {
    if (!FULFILMENT_STATUSES.includes(next)) return { ok: true };
    if (paymentSettled(order)) return { ok: true };
    return { ok: false, message: 'This order has not been paid for yet.' };
}
```

Then call it alongside `validateTransition` at each of `order.js:1065`, `:1139`, `:1243`, `:1538` and `rider.js:1366`.

---

### A2. `Ready → Delivered` skips the rider and the OTP entirely — **High**

`backend/utils/orderFlow.js:43`

```js
Ready: ['Dispatched', 'Delivered', 'Rejected'],
```

A manager can `PUT /orders/:id/status {"status":"Delivered"}` on any of their own `Ready` orders — skipping `Dispatched`, skipping rider assignment, and skipping the whole OTP handover proof that `rider.js:1373` enforces. Revenue is booked (`REVENUE_STATUSES`) and the pharmacy settles for it (`admin.js:1990`).

**Why deferred:** it is the counter-handoff path if you demo one.

**Patch:** drop `'Delivered'` from that array. If counter handoff is a real requirement, it should be its own endpoint with its own audit trail rather than a hidden edge in the transition graph.

> **Correction to the original audit.** It was also claimed that a manager could reach `Ready` themselves and so bypass the cashier "in two hops". That is wrong. `ONLINE_NEXT` permits `Confirmed → Ready`, but the route's own whitelist at `order.js:1300` is `['Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected']` — `Ready` is not in it, so `PUT /orders/:id/status {status:'Ready'}` returns 400 "Invalid order status". Only the cashier route can set `Ready`. The whitelist is the tighter guard and wins.
>
> This is also the cause of the 3 pre-existing failures in `backend/test/audit-integration.mjs` §13 — the test's expectations were written against an older whitelist. Failures 2 and 3 cascade from failure 1 (the order never reaches `Ready`). **Not regressions.** Either widen the whitelist to match `ONLINE_NEXT`, or update the test; the two should not disagree.

---

### A3. `subscriptionGate` is not applied to `ceo.js` — **Medium**

`backend/routes/ceo.js` — zero `requireSubscription` calls across all 11 routes, while `payments.js:70-73` sells `enterprise_monthly` / `enterprise_annual`.

**Why deferred:** CEO subscription is checked elsewhere in the product, and gating here risks locking out the demo account.

> **Not a finding — do not "fix":** the original audit also flagged `cashier.js` for the same reason. That flag is **wrong**. Cashiers are employees created by their manager and have no subscription of their own; gating POS on a cashier's own subscription state would lock out every till. `cashier.js` having no gate is correct by design.

---

## B. Low severity — noted, not applied

### B1. `newMessageFlag` is a single slot; a burst can drop a message — **Medium/Low**

`medzone-fyp/src/context/SocketContext.jsx:159`

```js
socket.on('newMessage', (message) => { setNewMessageFlag(message); });
```

Seven consumers react to the latest value only. Two messages arriving inside one React batch mean the first never reaches an open thread; it self-heals only when the thread is reopened.

**Why not applied:** a queue needs a **per-consumer cursor**, because more than one thread surface can be mounted at once (`DirectoryChat` and `OrderChatPanel` coexist) — a single drain-based API would let whichever consumer drains first starve the others. That is a larger refactor than the whole of the rest of this pass, on the exact components just changed.

**Mitigated meanwhile:** all four thread surfaces now dedupe inbound messages by `_id`, so the failure mode is a *missing* message rather than a duplicated one, and reopening the thread recovers it.

### B2. `deletedForMe` is exposed to the counterparty — **Low**

`backend/routes/chat.js:431` returns the full document including the `deletedForMe: [ObjectId]` array, so Bob can see that Alice hid a message for herself — precisely what the feature is meant to keep private.

**Patch:** strip it in the same `.map()` that already sanitises `deletedForEveryone`.

### B3. Contact-share writes a message bypassing `assertSendable` — **Low**

`backend/routes/order.js:803` calls `Message.create` directly, skipping the single chokepoint every other send path uses — including the `conversation.closedAt` check at `chatGuard.js:142`.

Not currently exploitable: the route is `authorize('user')`, scoped by `Order.findOne({_id, customerId: req.user.id})`, gated on `LIVE_ORDER_STATUSES` and on `contactShareStatus === 'requested'`. But any future relaxation of those guards silently becomes a chat-injection hole.

### B4. `assertSendable` does not re-authorise non-rider direct threads — **Low**

`backend/utils/chatGuard.js:161`

```js
if (conversation.orderId || involvesRider) { /* re-check canConverse */ }
```

A `pharmacist↔cashier` or `ceo↔pharmacist` thread is not re-checked, so a cashier transferred to another branch keeps messaging their old manager forever, even though `/chat/team` no longer lists them. The comment at `:151` documents this as deliberate scope-limiting.

### B5. Nested paths under `/uploads/chat/` — **Low, now unreachable**

Previously `/uploads/chat/x/y.jpg` did not match the single-segment `:filename` route and fell through to `express.static`. **Closed** by narrowing the static mount to `/uploads/medicines` — recorded here only so the reasoning is not lost.

### B6. Password-set endpoints are not rate limited — **Low**

`backend/routes/admin.js:451`, `routes/employees.js:242`, `routes/ceo.js:374`. Each is an account-takeover primitive one level down the org chart, with no notification to the affected account and no audit row. `employees.js:242` also enforces no minimum length of its own, relying on the schema's `minlength: 6`.

### B7. No CSRF tokens — **Low**

Cookie auth with `sameSite: 'strict'` in production and `'lax'` in development. Production `strict` covers the realistic cases; `lax` leaves development exposed to top-level-navigation POSTs, and `protect` also accepts `Authorization: Bearer`, so the cookie is not the only path. No defence in depth.

### B8. `sameSite: 'strict'` will break chat images in production — **Medium, environment-dependent**

`backend/utils/jwt.js:36`. With the SPA on a different host from the API, `strict` means the browser sends **no cookie** on the `<img>` subresource request to `/uploads/chat/...`, so `protect` 401s and every chat image renders broken. The same cookie gates the Socket.IO handshake, which would fail entirely.

Not changed because it is correct for a same-site deployment and the right value depends on how you actually deploy. If the API and SPA are cross-site, use `sameSite: 'none'` with `secure: true`.

### B9. Dev-time `router.use` ordering in `medicine.js` — **Low, informational**

`routes/medicine.js:332-334` applies `protect` / `authorize('pharmacist')` / `checkApproval` at router level, with four public routes registered *above* it. Correct as written, but fragile: a new public route added below those lines silently becomes pharmacist-only.

---

## C. Environment variables introduced by this pass

Add to `backend/.env.example` and your deployment config:

| Variable | Purpose | Default if unset |
|---|---|---|
| `TRUST_PROXY_HOPS` | Hops to trust for `req.ip` behind a proxy/LB. Set to `1` when deployed behind one. | Not trusted (correct for direct exposure) |
| `ENABLE_API_DOCS` | `true` to serve `/api-docs` in production. | Docs served in dev only |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Required by `createAdmin.js`; the committed `admin123` default is gone. Password must be ≥12 chars. | Script refuses to run |
| `ADMIN_NAME` | Optional display name for the seeded admin. | `Admin` |

`.env.example` also still omits `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ORS_API_KEY`, `SMTP_*`, and `MEDZONE_BANK_ACCOUNT` / `MEDZONE_JAZZCASH` / `MEDZONE_EASYPAISA` (read at `rider.js:1891`). A fresh deploy currently boots with `new Stripe(undefined)` and an SMTP transport with empty credentials, both failing only at first use.

---

## D. What was verified as already correct

Worth recording so it is not "fixed" later by mistake:

- **No mass assignment anywhere.** Every `User.create` / update site is field-whitelisted; registration cannot create an `admin`, `cashier` or `rider` (`auth.js:134`), and `PUT /updatedetails` has an explicit allow-list with no `role`/`isApproved`/`parentId`.
- **Prices are recomputed server-side** in all three order paths, from the `Medicine` document, never from the request body.
- **Stock is atomic** — `findOneAndUpdate` with a `$gte` guard plus `$inc`, so concurrent sales cannot drive it negative.
- **OTP crypto is sound** — `crypto.randomInt`, `timingSafeEqual` with length normalisation, `select: false` on both codes.
- **Ownership scoping is applied on essentially every `:id` route.**
- **The socket handshake is authenticated** and every room a socket joins is derived from `socket.user`, never from client input.
- **Append-only ledgers are enforced at the schema layer.**

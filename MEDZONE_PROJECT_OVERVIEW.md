# MedZone — A web platform that runs a pharmacy and sells its medicines online

Muneeb Butt & Hamaad Amir | IISAT [VERIFY: full official name of the institute] | 2022–2026

---

## What is MedZone?

Most pharmacies in Pakistan are run either on paper or on old desktop billing software installed on a single computer at the counter. That software does one job — print a receipt. It does not tell the owner which medicines are about to expire, it does not track profit, it cannot take an order from a customer at home, and it cannot be checked from anywhere except that one machine. Separately, a customer who needs medicine has to physically visit shop after shop to find out who has it in stock.

MedZone joins both halves into one system. For the pharmacy, it is a complete management platform: a point-of-sale till, batch-level inventory, staff accounts, supplier purchase orders, customer credit records, and profit reporting — all in a browser, usable from the counter or from the owner's phone. For the customer, it is a marketplace: search for a medicine, see which nearby pharmacies actually have it, order it, upload a prescription when one is required, pay online or on delivery, and watch the rider approach on a live map.

The reason this matters is that the two sides feed each other. A sale at the counter and an online order draw down the same stock, so the inventory a customer sees is the real inventory. Because the system holds the stock records, it can also enforce things a paper ledger cannot: it refuses to sell a prescription-only medicine without a verified prescription upload, it sells the earliest-expiring batch first so stock does not die on the shelf, and it keeps a permanent register of every controlled-drug sale.

---

## The three user types

**Customers** create an account, search the medicine catalogue or browse by category, and see stock and prices across approved pharmacies. They can find pharmacies on a map, open a dedicated emergency-medicines list, upload a prescription photo or PDF, pay by card through Stripe or choose cash on delivery, and track the order live from dispatch to the door. They confirm receipt by reading a one-time code to the rider. They can also message a pharmacy directly, ask the AI assistant general medicine questions, and rate both the pharmacy and the rider afterwards.

**Pharmacy staff** are three distinct roles rather than one. A *cashier* works the point-of-sale screen: scan or search items, sell by strip or by loose unit, take cash, card or customer credit, print a receipt, and open and close a shift. A *pharmacist/manager* runs the branch — adds medicines from a shared master catalogue, receives supplier deliveries into batches, raises purchase orders, records stock adjustments and wastage, approves credit for regular customers, authorises overrides the cashier cannot make alone, reviews expiry alerts, handles incoming online orders, and reads the profit dashboard. A *CEO* sits above multiple branches, seeing consolidated inventory, expiry exposure and performance, and requesting new branches.

**Riders** sign up with their vehicle and documents and wait for admin approval. Once online they receive delivery offers, accept or decline them, navigate to the pharmacy and then the customer, and complete the handover by entering the code the customer gives them. They collect cash on delivery, deposit it against a weekly settlement cycle, and track their own earnings, ratings and deposit status in the app.

---

## Key features

**Customer experience**
- Medicine search and category browsing across all approved pharmacies, with live stock.
- Pharmacy discovery on an interactive map.
- Separate emergency-medicines view for urgent needs.
- Prescription upload — the order is rejected if a prescription-only item has no genuine, unclaimed upload attached.
- AI assistant for general medicine questions, with prescription image scanning.
- Card payment via Stripe Checkout, or cash on delivery.
- Live order tracking on a road-following map from dispatch to delivery.
- Direct chat with the pharmacy, plus reviews for pharmacies and riders.

**Pharmacy management**
- Point-of-sale screen with shift open/close, receipts, and strip-or-loose quantity selling.
- Batch-level inventory: every lot carries its own expiry, cost and quantity.
- Purchase orders and supplier records, received as stock into batches.
- Stock adjustments and wastage logging, and a missed-sales record for items asked for but not held.
- Automated expiry alerts by severity, running on a nightly sweep.
- Customer credit (*udhaar*) ledger with limits, repayments and manager-authorised overrides.
- Profit and revenue analytics built on the actual cost of the batch sold, not an estimate.
- Multi-branch consolidation and branch-request workflow for the CEO role.

**Delivery system**
- Rider signup, document submission and admin approval.
- Time-limited delivery offers, auto-reclaimed if not accepted.
- One-time-code handover for both delivery and returns — the code is never sent to the rider's device.
- Cash-on-delivery collection with a Saturday-to-Thursday weekly settlement cycle and escalating flags for late deposits.
- Live GPS position pushed to the customer, the pharmacy and the admin fleet map simultaneously.

**Trust and compliance**
- Six separate roles with server-side permission checks on every route.
- Controlled-drug register recording each dispense of a scheduled medicine.
- Append-only audit logs for credit overrides and controlled sales — entries cannot be edited or deleted after the fact.
- First-Expire-First-Out batch consumption, so the oldest valid stock always leaves first.
- Passwords hashed with bcrypt, sessions in HttpOnly cookies, rate limiting on login, security headers, and authenticated-only access to uploaded prescriptions.

**Admin controls**
- Approval and rejection of pharmacies and riders, with document review.
- Graduated enforcement: warning, then suspension, then permanent ban.
- Platform-wide records for pharmacies, riders, users, shifts, payments and reviews.
- Weekly rider settlement processing and a live fleet-tracking map.
- Subscription billing — pharmacies pay monthly or yearly to keep management features active.

---

## Technical architecture

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 7, React Router 7, Bootstrap 5, Leaflet (maps), Axios |
| Backend | Node.js with Express 4 (ES modules), ~200 REST endpoints across 23 route modules, documented with Swagger |
| Database | MongoDB via Mongoose 8, across 31 data models |
| AI service | Separate Python FastAPI service — Google Gemini (2.0/2.5 Flash, falling back to Pro), Groq Llama 3.3 70B as secondary provider, Tesseract OCR for prescription images, and a custom guardrail layer that refuses emergency symptoms and prescription-drug advice |
| Real-time | Socket.io 4.8 — chat messages, read receipts, online presence, push notifications, and rider GPS broadcast |
| Integrations | Stripe (subscriptions and one-time payments), OSRM with OpenRouteService fallback for road routing, Nodemailer for email, node-cron for scheduled sweeps |
| Auth | JWT in HttpOnly cookies, bcrypt password hashing, Helmet, request rate limiting |

```
Browser (React SPA)
   |                          \
   | REST (Axios)              \ WebSocket (Socket.io)
   v                            v
Express API  <------------->  Socket server
   |     \                        ^
   |      \___ HTTP ___> Python FastAPI (Gemini / Groq / OCR)
   |      \___ HTTP ___> Stripe  |  OSRM / OpenRouteService
   v                             |
MongoDB (Mongoose) --------------+
```

Background jobs run on the API process: a nightly expiry sweep, a five-minute retry for cost snapshots the till could not write instantly, rider-offer reclamation, overdue-deposit escalation, and expiry of unanswered credit-override requests.

---

## What makes it different

- **Desktop billing software (Candella and similar) has no online side at all.** It prints receipts on one machine. MedZone runs entirely in the browser and is usable from a phone, and the same stock record serves both the counter and online customers.
- **Online pharmacies (Dvago, Sehat.com.pk) sell medicine but do not run the pharmacy.** They are storefronts. MedZone is the shop's own operating system — POS, staff, suppliers, credit, compliance — with a storefront attached.
- **Delivery is built in, not outsourced.** Riders, offers, code-verified handover, cash-on-delivery accounting and weekly settlement are part of the system rather than a third-party courier integration.
- **Compliance is enforced in code, not by policy.** Prescription checks, controlled-drug registers and append-only override logs are constraints the software will not let staff skip.
- **Costing is honest.** Profit is calculated from the cost of the specific batch that was sold, recorded at the moment of sale, rather than from an average price.

---

## Skills demonstrated

**Technical** — React 19 and modern hooks; Node.js/Express API design; MongoDB schema design across 31 related collections; WebSocket real-time systems; Python/FastAPI microservice; LLM integration with provider fallback and safety guardrails; OCR; Stripe payments and subscription lifecycle; JWT authentication and role-based authorisation; geospatial routing and interactive mapping; scheduled background jobs; transactional database writes; REST API documentation with Swagger.

**Applied engineering judgement** — multi-role access control design; security-first thinking (the repository history includes dedicated security-audit and hardening passes); transactional integrity for money and stock; designing for a real regulatory context; incremental delivery in reviewed batches; product thinking grounded in how Pakistani pharmacies actually operate.

---

## Future roadmap

- Native mobile applications for customers and riders.
- Full Urdu and Roman Urdu localisation of the interface and the AI assistant.
- Expanded master medicine database with verified drug interaction data.
- Multi-city scaling, with delivery zones and regional pricing.
- Integration with regulatory reporting for controlled substances.

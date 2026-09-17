# MedZone — Feature #1 Build Brief: Pre-Loaded Medicine Master Catalogue

Hand this file to Claude in VS Code together with:
- `medzone_medicines_seed.json`   (18,706 records — the import payload)
- `README_DATASET.md`             (provenance, limitations, field reference)
- `medzone_medicines_master.csv`  (optional, full 18,933 rows incl. excluded)
- `drap_harvest.py` / `drap_merge.py` (optional, for a later enrichment pass)

---

## 0. Project context

MedZone is an existing, working FYP system. Do **not** re-architect it.

- Frontend: React + Vite (port 5173)
- Backend: Node/Express + MongoDB Atlas (port 5000)
- AI backend: Python FastAPI (port 8000)
- Roles: ADMIN → CEO (`role:'ceo'`) → MANAGER (`role:'pharmacist'`) → CASHIER (`role:'cashier'`)
- Existing `Medicine` model already has: `batchNumber`, `expiryDate`,
  `prescriptionRequired`, `isEmergency`, plus stock and pricing fields.
- Existing patterns to follow: server-generated timestamps, atomic stock
  deduction with rollback, route-level auth, zero `console.log` in new code.

---

## 1. The single most important architectural decision — LOCKED

**The seeded data is a shared master CATALOGUE. It is NOT any pharmacy's inventory.**

Create a **new** collection, `MasterMedicine`, seeded once by admin. It is
reference data: read-only to pharmacists, never decremented, never holds stock.

The existing `Medicine` collection stays as it is — per-pharmacy inventory.

Flow:
1. Pharmacist searches `MasterMedicine`
2. Clicks "Add to my inventory"
3. System creates a `Medicine` document in **their** pharmacy, copying name,
   manufacturer, pack structure and suggested prices as **editable defaults**
4. Pharmacist sets quantity, batch number, expiry date and purchase cost
5. The new `Medicine` keeps `masterId` (ObjectId ref) + `externalId` (string)
   so catalogue updates stay traceable

Do NOT seed 18,706 rows into any pharmacy's inventory. Do NOT let one pharmacy's
edits mutate the shared catalogue.

---

## 2. Critical data facts — read `README_DATASET.md` before writing code

These were verified during dataset construction. Getting them wrong breaks
later features.

**`pricePerStrip` is the price of ONE STRIP, not the whole carton.**
Proven: `Disprin 10x10's` and `Disprin 60x10's` are both Rs 27. 368 brand pairs
show the same pattern. `pricePerUnit = pricePerStrip / unitsPerStrip`.
Never multiply by `stripsPerPack` to get a "pack price".

**`needsReview: true`** means the dataset could not determine what the drug
actually is (no generic name AND no drug class), or its price/packaging looks
unreliable. ~76% of rows. This is deliberate — guessing a salt name in a
dispensing system is unsafe. See §5 for how to handle it.

**`prescriptionRequired` on a `needsReview` row is a DEFAULT, not a finding.**
In MedZone, cashiers run the POS and customers order online — neither involves
a pharmacist reviewing the sale. For those channels this flag is the only gate
there is. Treat unverified rows accordingly (§5).

**`barcode` is `null` on every row.** Feature #12 has nothing to scan against
yet. Keep the field; populate it later from pharmacist input.

---

## 3. Schema — add Loose + Strip fields NOW

Feature #3 (Loose + Strip Quantity Management) is next in the queue. Add its
fields during this build so there's no second migration.

`MasterMedicine` (new collection) — mirror the JSON keys:
```
externalId (unique, indexed), name, searchName (indexed), genericName,
drugClass, manufacturer, strength, category, dosageForm, packSize,
packagingType, stripsPerPack, unitsPerStrip, pricePerStrip, pricePerUnit,
suggestedLoosePrice, sellableLoose, prescriptionRequired, isControlledDrug,
barcode, classificationSource{}, needsReview, priceSuspect,
packagingConfident, dataQuality, sourceUrl
```

`Medicine` (existing collection) — ADD, do not remove anything:
```
masterId (ObjectId ref MasterMedicine, nullable — old records stay null)
externalId (string, nullable)
genericName, drugClass, category, dosageForm, packagingType
unitsPerStrip (Number, default 1)
stockInStrips (Number, default 0)
stockLoose (Number, default 0)
stripPrice, loosePrice
sellableLoose (Boolean, default false)
isControlledDrug (Boolean, default false)
rackLocation (String, default '')   // feature #10, free to add now
verifiedByPharmacist (Boolean, default false)
```

**Backward compatibility is mandatory.** Every existing `Medicine` document
must keep working untouched. Old records have `masterId: null` and use the
existing quantity field. Do not write a migration that rewrites old stock.

---

## 4. What to build

**A. Seeding script** (`backend/scripts/seedMasterMedicines.js`)
- Idempotent: upsert on `externalId`, safe to re-run
- Batched inserts (~1,000/batch), progress logged to stdout
- Prints a summary: inserted / updated / skipped
- Run manually via `node`, NOT on server boot

**B. Indexes** — this is 18,706 documents; search must not table-scan
- `externalId` unique
- Text or prefix index supporting search on `searchName`, `genericName`, `manufacturer`
- Compound index on `category` + `dosageForm` for filtering

**C. Catalogue API** (admin + pharmacist + CEO readable)
- `GET /api/master-medicines?q=&category=&dosageForm=&page=&limit=`
  paginated (default 25), never return all rows at once
- `GET /api/master-medicines/:id`
- Search must match partial brand name, generic name and manufacturer

**D. "Add to my inventory" flow**
- `POST /api/medicines/from-master` → body: `masterId`, quantity/stock fields,
  batch number, expiry date, purchase cost, selling prices
- Server re-reads the master record — do **not** trust prices from the client
  (this matches the security fix already applied elsewhere in the codebase)
- If a `Medicine` with the same `masterId` already exists for that pharmacy,
  return a clear conflict rather than silently duplicating

**E. Frontend — catalogue search modal**
- Reachable from the manager's Add Medicine screen
- Search box, category/form filters, paginated results
- Each result shows: name, strength, manufacturer, pack size, suggested prices
- "Add to my inventory" opens a prefilled form (§5 applies)
- Keep the existing manual "Add Medicine" path working for anything not in the catalogue

---

## 5. Handling `needsReview` — LOCKED behaviour

When a pharmacist adds a `needsReview: true` record to their inventory:

1. Show an amber inline notice: *"We couldn't verify what this medicine
   contains. Please confirm before selling."*
2. Require them to confirm or edit: **generic name**, **category**, and
   **prescription required (yes/no)**
3. On save, set `verifiedByPharmacist: true` on their `Medicine` record
4. Do **not** write their answer back to `MasterMedicine` (one pharmacy's
   correction must not silently alter shared data for everyone)

Additionally:
- If `priceSuspect: true`, do not prefill the price — leave it blank and require entry
- If `packagingConfident: false`, do not prefill `unitsPerStrip` — require entry
- In the POS, show a small "unverified" marker on any `Medicine` where
  `verifiedByPharmacist === false` AND it came from a `needsReview` master row

This turns a 14,000-row data problem into a two-second confirmation on the
~500 medicines a pharmacy actually stocks.

---

## 6. Out of scope for this build

Do not start these — they are separate queued features:
- POS loose/strip selling logic (#3 — only the schema fields land here)
- Purchase orders, suppliers, profit analytics (#4, #5)
- FEFO batch selection (#7)
- Receipt redesign (#2)
- Barcode scanning (#12)

---

## 7. Build verification — match the project's existing standard

- `npm run build` → zero errors, zero warnings
- `node --check` on every modified/created backend file
- Server boots, MongoDB connects
- No new `console.log` outside the seed script
- No unused imports
- Seed script run twice → second run updates, does not duplicate
- Existing pharmacist login → existing medicines list loads unchanged (zero regression)
- Catalogue search for "Augmentin" returns results in under ~500ms
- Add one catalogue medicine to inventory → appears in that pharmacy's list only
- Add a `needsReview` medicine → confirmation prompt appears and blocks save until answered

---

## 8. If you have questions

Follow the project's established pattern: present 2–4 options with pros and
cons and wait for a decision. Do not assume. Decisions already locked above
should not be reopened.

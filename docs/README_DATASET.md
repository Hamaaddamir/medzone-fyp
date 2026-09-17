# MedZone Medicine Master Dataset — Build & Verification Report

## Files

| File | Rows | Use |
|---|---|---|
| `medzone_medicines_master.csv` | 18,933 | Everything, including flagged/incomplete rows |
| `medzone_medicines_clean.csv` | 18,706 | Import-ready subset (priced, known dosage form, quality A/B) |
| `medzone_medicines_seed.json` | 18,706 | Same subset, shaped for MongoDB seeding |

**10,400 unique brand names.** Rows exceed brands because each row is a distinct *sellable pack configuration* — Augmentin tablets, Augmentin 90ml syrup and Augmentin injection are three different products a pharmacy stocks and prices separately.

---

## Source

Kaggle "Pakistan Medicines" dataset, scraped from `dawaai.pk`, source file dated July 2025. Original columns: `name`, `company`, `pack_size`, `link`, `sale_price`, `mrp`, `letter`.

This is a **commercial retail catalogue**, not an official DRAP registration extract. It carries no DRAP registration numbers and, in raw form, no generic/salt names.

---

## Corrections & Verification

### Pricing semantics — a significant error was caught
The raw MRP looks like a pack price but is not. Proof:

> `Disprin 10x10's` → Rs 27 and `Disprin 60x10's` → Rs 27. Identical price, 6x larger carton.
> 368 brand/company pairs repeat this pattern across different pack sizes.

**The listed price is for ONE STRIP (or one bottle/vial), not the carton.** Every per-unit figure is derived as `MRP / units_per_strip`. Had this been seeded raw, every profit margin in the PMS would have been wrong by the strip-count multiple.

Spot-checks after correction:

| Product | Derived per unit | Plausible |
|---|---|---|
| Augmentin 1x6's @ Rs 251 | Rs 41.83/tablet | yes |
| Velosef 250mg 12s @ Rs 127 | Rs 10.58/capsule | yes |
| Panadol CF 10x10's @ Rs 58 | Rs 5.80/tablet | yes |
| Brufen 3x12's @ Rs 64 | Rs 5.33/tablet | yes |

### Structural cleaning
- 127 exact duplicates removed; 195 zero-price rows flagged and excluded from the clean set.
- 2 rows missing a manufacturer set to `Unknown`.
- Dosage-form misreads fixed (e.g. `10 Ampx1ml` was read as eye drops instead of ampoules).
- 0 rows where sale price exceeds MRP — internally consistent.

### False-positive audit on safety flags
Two bad matches were found and removed:
- **"Osteopam"** (a bone/calcium product) was flagged as a *benzodiazepine* purely because the name ends in "pam". The bare `pam` rule was deleted.
- **"Broncorex" / "Muscorex"** were flagged as controlled because "corex" matched as a loose substring. Keyword matching is now word-anchored.

Controlled flags now stand at **50 rows / 28 brands**, all reviewed by hand — Tramal, Tonoflex, Valium, Xanax, Ativan, Rivotril, Lexotanil, Dormicum, Nalbin, Sosegon, Corex-D, Ketamine, Phenobarbitone and their generics.

---

## Classification Coverage

The raw dataset had **no** generic names, and category was effectively empty. Two mechanisms were built:

**1. Exact molecule resolution** — a curated dictionary of ~180 molecules and ~600 established Pakistani brand names, plus direct matching where the salt name appears in the product name.

**2. Drug-class inference from brand morphology** — Pakistani generic manufacturers embed molecule fragments in brand names. "Alosef", "Bactocef", "Cefrinex" are all cephalosporins; "Diclozaf" is a diclofenac; "Aerokast" is a montelukast. A fragment reliably reveals the **class** even when the exact salt is unknowable.

| Field | Before | After |
|---|---|---|
| Generic name | 0% | **6.0%** (158 distinct molecules) |
| Drug class | — | **19.7%** (71 distinct classes) |
| Identified by either | 0% | **23.4%** |
| Category assigned | ~13% (mostly "General") | **28.5%** (25 real therapeutic categories) |
| Prescription-required | 3,560 heuristic | **5,254**, with the basis recorded per row |

Every classified row carries a `*_source` field recording *how* it was determined — `molecule`, `class_inferred`, `dosage_form`, `keyword` or `default_otc` — so nothing is a black box.

---

## What Could Not Be Fixed, And Why

**~76% of rows still have no generic name or class.** This is a hard limit of the source, not an oversight. The remaining brands are the long tail from 615 mostly-local manufacturers: "Araam", "Irene", "Sopra", "Yarnil", "Vogue DS". These names carry no molecular information whatsoever.

Filling them would mean **guessing which drug a product contains.** In a system that dispenses medicine, that is not an acceptable trade. A wrong salt name could contribute to the wrong drug reaching a patient, and a wrongly-cleared prescription flag could let a prescription-only antibiotic be sold over the counter. Leaving the field empty and flagged is the safe answer; inventing one is not.

The fix is operational, not computational: rows carry `needsReview: true`, and the pharmacist confirms the generic name when they add that medicine to their own stock — which they must do anyway to set quantity, batch and cost.

**Also note:** the controlled-drug count (28 brands) is lower than a real pharmacy stocks, because an online retail catalogue under-represents narcotics. The controlled-drug register must let pharmacists flag their own items; it cannot rely on this dataset alone.

**Prices** are a 2025 snapshot and drift over time — but as pre-filled, editable defaults that is by design, not a defect.

---

## Field Reference

| Field | Derivation | Feature it serves |
|---|---|---|
| `stripsPerPack`, `unitsPerStrip` | Parsed from pack format (`2x10's`, `20s`, `1 Vial`, `60ml`) | **Loose + Strip quantity** |
| `pricePerStrip`, `pricePerUnit`, `suggestedLoosePrice` | MRP / units per strip; loose price rounded up to the rupee | **POS pricing, receipts, profit analytics** |
| `sellableLoose` | True only for Tablet/Capsule with >1 unit per strip | **POS loose-sale toggle** |
| `genericName` | Curated brand-to-molecule dictionary + salt-in-name matching | **Generic substitute search** |
| `drugClass` | Brand-name morphology fragments | **Category analytics, Rx defaults** |
| `category` | Molecule then class then keyword cascade | **Profit-by-category analytics** |
| `prescriptionRequired` | Molecule status, then class, then dosage form | **Rx enforcement** |
| `isControlledDrug` | Curated narcotic/benzodiazepine list, word-anchored | **DRAP controlled drug register** |
| `needsReview` | True when neither generic nor class could be determined | **Pharmacist confirmation queue** |
| `classificationSource` | Records how each flag was decided | **Auditability** |

---

## Import Guidance

1. Seed into a **shared master catalogue collection** — never directly into one pharmacy's inventory.
2. Pharmacies search the catalogue and copy an entry into their own stock, setting quantity, batch, expiry and purchase cost.
3. On copy, if `needsReview` is true, prompt for generic name and category. This turns the gap into a one-time, low-friction confirmation on medicines they actually stock — not a 14,000-row data-entry job.
4. Treat `pricePerStrip` and `suggestedLoosePrice` as editable defaults.
5. Keep `externalId` on copied records so master-catalogue updates stay traceable.
6. Let pharmacists set `isControlledDrug` themselves; do not assume the dataset caught every one.

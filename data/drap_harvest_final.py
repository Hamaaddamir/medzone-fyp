"""
MedZone — DRAP Harvest Script (FINAL, confirmed working endpoints)
====================================================================
Run this on YOUR machine — DRAP blocks requests from sandboxed environments.

WHAT THIS DOES
--------------
For every brand name in drap_targets.csv (your 5,142 unidentified medicines):
  1. Calls DRAP's autocomplete search to find matching registered products
  2. Picks the best match (see MATCHING LOGIC below)
  3. Fetches that product's full detail page (Composition, GTIN barcodes, etc.)
  4. Extracts the real generic/salt name from the Composition field
  5. Saves everything to drap_results.jsonl (one JSON object per line)

This is resumable — if it crashes or you stop it, re-running continues from
where it left off rather than starting over (it skips brands already in the
output file).

BEFORE RUNNING
--------------
1. Make sure drap_targets.csv is in the same folder as this script
   (it was generated earlier — columns: medicine_id, name, company, strength,
   dosage_form, pack_size)
2. pip install requests --break-system-packages   (if not already installed)
3. Run:  python drap_harvest_final.py
4. FIRST run a test on 20 medicines:  python drap_harvest_final.py --test 20
   Check drap_results.jsonl looks right, then run the full job — it simply
   continues after the 20 already done.
5. Full run: repeated brand names are searched only once (cached), so it makes
   roughly 2,500-3,500 requests at 1.5s each — expect about 1-1.5 hours.
   Leave it running in the background.
6. If you need to stop it (Ctrl+C), that's safe — just run the script again
   later and it resumes automatically.

MATCHING LOGIC (to avoid wrong matches)
----------------------------------------
DRAP's autocomplete often returns MANY products for a brand name (e.g.
searching "Augmentin" returns Augmentin tablets, syrups, injections, AND
unrelated products like "Augmiclave" and "Augvira" that just share letters).

To pick correctly:
  - Normalise both the target name and each DRAP result (lowercase, strip
    strength/dosage-form words)
  - Require the DRAP result to START WITH the same word as our brand name
    (not just contain it somewhere) — this rejects "Augmiclave" as a match
    for "Augmentin" even though DRAP's own search returned it
  - Among remaining candidates, prefer one whose dosage form matches ours
    (Tablet target should prefer a Tablet result, not an Injection)
  - If multiple still tie, take DRAP's first result (their own relevance order)
  - If NOTHING starts with the same word, skip this medicine entirely —
    do not guess
"""

import csv
import json
import re
import time
import sys
from pathlib import Path
from urllib.parse import quote

import requests

BASE = "https://eapp.dra.gov.pk/productView.php"
DELAY_SECONDS = 1.5          # be polite to a government server
TIMEOUT = 15
INPUT_CSV = "drap_targets.csv"
OUTPUT_FILE = "drap_results.jsonl"
LOG_FILE = "drap_harvest.log"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/120.0 Safari/537.36",
    "X-Requested-With": "XMLHttpRequest",
    "Referer": "https://eapp.dra.gov.pk/WebProductIndex.php",
}

FORM_WORDS = {
    'Tablet': ['tablet', 'caplet'],
    'Capsule': ['capsule'],
    'Syrup': ['syrup', 'suspension', 'susp', 'solution', 'elixir', 'oral liquid'],
    'Injection': ['injection', 'inj', 'vial', 'ampoule', 'infusion'],
    'Drops': ['drop'],
    'Topical': ['cream', 'ointment', 'gel', 'lotion'],
    'Sachet': ['sachet', 'powder', 'granule'],
    'Inhalation': ['inhaler', 'spray', 'nebul'],
}


def norm(s):
    s = str(s).lower()
    s = re.sub(r'\d+(\.\d+)?\s*(mg/ml|mg|mcg|ml|gm|g|iu|%)', ' ', s)
    s = re.sub(r'[^a-z0-9 ]+', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def drap_form(text):
    t = str(text).lower()
    for form, words in FORM_WORDS.items():
        if any(w in t for w in words):
            return form
    return ''


FORM_STOPWORDS = {
    'tablet', 'tablets', 'tab', 'tabs', 'caplet', 'capsule', 'capsules', 'cap',
    'syrup', 'suspension', 'susp', 'solution', 'elixir', 'liquid', 'oral', 'dry',
    'injection', 'inj', 'vial', 'ampoule', 'infusion', 'drop', 'drops',
    'cream', 'ointment', 'gel', 'lotion', 'sachet', 'sachets', 'powder',
    'granules', 'inhaler', 'spray', 'film', 'coated', 'water', 'soluble',
    'eye', 'ear', 'nasal', 'for', 'and', 'with', 'of',
}


def qualifiers(normalised):
    """Brand-name words that change WHAT the product is, excluding the
    brand's first word and dosage-form words."""
    toks = normalised.split()
    return {t for t in toks[1:] if t not in FORM_STOPWORDS and not t.isdigit()}


def first_word(s):
    n = norm(s)
    return n.split()[0] if n else ''


def search_brand(session, brand_name):
    """Step 1: autocomplete search. Returns list of {id, text}."""
    url = f"{BASE}?search={quote(brand_name)}&_type=brand%20name"
    resp = session.get(url, headers=HEADERS, timeout=TIMEOUT)
    resp.raise_for_status()
    # DRAP prefixes its JSON with a UTF-8 BOM, which resp.json() rejects.
    data = json.loads(resp.content.decode("utf-8-sig"))
    return data.get("results", [])


def fetch_detail(session, reg_no):
    """Step 2: full product detail. Returns raw HTML string."""
    resp = session.post(BASE, data={"webRegNo": reg_no}, headers=HEADERS, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.content.decode("utf-8-sig", errors="replace")


def extract_composition(html):
    """Pull the Composition block out of the detail HTML."""
    m = re.search(
        r'Composition</span>\s*<span class="fw-semibold">\s*(.*?)</span>',
        html, re.DOTALL
    )
    if not m:
        return None
    raw = m.group(1)
    raw = re.sub(r'<br\s*/?>', '\n', raw)
    raw = re.sub(r'<[^>]+>', '', raw)
    return raw.strip()


def extract_field(html, label):
    m = re.search(
        rf'{re.escape(label)}</span>\s*<span class="fw-semibold">\s*(.*?)</span>',
        html, re.DOTALL
    )
    if not m:
        return None
    raw = re.sub(r'<[^>]+>', '', m.group(1))
    return re.sub(r'\s+', ' ', raw).strip()


def extract_gtins(html):
    return re.findall(r'GTIN\s*:\s*<strong>(\d{8,14})</strong>', html)


def pick_best_match(target_name, target_form, results):
    """
    Returns the best matching DRAP result dict, or None if nothing
    genuinely matches (never guess).
    """
    target_first = first_word(target_name)
    if not target_first:
        return None
    target_norm = norm(target_name)

    candidates = [r for r in results if first_word(r["text"]) == target_first]
    if not candidates:
        return None

    if target_form:
        form_matched = [r for r in candidates if drap_form(r["text"]) == target_form]
        if form_matched:
            candidates = form_matched

    # QUALIFIER RULE — the safety-critical part.
    # Every qualifier word in OUR name (BD, DS, Extra, Plus, Forte, H, CF...)
    # must also appear in DRAP's name. "Panadol Extra" contains caffeine;
    # matching it to plain "Panadol" would give the wrong composition.
    # Dosage-form words are ignored here because the two sources write them
    # differently ("Tablets" vs "Film-coated tablet").
    target_q = qualifiers(target_norm)

    scored = []
    for r in candidates:
        cand_q = qualifiers(norm(r["text"]))
        if not target_q.issubset(cand_q):
            continue                      # missing one of our qualifiers -> reject
        extra = len(cand_q - target_q)    # DRAP qualifiers we don't have
        scored.append((extra, len(norm(r["text"])), r))

    if not scored:
        return None                       # refuse rather than guess
    scored.sort(key=lambda x: (x[0], x[1]))
    return scored[0][2]


def load_already_done():
    done = set()
    if Path(OUTPUT_FILE).exists():
        with open(OUTPUT_FILE, encoding="utf-8") as f:
            for line in f:
                try:
                    rec = json.loads(line)
                    done.add(rec["medicine_id"])
                except Exception:
                    continue
    return done


def main():
    test_limit = None
    if len(sys.argv) > 2 and sys.argv[1] == "--test":
        test_limit = int(sys.argv[2])

    if not Path(INPUT_CSV).exists():
        print(f"ERROR: {INPUT_CSV} not found in this folder.")
        sys.exit(1)

    with open(INPUT_CSV, encoding="utf-8") as f:
        targets = list(csv.DictReader(f))
    if test_limit:
        targets = targets[:test_limit]
        print(f"TEST MODE — first {test_limit} medicines only")
    print(f"Loaded {len(targets)} target medicines")

    done = load_already_done()
    if done:
        print(f"Resuming — {len(done)} already processed, skipping those.")

    session = requests.Session()
    out = open(OUTPUT_FILE, "a", encoding="utf-8")
    log = open(LOG_FILE, "a", encoding="utf-8")

    # Caches: many rows share a brand name, and many brands share a product.
    # Each DRAP URL is requested at most once per run.
    search_cache = {}    # brand name (lower) -> results list
    detail_cache = {}    # reg_no -> parsed detail dict

    matched = skipped = errors = requests_made = 0
    total = len(targets)

    for i, row in enumerate(targets, 1):
        mid, name, form = row["medicine_id"], row["name"], row.get("dosage_form", "")
        if mid in done:
            continue
        try:
            key = name.strip().lower()
            if key not in search_cache:
                search_cache[key] = search_brand(session, name)
                requests_made += 1
                time.sleep(DELAY_SECONDS)
            results = search_cache[key]

            best = pick_best_match(name, form, results) if results else None
            if not best:
                reason = "no_search_results" if not results else "no_confident_match"
                skipped += 1
                log.write(f"{mid}\t{name}\t{reason}\n")
                out.write(json.dumps({"medicine_id": mid, "name": name,
                                      "matched": False, "reason": reason}) + "\n")
                out.flush()
                continue

            reg = best["id"]
            if reg not in detail_cache:
                html = fetch_detail(session, reg)
                requests_made += 1
                time.sleep(DELAY_SECONDS)
                detail_cache[reg] = {
                    "drap_company": extract_field(html, "Company Name"),
                    "drap_dosage_form": extract_field(html, "Dosage Form"),
                    "drap_registration_status": extract_field(html, "Registration Status"),
                    "composition_raw": extract_composition(html),
                    "gtins": extract_gtins(html),
                }
            rec = {"medicine_id": mid, "name": name, "our_company": row.get("company", ""),
                   "our_dosage_form": form, "matched": True,
                   "drap_reg_no": reg, "drap_product_name": best["text"].strip(),
                   **detail_cache[reg]}
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            out.flush()
            matched += 1

        except Exception as e:
            errors += 1
            log.write(f"{mid}\t{name}\tERROR: {e}\n")
            log.flush()
            time.sleep(DELAY_SECONDS * 2)
            continue

        if i % 50 == 0 or i == total:
            print(f"  [{i}/{total}] matched={matched} skipped={skipped} "
                  f"errors={errors} requests={requests_made}")

    out.close(); log.close()
    print(f"\nDone. matched={matched} skipped={skipped} errors={errors}")
    print(f"DRAP requests made: {requests_made}")
    print(f"Results: {OUTPUT_FILE}   Issues: {LOG_FILE}")


if __name__ == "__main__":
    main()

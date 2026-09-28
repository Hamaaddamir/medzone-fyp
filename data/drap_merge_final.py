"""
MedZone — DRAP Merge Script
===========================
Run AFTER drap_harvest_final.py has finished.

    python drap_merge_final.py

Reads   : drap_results.jsonl  (from the harvest)
          salt_dictionary.json
Writes  : drap_enrichment.json  — high-confidence matches, safe to apply
          drap_review.csv       — medium-confidence, a human should glance at these
          drap_merge_report.txt — the numbers

HOW A MATCH IS GRADED
---------------------
Every harvested match is re-checked with two independent signals:

  1. Dosage form agrees   — our "Tablet" vs DRAP "Film-coated tablet"
  2. Manufacturer agrees  — our "GlaxoSmithKline" vs DRAP "GlaxoSmithKline Pakistan Limited"

  HIGH   = both agree              -> applied automatically
  MEDIUM = form agrees, maker unclear (e.g. abbreviations like "GSK")
                                   -> written to drap_review.csv, NOT applied
  LOW    = dosage form disagrees   -> rejected (probably a different product)

Nothing below HIGH ever reaches the catalogue without a human looking at it.
"""

import csv
import html
import json
import re
from collections import Counter

RESULTS = "drap_results.jsonl"
SALT_DICT = "salt_dictionary.json"

# NOTE: order matters - the first match wins, so put specific words first.
# 'injection'/'injectable'/'infusion' are checked before 'powder' or 'solution',
# because DRAP writes things like "Powder for solution for injection".
FORM_MAP = {
    'Injection': ['injection', 'injectable', 'inj ', ' inj', 'infusion', 'vial',
                  'ampoule', 'ampule', 'parenteral', 'i/v', 'iv drip'],
    'Inhalation': ['inhal', 'aerosol', 'spray', 'nebul', 'respule', 'rotacap', 'puff'],
    'Drops': ['drop'],
    'Suppository': ['suppositor', 'pessary'],
    'Topical': ['cream', 'ointment', 'gel', 'lotion', 'paste', 'topical',
                'external', 'shampoo', 'soap', 'scalp'],
    'Capsule': ['capsule', 'cap.', 'softgel', 'soft gel'],
    'Tablet': ['tablet', 'caplet', 'tab.', 'dispersible', 'chewable',
               'film-coated', 'film coated', 'sugar-coated', 'lozenge'],
    'Sachet': ['sachet', 'granule', 'effervescent'],
    'Syrup': ['syrup', 'suspension', 'solution', 'elixir', 'liquid', 'linctus',
              'oral powder', 'dry powder for suspension', 'emulsion', 'oral'],
    'Powder': ['powder'],
}

# Pairs that are the SAME physical thing described differently, or where our
# own label was only a guess. Our source data defaulted anything it could not
# identify to "Tablet", so a DRAP Capsule/Sachet/Syrup simply corrects us.
FORM_EQUIVALENT = {
    ('Tablet', 'Capsule'), ('Capsule', 'Tablet'),
    ('Tablet', 'Sachet'), ('Tablet', 'Powder'),
    ('Sachet', 'Powder'), ('Powder', 'Sachet'),
    ('Sachet', 'Syrup'), ('Syrup', 'Sachet'),
    ('Syrup', 'Powder'), ('Powder', 'Syrup'),
    ('Injection', 'Powder'), ('Powder', 'Injection'),
    ('Drops', 'Syrup'), ('Syrup', 'Drops'),
}

COMPANY_NOISE = {'pakistan', 'limited', 'ltd', 'pvt', 'private', 'pharmaceuticals',
                 'pharmaceutical', 'pharma', 'laboratories', 'laboratory', 'labs',
                 'lab', 'industries', 'international', 'co', 'company', 'the', 'and', 'pk'}

# salt-form words stripped only for a SECOND-tier comparison
SALT_FORMS = {'sodium', 'potassium', 'hydrochloride', 'hcl', 'trihydrate', 'dihydrate',
              'monohydrate', 'maleate', 'sulphate', 'sulfate', 'phosphate', 'citrate',
              'besylate', 'besilate', 'mesylate', 'succinate', 'tartrate', 'fumarate',
              'acetate', 'bromide', 'hyclate', 'axetil', 'calcium', 'disodium', 'anhydrous'}


def clean_text(v):
    """DRAP returns HTML-escaped text, e.g. Wilson&#039;s -> Wilson's."""
    if v is None:
        return None
    return re.sub(r'\s+', ' ', html.unescape(str(v))).strip()


def form_of(text):
    t = str(text or '').lower()
    for form, words in FORM_MAP.items():
        if any(w in t for w in words):
            return form
    return ''


def company_tokens(s):
    toks = re.sub(r'[^a-z0-9 ]+', ' ', str(s or '').lower()).split()
    return {t for t in toks if t not in COMPANY_NOISE and len(t) > 2}


def _squash(s):
    """Letters only, lowercase - so 'Pharma Wise' and 'Pharmawise' become equal."""
    return re.sub(r'[^a-z]', '', str(s or '').lower())


def _edit_distance(a, b):
    if a == b:
        return 0
    if abs(len(a) - len(b)) > 2:
        return 99
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


# DRAP placeholder values that carry no information
COMPANY_JUNK = {'test', 'test1', 'test2', 'test3', 'na', 'n/a', 'none', 'null', '-'}


def companies_agree(ours, drap):
    """True only when both names clearly refer to the same company.

    Handles: spacing ("Pharma Wise" = "Pharmawise"), abbreviations
    ("GlaxoSmithKline" = "GSK Pakistan"), and small spelling differences
    ("Tabroos" = "Tabros", "Werick" = "Werrick"). Returns False for a
    genuinely different company, and for DRAP placeholders like "test3".
    """
    if str(drap or '').strip().lower() in COMPANY_JUNK:
        return False

    a, b = company_tokens(ours), company_tokens(drap)

    # Abbreviation / punctuation check runs FIRST, because a name like
    # "P.D.H Pharmaceuticals (Pvt) Ltd" has no distinctive tokens at all
    # once noise words are removed - yet "PDH" clearly matches it.
    qa, qb = _squash(ours), _squash(drap)
    if qa and qb:
        if 2 <= len(qa) <= 5 and qb.startswith(qa):
            return True
        if 2 <= len(qb) <= 5 and qa.startswith(qb):
            return True

    if not a or not b:
        return False
    if a & b:
        return True

    # whole name with spacing removed (drap: distinctive words only, so
    # "GSK Pakistan Limited" squashes to "gsk", not "gskpakistanlimited")
    sa, sb = _squash(ours), _squash(' '.join(sorted(b)))
    if sa and sb:
        if sa in sb or sb in sa:
            return True

    # Abbreviation on either side: "KPL" vs "Karachi Pharmaceutical Laboratories",
    # "GlaxoSmithKline" vs "GSK Pakistan", "PDH" vs "P.D.H Pharmaceuticals".
    # An abbreviation is a short all-letters string; compare it to the leading
    # letters of the other name's words, IN ORDER (not sorted).
    def word_initials(raw):
        toks = re.sub(r'[^a-zA-Z ]', ' ', str(raw or '')).split()
        return ''.join(t[0].lower() for t in toks)

    def caps_only(raw):
        return ''.join(c for c in str(raw or '') if c.isupper()).lower()

    # squashed-letters equality catches "PDH" vs "P.D.H"
    if sa and sb and 2 <= min(len(sa), len(sb)) <= 6 and sa == sb:
        return True
    # an abbreviation may equal the leading letters of the other raw name
    # once punctuation is removed: "PDH" vs "P.D.H Pharmaceuticals"
    for short, other in ((sa, drap), (_squash(drap), ours)):
        if 2 <= len(short) <= 5 and _squash(other).startswith(short):
            return True

    for short, long_raw in ((sa, drap), (sb, ours)):
        if 2 <= len(short) <= 5:
            wi = word_initials(long_raw)
            if wi.startswith(short) or short == caps_only(long_raw):
                return True
            # allow the abbreviation to skip filler words: kpl vs "karachi
            # pharmaceutical laboratories" -> initials of meaningful words
            meaningful = [t for t in re.sub(r'[^a-zA-Z ]', ' ', str(long_raw or '')).lower().split()
                          if t not in COMPANY_NOISE]
            if ''.join(t[0] for t in meaningful).startswith(short):
                return True
    # An initials match needs at least TWO capitals to mean anything:
    # "Ipharm" has one capital and must not match "Ipram International".
    co = caps_only(ours)
    if len(co) >= 2 and co == word_initials(drap)[:len(co)]:
        return True

    # Near-identical distinctive word, allowing small spelling differences.
    # Also compare the squashed full names, so "Wns Field" reaches "Wnsfeild".
    def close(x, y):
        n = min(len(x), len(y))
        if n >= 8:
            return _edit_distance(x, y) <= 2
        if n >= 5:
            return _edit_distance(x, y) <= 1
        return False

    if sa and sb and len(sa) >= 7 and len(sb) >= 7 and close(sa, sb):
        return True
    for x in a:
        for y in b:
            if close(x, y):
                return True
            if min(len(x), len(y)) >= 5 and (x.startswith(y) or y.startswith(x)):
                return True
    return False


def parse_ingredients(composition):
    """Composition text -> list of ingredient names (lowercase), strength removed."""
    if not composition:
        return []
    out = []
    for line in composition.split('\n'):
        line = line.strip()
        if not line or line.endswith(':') or 'contains' in line.lower():
            continue
        # prefer the active moiety after "eq to" / "equivalent to"
        m = re.search(r'\b(?:eq\.?|equivalent)\s*(?:to)?\s+(.+)', line, re.I)
        if m:
            line = m.group(1)
        line = re.sub(r'\.{2,}.*$', '', line)                              # "...... 500 mg"
        line = re.sub(r'\d+(\.\d+)?\s*(mg|mcg|µg|g|gm|ml|iu|%|units?)\b.*$', '', line, flags=re.I)
        line = re.sub(r'\b(usp|bp|ph\.?\s*eur|ep|jp)\b', '', line, flags=re.I)
        # "Ceftriaxone As Sodium" / "Cefixime As Trihydrate" -> drop the salt form
        line = re.sub(r'\bas\s+(' + '|'.join(SALT_FORMS) + r')\b', '', line, flags=re.I)
        line = re.sub(r'[^a-zA-Z \-]', ' ', line)
        line = re.sub(r'\s+', ' ', line).strip().lower()
        if line and len(line) > 2:
            out.append(line)
    # dedupe, keep order
    seen, res = set(), []
    for x in out:
        if x not in seen:
            seen.add(x); res.append(x)
    return res


def strip_forms(name):
    return ' '.join(t for t in name.split() if t not in SALT_FORMS)


def build_dictionary_index(salts):
    exact, loose = {}, {}
    for s in salts:
        names = [s['saltName']] + s.get('aliases', [])
        for n in names:
            parts = sorted(p.strip().lower() for p in n.split('+'))
            exact[' + '.join(parts)] = s['saltName']
            loose[' + '.join(sorted(strip_forms(p) for p in parts))] = s['saltName']
    return exact, loose


def match_dictionary(ingredients, exact, loose):
    if not ingredients:
        return None
    key = ' + '.join(sorted(ingredients))
    if key in exact:
        return exact[key]
    lkey = ' + '.join(sorted(strip_forms(i) for i in ingredients))
    return loose.get(lkey)


def title(ingredients):
    return ' + '.join(' '.join(w.capitalize() for w in i.split()) for i in ingredients)


def main():
    salts = json.load(open(SALT_DICT, encoding='utf-8'))
    exact, loose = build_dictionary_index(salts)

    rows = [json.loads(l) for l in open(RESULTS, encoding='utf-8') if l.strip()]
    stats = Counter()
    enrich, review, rejected = [], [], []

    for r in rows:
        stats['total'] += 1
        if not r.get('matched'):
            stats['not_found_in_drap'] += 1
            continue

        for k in ('drap_company', 'drap_product_name', 'composition_raw',
                  'drap_dosage_form', 'our_company', 'name'):
            if k in r:
                r[k] = clean_text(r[k])
        ingredients = parse_ingredients(r.get('composition_raw'))
        if not ingredients:
            stats['no_composition'] += 1
            continue

        ours = r.get('our_dosage_form')
        theirs = form_of(r.get('drap_dosage_form')) or form_of(r.get('drap_product_name'))
        if theirs and theirs == ours:
            form_ok, form_note = True, 'exact'
        elif theirs and (ours, theirs) in FORM_EQUIVALENT:
            form_ok, form_note = True, f'corrected:{ours}->{theirs}'
        elif not theirs:
            form_ok, form_note = True, 'drap_form_blank'
        else:
            form_ok, form_note = False, f'conflict:{ours}vs{theirs}'
        maker_ok = companies_agree(r.get('our_company'), r.get('drap_company'))
        dict_salt = match_dictionary(ingredients, exact, loose)

        record = {
            'externalId': r['medicine_id'],
            'name': r['name'],
            'genericName': dict_salt or title(ingredients),
            'inSaltDictionary': bool(dict_salt),
            'drapRegNo': r.get('drap_reg_no'),
            'drapProductName': r.get('drap_product_name'),
            'drapCompany': r.get('drap_company'),
            'drapRegistrationStatus': r.get('drap_registration_status'),
            'compositionRaw': r.get('composition_raw'),
            'gtins': r.get('gtins', []),
            'drapDosageForm': theirs or None,
            'formNote': form_note,
        }

        if not form_ok:
            stats['rejected_form_conflict'] += 1
            rejected.append({**record, 'reason': form_note, 'ourCompany': r.get('our_company'),
                             'ourDosageForm': ours})
            continue
        if form_note.startswith('corrected'):
            stats['form_corrected_by_drap'] += 1
        if maker_ok:
            record['drapConfidence'] = 'high'
            enrich.append(record)
            stats['high'] += 1
            if dict_salt:
                stats['high_with_description'] += 1
        else:
            record['drapConfidence'] = 'medium'
            record['ourCompany'] = r.get('our_company')
            review.append(record)
            stats['medium_review'] += 1

    json.dump(enrich, open('drap_enrichment.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    with open('drap_review.csv', 'w', newline='', encoding='utf-8') as f:
        cols = ['externalId', 'name', 'ourCompany', 'drapCompany', 'drapProductName',
                'genericName', 'compositionRaw', 'drapRegNo']
        w = csv.DictWriter(f, fieldnames=cols, extrasaction='ignore')
        w.writeheader()
        for rec in review:
            w.writerow(rec)

    with open('drap_rejected.csv','w',newline='',encoding='utf-8') as f:
        cols=['externalId','name','ourCompany','ourDosageForm','drapDosageForm',
              'drapProductName','genericName','reason','drapRegNo']
        w=csv.DictWriter(f,fieldnames=cols,extrasaction='ignore'); w.writeheader()
        for rec in rejected: w.writerow(rec)

    lines = [
        f"Harvested rows              : {stats['total']}",
        f"  not found in DRAP          : {stats['not_found_in_drap']}",
        f"  found but no composition   : {stats['no_composition']}",
        f"  rejected (real form conflict, -> drap_rejected.csv): {stats['rejected_form_conflict']}",
        f"  dosage form corrected by DRAP : {stats['form_corrected_by_drap']}",
        f"  MEDIUM -> drap_review.csv  : {stats['medium_review']}",
        f"  HIGH   -> drap_enrichment  : {stats['high']}",
        f"     of which get full description (salt in dictionary): {stats['high_with_description']}",
    ]
    open('drap_merge_report.txt', 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()

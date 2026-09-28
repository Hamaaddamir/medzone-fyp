/**
 * Master catalogue category (44 values) → Medicine.category enum (9 values).
 *
 * `Medicine.category` is a required enum the customer storefront filters on,
 * and the catalogue's vocabulary barely overlaps it — only "Diabetes" and
 * "Respiratory" match verbatim, and "Antibiotic" is not "Antibiotics". Copying
 * a catalogue row straight in would throw a ValidationError, so it is
 * translated here on the way into a pharmacy's inventory.
 *
 * The catalogue's own value is kept verbatim on `Medicine.catalogueCategory`,
 * so nothing is lost — this is a display/browse bucket, not a clinical claim.
 *
 * Deliberately conservative: anti-infectives that are not antibacterial
 * (antifungal, antiviral, antimalarial, antiparasitic) fall to "Other" rather
 * than being filed under "Antibiotics", because a customer browsing
 * "Antibiotics" would not expect an antimalarial to appear there.
 */
const CATEGORY_MAP = {
    // → Antibiotics (antibacterial only)
    'Antibiotic': 'Antibiotics',
    'Antibiotic / Antiprotozoal': 'Antibiotics',

    // → Pain Relief
    'Painkiller / Anti-inflammatory': 'Pain Relief',
    'Painkiller / Antipyretic': 'Pain Relief',
    'Painkiller / Antiplatelet': 'Pain Relief',
    'Neuro / Migraine': 'Pain Relief',
    'Musculoskeletal': 'Pain Relief',
    'Musculoskeletal / Gout': 'Pain Relief',

    // → Vitamins
    'Vitamin / Supplement': 'Vitamins',

    // → Diabetes
    'Diabetes': 'Diabetes',

    // → Heart
    'Cardiac': 'Heart',
    'Cardiac / Blood Pressure': 'Heart',
    'Cardiac / Lipid Lowering': 'Heart',
    'Cardiac / Anticoagulant': 'Heart',
    'Cardiac / Antiplatelet': 'Heart',
    'Cardiac / Diuretic': 'Heart',

    // → Respiratory
    'Respiratory': 'Respiratory',
    'Respiratory / Allergy': 'Respiratory',
    'Respiratory / Cough': 'Respiratory',

    // → Digestive
    'Gastro / Antacid': 'Digestive',
    'Gastro / Laxative': 'Digestive',
    'Gastro / Rehydration': 'Digestive',
    'Gastro / Antiemetic': 'Digestive',
    'Gastro / Antispasmodic': 'Digestive',
    'Gastro / Antidiarrhoeal': 'Digestive',
    'Hepatology': 'Digestive',

    // → Skin Care (added alongside the keyword categoriser below — the
    // customer storefront already had a "Skin Care" tab that could never
    // match anything, since no catalogue category used to map to it).
    'Topical / Dermatology': 'Skin Care',

    // → Other: everything the enum has no bucket for.
    // Unclassified, Eye / ENT, Antifungal, Antimalarial, Antiviral,
    // Antiparasitic, Neuro / Psychiatric, Neuro / Anticonvulsant, Hormonal,
    // Hormonal / Steroid, Hormonal / Thyroid, Controlled / Narcotic,
    // Immunological, Vaccine, Oncology, Anaesthetic, Urology.
};

// The enum on Medicine.category. Kept here so mapToMedicineCategory can never
// return a value the schema would reject.
//
// 'Skin Care' added for the keyword categoriser below — the only one of the
// three category names in the "Fix Bulk Import categorisation" brief with no
// existing bucket at all. The other two didn't need a new value: "Cardiac"
// already exists as "Heart" (the customer-side tab was just mislabelled —
// fixed in medzone-fyp/src/pages/medzone/medicines.jsx), and "Emergency" is
// deliberately NOT added here — Medicine already has a separate `isEmergency`
// flag and its own dedicated storefront page, and a SECOND, unrelated
// "Emergency" category value would collide with that concept rather than
// extend it. Rehydration-type items (ORS, Electral) go to 'First Aid'
// instead — see CATEGORY_KEYWORDS below.
const MEDICINE_CATEGORIES = [
    'Pain Relief',
    'Antibiotics',
    'Vitamins',
    'First Aid',
    'Diabetes',
    'Heart',
    'Digestive',
    'Respiratory',
    'Skin Care',
    'Other',
];

/**
 * Keyword categoriser for medicines with NO catalogue match — a custom bulk-
 * import row has no MasterMedicine category to translate (mapToMedicineCategory
 * above), so it always fell to 'Other' by default. This runs a brand name
 * against a curated keyword list instead.
 *
 * Order matters: checked top to bottom, first match wins. "flagyl" appears
 * in the brief's own Antibiotics list AND its Digestive list (metronidazole
 * is genuinely both an antiprotozoal/antibiotic and a GI drug) — Antibiotics
 * is checked first, so a Flagyl-named row lands there, matching how the
 * catalogue's own "Antibiotic / Antiprotozoal" mapping above already treats
 * the same drug class.
 *
 * Substring match, not whole-word: real import data concatenates strength
 * onto the name with no space ("Brufen400", "Cataflam50mg"), so `name`
 * `.includes(keyword)` is what actually catches those, not a word-boundary
 * regex.
 */
const CATEGORY_KEYWORDS = [
    ['Pain Relief', ['panadol', 'brufen', 'disprin', 'voltaren', 'aspirin', 'ponstan', 'cataflam']],
    ['Antibiotics', ['augmentin', 'amoxil', 'flagyl', 'cefspan', 'suprax', 'zithromax', 'klaricid', 'keflex']],
    ['Vitamins', ['surbex', 'sangobion', 'neurobion', 'calcium', 'folic', 'vitamin', 'zincovit']],
    ['Diabetes', ['metformin', 'glucophage', 'amaryl', 'insulin', 'januvia']],
    ['Heart', ['amlodipine', 'atorvastatin', 'losartan', 'concor', 'loprin', 'lipitor']],
    ['Respiratory', ['ventolin', 'budecort', 'zyrtec', 'cetirizine', 'loratadine']],
    ['Digestive', ['motilium', 'imodium', 'gaviscon', 'eno', 'losec', 'risek', 'buscopan']],
    ['Skin Care', ['dettol', 'betadine', 'polyfax', 'iodex']],
    // 'Emergency' in the brief — no such enum value; see the note above.
    ['First Aid', ['ors', 'electral']],
];

/**
 * A medicine name -> a schema-valid category, or null when nothing in the
 * list matched (still 'Other', but distinctly "we looked and found nothing"
 * rather than "never checked" — callers can tell the two apart if they want to).
 */
export const categorizeByKeyword = (name) => {
    const lower = String(name || '').toLowerCase();
    if (!lower) return null;
    for (const [category, keywords] of CATEGORY_KEYWORDS) {
        if (keywords.some((kw) => lower.includes(kw))) return category;
    }
    return null;
};

/**
 * Translate a catalogue category to a valid Medicine.category value.
 * Anything unmapped, empty or unrecognised becomes 'Other' — the pharmacist is
 * prompted to confirm the category anyway on any row flagged needsReview.
 */
export const mapToMedicineCategory = (catalogueCategory) => {
    if (typeof catalogueCategory !== 'string') return 'Other';
    return CATEGORY_MAP[catalogueCategory.trim()] || 'Other';
};

export { CATEGORY_MAP, MEDICINE_CATEGORIES };

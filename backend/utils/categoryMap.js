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

    // → Other: everything the 9-value enum has no bucket for.
    // Unclassified, Eye / ENT, Topical / Dermatology, Antifungal, Antimalarial,
    // Antiviral, Antiparasitic, Neuro / Psychiatric, Neuro / Anticonvulsant,
    // Hormonal, Hormonal / Steroid, Hormonal / Thyroid, Controlled / Narcotic,
    // Immunological, Vaccine, Oncology, Anaesthetic, Urology.
};

// The enum on Medicine.category. Kept here so mapToMedicineCategory can never
// return a value the schema would reject.
const MEDICINE_CATEGORIES = [
    'Pain Relief',
    'Antibiotics',
    'Vitamins',
    'First Aid',
    'Diabetes',
    'Heart',
    'Digestive',
    'Respiratory',
    'Other',
];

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

/**
 * Frontend mirror of backend/utils/categoryMap.js — used only to PREFILL the
 * category dropdown with a sensible guess when a catalogue row needs review.
 * The backend re-validates independently and is the actual authority; getting
 * this list slightly out of sync would only cost a pharmacist one extra click
 * to correct the dropdown, never an unsafe write.
 */
export const MEDICINE_CATEGORIES = [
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

const CATEGORY_MAP = {
  'Antibiotic': 'Antibiotics',
  'Antibiotic / Antiprotozoal': 'Antibiotics',
  'Painkiller / Anti-inflammatory': 'Pain Relief',
  'Painkiller / Antipyretic': 'Pain Relief',
  'Painkiller / Antiplatelet': 'Pain Relief',
  'Neuro / Migraine': 'Pain Relief',
  'Musculoskeletal': 'Pain Relief',
  'Musculoskeletal / Gout': 'Pain Relief',
  'Vitamin / Supplement': 'Vitamins',
  'Diabetes': 'Diabetes',
  'Cardiac': 'Heart',
  'Cardiac / Blood Pressure': 'Heart',
  'Cardiac / Lipid Lowering': 'Heart',
  'Cardiac / Anticoagulant': 'Heart',
  'Cardiac / Antiplatelet': 'Heart',
  'Cardiac / Diuretic': 'Heart',
  'Respiratory': 'Respiratory',
  'Respiratory / Allergy': 'Respiratory',
  'Respiratory / Cough': 'Respiratory',
  'Gastro / Antacid': 'Digestive',
  'Gastro / Laxative': 'Digestive',
  'Gastro / Rehydration': 'Digestive',
  'Gastro / Antiemetic': 'Digestive',
  'Gastro / Antispasmodic': 'Digestive',
  'Gastro / Antidiarrhoeal': 'Digestive',
  'Hepatology': 'Digestive',
  'Topical / Dermatology': 'Skin Care',
};

export const mapToMedicineCategory = (catalogueCategory) => {
  if (typeof catalogueCategory !== 'string') return 'Other';
  return CATEGORY_MAP[catalogueCategory.trim()] || 'Other';
};

// The 44 raw catalogue category values, for the search filter dropdown —
// deliberately not the 9-value enum above, since filtering the catalogue
// itself should use its own vocabulary.
export const CATALOGUE_CATEGORIES = [
  'Unclassified',
  'Antibiotic',
  'Antibiotic / Antiprotozoal',
  'Painkiller / Anti-inflammatory',
  'Painkiller / Antipyretic',
  'Painkiller / Antiplatelet',
  'Eye / ENT',
  'Topical / Dermatology',
  'Diabetes',
  'Cardiac / Blood Pressure',
  'Cardiac',
  'Cardiac / Lipid Lowering',
  'Cardiac / Anticoagulant',
  'Cardiac / Antiplatelet',
  'Cardiac / Diuretic',
  'Respiratory',
  'Respiratory / Allergy',
  'Respiratory / Cough',
  'Vitamin / Supplement',
  'Antifungal',
  'Antimalarial',
  'Antiviral',
  'Antiparasitic',
  'Neuro / Psychiatric',
  'Neuro / Anticonvulsant',
  'Neuro / Migraine',
  'Gastro / Antacid',
  'Gastro / Laxative',
  'Gastro / Rehydration',
  'Gastro / Antiemetic',
  'Gastro / Antispasmodic',
  'Gastro / Antidiarrhoeal',
  'Hormonal / Steroid',
  'Hormonal',
  'Hormonal / Thyroid',
  'Controlled / Narcotic',
  'Immunological',
  'Vaccine',
  'Oncology',
  'Hepatology',
  'Anaesthetic',
  'Urology',
  'Musculoskeletal',
  'Musculoskeletal / Gout',
];

export const DOSAGE_FORMS = [
  'Tablet',
  'Injection',
  'Syrup',
  'Drops',
  'Topical',
  'Sachet',
  'Capsule',
  'Inhalation',
  'Suppository',
  'Patch',
];

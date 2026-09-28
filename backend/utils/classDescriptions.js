/**
 * Class-level fallback information, for medicines with no exact salt match.
 *
 * Coverage, measured against the 10,001 active catalogue records:
 *   33.2%  generic name matches the salt dictionary  -> full, verified entry
 *   13.9%  generic name set but not in the dictionary
 *   37.8%  no generic name but a drugClass           <- this file
 *   15.1%  neither                                    -> nothing to say
 *
 * Only the ten largest classes are covered, which is about 2,600 of the 3,777
 * rows in that third group. The tail is 66 more classes of a few dozen rows
 * each and is deliberately left alone: a wrong general statement about a drug
 * class is worse than no statement.
 *
 * What comes out of here is NOT a salt description and must never be shown as
 * one. It carries `infoSource: 'class-level'` so the customer page can mark it
 * as general rather than verified, and it deliberately has no uses, side
 * effects, pregnancy warning or warnings list — those are drug-specific, and
 * inventing them per class would be exactly the fabrication this avoids.
 */

// Keyed on the catalogue's own drugClass string, matched case-insensitively.
// The purpose is the sentence fragment that follows "typically used for".
const CLASS_PURPOSE = {
    'cephalosporin antibiotic': 'bacterial infections',
    'nsaid': 'pain, swelling and fever',
    'analgesic': 'relieving pain',
    'paracetamol-type analgesic': 'pain and fever',
    'fluoroquinolone antibiotic': 'bacterial infections',
    'topical preparation': 'conditions affecting the skin',
    'azole antifungal': 'fungal infections',
    'gabapentinoid': 'nerve pain and certain seizure conditions',
    'leukotriene antagonist': 'asthma and allergy symptoms',
    'bronchodilator': 'opening the airways in asthma and other breathing conditions',
};

/**
 * @param {string} medicineName brand name, used to open the sentence
 * @param {string} drugClass    the catalogue's drugClass value
 * @returns {object|null} class-level info, or null when the class is not covered
 */
export function classInfo(medicineName, drugClass) {
    const key = String(drugClass || '').trim().toLowerCase();
    if (!key) return null;

    const purpose = CLASS_PURPOSE[key];
    if (!purpose) return null;

    const brand = String(medicineName || '').trim();
    const subject = brand ? `${brand} belongs` : 'This medicine belongs';
    const className = String(drugClass).trim();

    return {
        saltName: null,
        drugClass: className,
        description: `${subject} to the ${className} class, typically used for ${purpose}. `
            + 'Ask your pharmacist for details specific to this medicine.',
        uses: [],
        sideEffects: [],
        pregnancyWarning: '',
        warnings: [],
        requiresPrescription: false,
        isControlled: false,
        infoSource: 'class-level',
    };
}

/** The classes this file can speak for — used by tests and by reporting. */
export const COVERED_CLASSES = Object.keys(CLASS_PURPOSE);

export default classInfo;

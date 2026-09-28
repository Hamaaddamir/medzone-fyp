import SaltDictionary from '../models/SaltDictionary.js';

/**
 * Find the salt dictionary entry for a medicine's generic name.
 *
 * Matches saltName first, then aliases, both case-insensitive. The order
 * matters: "levocetirizine" is listed as an alias of Cetirizine AND is the
 * saltName of its own entry, so an alias-first search could hand back the
 * wrong medicine's information.
 *
 * Whitespace is normalised before matching, including around "+", so
 * "Amoxicillin+Clavulanic Acid" and "amoxicillin  +  clavulanic acid" both
 * find "Amoxicillin + Clavulanic Acid". The match is otherwise exact — a
 * partial match would attach one drug's pregnancy warning to another.
 *
 * @param {string} genericName
 * @returns {Promise<object|null>} the lean entry, or null when nothing matches
 */
const normalise = (value) =>
    String(value || '')
        .replace(/\s*\+\s*/g, ' + ')
        .replace(/\s+/g, ' ')
        .trim();

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "a + b" matches "a + b", "a+b" and "a  +  b" as stored.
const exactPattern = (name) =>
    new RegExp(`^\\s*${escapeRegex(name).replace(/ \\\+ /g, '\\s*\\+\\s*').replace(/ /g, '\\s+')}\\s*$`, 'i');

export async function lookupSalt(genericName) {
    const name = normalise(genericName);
    if (!name || name.length > 200) return null;

    const pattern = exactPattern(name);
    const bySalt = await SaltDictionary.findOne({ saltName: pattern }).lean();
    if (bySalt) return bySalt;

    return SaltDictionary.findOne({ aliases: pattern }).lean();
}

/** "{Brand} {template}" — the template is written to follow a name. */
export function composeDescription(medicineName, salt) {
    if (!salt?.descriptionTemplate) return '';
    const brand = String(medicineName || '').trim() || salt.saltName;
    return `${brand} ${salt.descriptionTemplate}`.trim();
}

/** The fields the storefront and the manager's reference panel display. */
export function toSaltInfo(medicineName, salt) {
    if (!salt) return null;
    return {
        saltName: salt.saltName,
        drugClass: salt.drugClass,
        description: composeDescription(medicineName, salt),
        uses: salt.uses || [],
        sideEffects: salt.sideEffects || [],
        pregnancyWarning: salt.pregnancyWarning || '',
        warnings: salt.warnings || [],
        requiresPrescription: !!salt.requiresPrescription,
        isControlled: !!salt.isControlled,
        // Distinguishes a verified dictionary entry from the class-level
        // fallback in utils/classDescriptions.js. The customer page labels
        // the two differently and must never confuse them.
        infoSource: 'salt-exact',
    };
}

/**
 * The whole dictionary, pre-indexed for repeated in-memory lookups —
 * for a caller resolving many generic names in one pass (bulk import) where
 * a DB round trip per name would dominate the whole operation's latency.
 * The dictionary is small by design (a fixed, curated set of salts), so
 * holding it all in memory for the duration of one request is the point,
 * not a concern.
 */
export async function loadSaltIndex() {
    const all = await SaltDictionary.find({}).lean();
    const bySaltName = new Map();
    const byAlias = new Map();
    for (const entry of all) {
        bySaltName.set(normalise(entry.saltName).toLowerCase(), entry);
        for (const alias of entry.aliases || []) {
            byAlias.set(normalise(alias).toLowerCase(), entry);
        }
    }
    return { bySaltName, byAlias };
}

/** Same match semantics as lookupSalt() — saltName first, then aliases,
 * case-insensitive, whitespace/"+"-normalised — against a pre-loaded index
 * instead of a query. */
export function lookupSaltFromIndex(index, genericName) {
    const name = normalise(genericName).toLowerCase();
    if (!name || name.length > 200) return null;
    return index.bySaltName.get(name) || index.byAlias.get(name) || null;
}

export default lookupSalt;

import { distance as levenshtein } from 'fastest-levenshtein';
import MasterMedicine from '../models/MasterMedicine.js';

/**
 * Three-tier matching against the MasterMedicine catalogue (Batch G1).
 *
 * The two normalisation levels are deliberately different depths:
 *
 *   simpleKey  — case/space only. Used for the EXACT tier, which is the
 *                only tier allowed to import silently, so it must mean
 *                "this is unambiguously the same string", not "probably
 *                the same medicine".
 *
 *   normalize  — strips strength/dosage numbers (500mg, 5ml, ...) AND the
 *                common dosage-FORM word that follows them (Tablet, Syrup,
 *                ...). Stripping the form word is what makes
 *                "PANADOL-500MG" and "Panadol 500mg Tablet" collapse to the
 *                same key ("panadol") — without it they normalise to
 *                different strings and the worked example in the brief
 *                would not match. It is also exactly why "Panadol CF" does
 *                NOT collapse onto "Panadol": "CF" is not a strength token
 *                or a dosage-form word, so it survives normalisation and
 *                keeps the two names apart.
 *
 * Both the normalized and fuzzy tiers always route to review — never
 * silent import — because collapsing away strength/form is inherently lossy
 * (two different strengths of the same brand normalise to the same key).
 */

const STRENGTH_UNIT_RE = /\b\d+(\.\d+)?\s*(mg|ml|mcg|g|kg|iu|%|mg\/ml)\b/gi;
const DOSAGE_FORM_WORDS = [
    'tablets', 'tablet', 'tabs', 'tab', 'capsules', 'capsule', 'caps', 'cap',
    'syrup', 'suspension', 'injection', 'injectable', 'cream', 'ointment',
    'drops', 'drop', 'lotion', 'gel', 'sachet', 'sachets', 'ampoule', 'ampoules',
    'ampule', 'vial', 'vials', 'spray', 'powder', 'solution', 'suppository',
    'suppositories', 'inhaler', 'lozenge', 'lozenges',
];
const DOSAGE_FORM_RE = new RegExp(`\\b(${DOSAGE_FORM_WORDS.join('|')})\\b`, 'gi');
const PUNCTUATION_RE = /[^a-z0-9\s]/gi;
const WHITESPACE_RE = /\s+/g;

export const simpleKey = (name) => String(name || '')
    .toLowerCase()
    .trim()
    .replace(WHITESPACE_RE, ' ');

export const normalize = (name) => String(name || '')
    .toLowerCase()
    .replace(STRENGTH_UNIT_RE, ' ')
    .replace(PUNCTUATION_RE, ' ')
    .replace(DOSAGE_FORM_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();

/**
 * A THIRD, shallower normalisation — case-insensitive, punctuation-stripped,
 * whitespace removed ENTIRELY (not just collapsed), but NOT stripping
 * strength/dosage-form the way normalize() does. Used to decide "is this the
 * same medicine already in this pharmacist's own inventory" (Batch G2/post-G2
 * dedup), where collapsing "Panadol 500mg" onto "Panadol 250mg" would
 * silently merge two genuinely different strengths — exactly the collision
 * normalize() accepts for CATALOGUE matching (where it always routes to
 * review) but that would be silent and wrong here, since this dedup never
 * asks a pharmacist to confirm.
 *
 * Whitespace is removed rather than collapsed because real spreadsheet data
 * is inconsistent about it around a number/unit boundary in exactly the
 * places that matter most: "Voltaren 50mg", "voltaren50mg" and "VOLTAREN 50
 * MG" are the same medicine typed three different ways, and a
 * collapse-only rule (single space kept) treats all three as different
 * strings. The tradeoff is accepted deliberately: a coincidental
 * concatenation collision (two DIFFERENT short names that happen to
 * concatenate to the same letters, e.g. "Vita C" / "Vit AC") is far rarer in
 * practice than the spacing inconsistency this fixes, and it was found by
 * checking real data, not assumed.
 */
export const normalizeForDedup = (name) => String(name || '')
    .toLowerCase()
    .replace(PUNCTUATION_RE, '')
    .replace(WHITESPACE_RE, '')
    .trim();

// ── The catalogue index — built once, reused across every import in this
// process's lifetime. 18,706 rows of {name, searchName-derived key} is a
// few MB at most; rebuilding it per row (or per request) would turn a
// 2,000-row import into 2,000 full-catalogue scans.
let index = null; // { bySimple: Map, byNormalized: Map, byLength: Map<number, string[]> }
let building = null;

async function buildIndex() {
    const docs = await MasterMedicine.find({ isArchived: { $ne: true } })
        .select('_id name')
        .lean();

    const bySimple = new Map();
    const byNormalized = new Map();
    const byLength = new Map();

    for (const doc of docs) {
        const entry = { id: doc._id, name: doc.name };

        const sKey = simpleKey(doc.name);
        if (!bySimple.has(sKey)) bySimple.set(sKey, []);
        bySimple.get(sKey).push(entry);

        const nKey = normalize(doc.name);
        if (!nKey) continue; // a name that normalises to nothing can't match anything usefully
        if (!byNormalized.has(nKey)) byNormalized.set(nKey, []);
        byNormalized.get(nKey).push(entry);

        if (!byLength.has(nKey.length)) byLength.set(nKey.length, []);
        byLength.get(nKey.length).push(nKey);
    }

    return { bySimple, byNormalized, byLength };
}

/** Lazily built on first import, rebuilt on demand — never on a schedule,
 * since the catalogue is admin-seeded and effectively static in production. */
export async function getMatchIndex(forceRebuild = false) {
    if (index && !forceRebuild) return index;
    if (!building || forceRebuild) {
        building = buildIndex().then((built) => { index = built; return built; });
    }
    return building;
}

const FUZZY_MIN_LENGTH = 6;
const FUZZY_MAX_DISTANCE = 2;

/**
 * Matches one import row's raw medicine name against the catalogue index.
 * Returns { matchTier, matchedMasterId, matchScore, matchedName }.
 */
export function matchName(rawName, idx) {
    const sKey = simpleKey(rawName);
    if (sKey) {
        const exact = idx.bySimple.get(sKey);
        if (exact?.length) {
            // Multiple catalogue rows sharing the exact same display name
            // (rare, but the dataset is large) — take the first rather than
            // guess; it is still an exact string match either way.
            const hit = exact[0];
            return { matchTier: 'exact', matchedMasterId: hit.id, matchScore: null, matchedName: hit.name };
        }
    }

    const nKey = normalize(rawName);
    if (!nKey) {
        return { matchTier: 'none', matchedMasterId: null, matchScore: null, matchedName: null };
    }

    const normalized = idx.byNormalized.get(nKey);
    if (normalized?.length) {
        const hit = normalized[0];
        return { matchTier: 'normalized', matchedMasterId: hit.id, matchScore: null, matchedName: hit.name };
    }

    if (nKey.length >= FUZZY_MIN_LENGTH) {
        let best = null;
        for (let len = nKey.length - FUZZY_MAX_DISTANCE; len <= nKey.length + FUZZY_MAX_DISTANCE; len += 1) {
            const candidates = idx.byLength.get(len);
            if (!candidates) continue;
            for (const candidateKey of candidates) {
                const d = levenshtein(nKey, candidateKey);
                if (d <= FUZZY_MAX_DISTANCE && (!best || d < best.distance)) {
                    best = { distance: d, key: candidateKey };
                    if (d === 0) break; // cannot do better than an exact hit here
                }
            }
            if (best?.distance === 0) break;
        }
        if (best) {
            const hit = idx.byNormalized.get(best.key)[0];
            return { matchTier: 'fuzzy', matchedMasterId: hit.id, matchScore: best.distance, matchedName: hit.name };
        }
    }

    return { matchTier: 'none', matchedMasterId: null, matchScore: null, matchedName: null };
}

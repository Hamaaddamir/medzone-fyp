/**
 * Roman Urdu support for the storefront medicine search.
 *
 * A customer typing "bukhar ki dawa" should see the same medicines as one
 * typing "fever". The mapping itself lives in data/roman_urdu_search.json,
 * shared with the chatbot, so a word added there works in both places.
 *
 * Three rules this follows, each learned from a way the obvious version fails:
 *
 * 1. A query is only expanded when it actually reads as Roman Urdu. About 50
 *    of the file's synonym keys are ordinary English words ("cream", "vitamin",
 *    "stress", "infection", "blood pressure"), so expanding on a key match
 *    alone would quietly change English searches: typing "cream" would start
 *    returning every ointment.
 *
 * 2. Phrases are matched BEFORE filler words are stripped. 40 of the keys are
 *    phrases and some contain fillers — "jorron ka dard", "seene mein jalan",
 *    "saans ki takleef". Stripping first would make those unmatchable.
 *
 * 3. Expanded terms match whole words only. Several are short enough to hide
 *    inside unrelated words: "ear" in "clear", "gas" in "gastric", "heat" in
 *    "wheat", "IV" in "relive".
 *
 * The customer's own words are always matched exactly as before. Expansion
 * only ever ADDS matches; it can never remove one.
 *
 * The language word lists below are a port of `detect_language` in
 * ai-backend/knowledge_base.py, and were generated from it rather than
 * retyped. If that detector changes, regenerate these. The markers themselves
 * are derived from the shared JSON at load time, so new vocabulary needs no
 * change here.
 */
import searchData from '../../../data/roman_urdu_search.json';

// Words that actually signal Roman Urdu. The data file's synonym keys
// cannot do this alone: many are ordinary English.
const ROMAN_URDU_FUNCTION_WORDS = new Set([
  'aap', 'aapko', 'abhi', 'apko', 'assalam', 'aur', 'bahut', 'bataein',
  'bataiye', 'batayen', 'bhi', 'bohat', 'chahiye', 'chahta', 'chahti',
  'dawakhana', 'dein', 'dijiye', 'dukaan', 'dukan', 'gaya', 'gayi', 'haan',
  'hai', 'hain', 'hamen', 'hoon', 'hota', 'hoti', 'humein', 'hun', 'hy',
  'jaldi', 'jata', 'jati', 'jee', 'kab', 'kaha', 'kahan', 'kahin', 'kaisa',
  'kaise', 'kaisi', 'kareeb', 'karein', 'karen', 'karna', 'karo', 'karta',
  'karti', 'kaun', 'kaunsi', 'kese', 'kitna', 'kitne', 'kitni', 'konsi',
  'kuch', 'kyon', 'kyu', 'kyun', 'lena', 'leni', 'loon', 'lun', 'milega',
  'milegi', 'milenge', 'milta', 'milti', 'mujhe', 'nahi', 'nahin', 'paas',
  'qareeb', 'raha', 'rahe', 'rahi', 'sakta', 'sakte', 'sakti', 'salam',
  'sasta', 'saste', 'sasti', 'shukriya', 'theek', 'thik', 'wala', 'wale',
  'wali', 'woh', 'yeh', 'zyada',
]);

// Tokens present in the Roman Urdu data that are also English, or are
// product names belonging to neither language. None decides the language.
const ENGLISH_OR_NEUTRAL = new Set([
  'a', 'acidity', 'alergy', 'allergy', 'an', 'anemia', 'antibiotic',
  'antiseptic', 'band', 'bandage', 'best', 'blood', 'bp', 'calcium',
  'chest', 'cholesterol', 'cream', 'dane', 'dard', 'den', 'dengue',
  'depression', 'dettol', 'diabetes', 'do', 'drip', 'energy', 'folic',
  'for', 'fungus', 'gala', 'gas', 'good', 'high', 'infection', 'inhaler',
  'injection', 'iron', 'keel', 'ko', 'lie', 'loose', 'malaria', 'me',
  'medicine', 'mere', 'migraine', 'motion', 'muscle', 'namkol', 'of',
  'ors', 'par', 'period', 'periods', 'pet', 'pip', 'pregnancy', 'pressure',
  'prostate', 'se', 'sill', 'sir', 'stress', 'sugar', 'syrup', 'tablet',
  'tap', 'tb', 'tension', 'the', 'thyroid', 'typhoid', 'ulcer', 'vitamin',
  'vitamins', 'warm',
]);

// Of those, the ones that decide nothing at all in either direction.
const AMBIGUOUS_TOKENS = new Set([
  'band', 'bp', 'dane', 'dard', 'den', 'dettol', 'do', 'gala', 'keel',
  'ko', 'lie', 'me', 'mere', 'namkol', 'ors', 'par', 'pet', 'pip', 'se',
  'sill', 'sir', 'tap', 'tb',
]);

// Ordinary English words that mark a query as English.
const ENGLISH_FUNCTION_WORDS = new Set([
  'a', 'about', 'am', 'an', 'and', 'any', 'are', 'available', 'buy', 'can',
  'cheapest', 'cost', 'could', 'do', 'does', 'find', 'for', 'get', 'has',
  'have', 'hello', 'here', 'hi', 'how', 'i', 'in', 'is', 'it', 'me', 'my',
  'near', 'nearby', 'need', 'of', 'on', 'or', 'order', 'please', 'price',
  'sell', 'should', 'some', 'stock', 'take', 'tell', 'thank', 'thanks',
  'that', 'the', 'there', 'this', 'to', 'use', 'used', 'want', 'what',
  'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you',
  'your',
]);

const SYNONYMS = searchData?.synonyms || {};
const FILLER_WORDS = new Set(searchData?.fillerWords || []);

const tokenise = (text) => String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];

// Built once. Mirrors the Python: every token of every filler word and synonym
// key counts as a marker, minus the ones that are really English.
const URDU_MARKERS = (() => {
  const markers = new Set(ROMAN_URDU_FUNCTION_WORDS);
  FILLER_WORDS.forEach((word) => tokenise(word).forEach((t) => markers.add(t)));
  Object.keys(SYNONYMS).forEach((key) => tokenise(key).forEach((t) => markers.add(t)));
  ENGLISH_OR_NEUTRAL.forEach((w) => markers.delete(w));
  ENGLISH_FUNCTION_WORDS.forEach((w) => markers.delete(w));
  return markers;
})();

const ENGLISH_WORDS = (() => {
  const words = new Set(ENGLISH_OR_NEUTRAL);
  AMBIGUOUS_TOKENS.forEach((w) => words.delete(w));
  return words;
})();

/**
 * 'ur', 'en', or null when the text carries no signal either way — a bare
 * medicine name, a number. Same three answers as the chatbot's detector.
 */
export function detectLanguage(text) {
  const tokens = tokenise(text);
  if (tokens.some((t) => URDU_MARKERS.has(t))) return 'ur';
  if (tokens.some((t) => ENGLISH_FUNCTION_WORDS.has(t) || ENGLISH_WORDS.has(t))) return 'en';
  return null;
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whole-word match, tolerant of the spacing in a multi-word key.
const termPattern = (term) => new RegExp(
  `(?<![a-z0-9])${term.trim().split(/[\s-]+/).filter(Boolean).map(escapeRegex).join('[\\s-]*')}(?![a-z0-9])`,
  'i',
);

// Longest key first, so "sar dard" wins over "sar" and "dard".
const SYNONYM_KEYS = Object.keys(SYNONYMS).sort((a, b) => b.length - a.length);
const KEY_PATTERNS = SYNONYM_KEYS.map((key) => ({
  key,
  pattern: termPattern(key),
  terms: SYNONYMS[key] || [],
}));

const EXPANDED_PATTERNS = new Map();
const patternFor = (term) => {
  if (!EXPANDED_PATTERNS.has(term)) EXPANDED_PATTERNS.set(term, termPattern(term));
  return EXPANDED_PATTERNS.get(term);
};

/**
 * Work out what else a query should match.
 *
 * Returns { expanded, terms, matchedKeys }. `expanded` is false for anything
 * that isn't Roman Urdu or doesn't hit the vocabulary, and the caller should
 * then search exactly as it did before.
 */
export function expandQuery(query) {
  const raw = String(query || '').trim();
  const none = { expanded: false, terms: [], matchedKeys: [] };
  if (!raw) return none;
  if (detectLanguage(raw) !== 'ur') return none;

  // Phrases first: some keys contain filler words ("jorron ka dard"), so
  // stripping fillers up front would make them impossible to match. Each hit
  // is blanked out so a shorter key cannot match the same words again.
  let remaining = raw.toLowerCase();
  const terms = new Set();
  const matchedKeys = [];

  KEY_PATTERNS.forEach(({ key, pattern, terms: mapped }) => {
    if (!key.includes(' ')) return;
    if (pattern.test(remaining)) {
      matchedKeys.push(key);
      mapped.forEach((t) => terms.add(t));
      remaining = remaining.replace(new RegExp(pattern.source, 'gi'), ' ');
    }
  });

  // Then single words, fillers dropped.
  tokenise(remaining)
    .filter((token) => !FILLER_WORDS.has(token))
    .forEach((token) => {
      const mapped = SYNONYMS[token];
      if (mapped) {
        matchedKeys.push(token);
        mapped.forEach((t) => terms.add(t));
      }
    });

  if (terms.size === 0) return none;
  return { expanded: true, terms: [...terms], matchedKeys };
}

/**
 * Does this medicine match any of the expanded terms?
 *
 * `genericName` is searched here but NOT by the plain text filter, on purpose:
 * expansion needs it (most catalogue rows carry the salt only in that field),
 * while adding it to ordinary typed search would change what English queries
 * return, which this change is not meant to do.
 */
export function matchesExpandedTerms(medicine, terms) {
  if (!terms || terms.length === 0) return false;
  const haystack = [
    medicine?.name,
    medicine?.genericName,
    medicine?.category,
    medicine?.description,
  ].filter(Boolean).join(' ');
  if (!haystack) return false;
  return terms.some((term) => patternFor(term).test(haystack));
}

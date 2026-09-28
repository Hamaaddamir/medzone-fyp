/**
 * The first sentence of a description, for the browse-card preview.
 *
 * Splits at a full stop, "!" or "?" followed by a space and a capital letter
 * or digit — not at every "." — so common medicine abbreviations like "e.g.",
 * "i.e.", "approx." and "500 mg." do not cut a preview off mid-thought.
 * Falls back to the whole text (trimmed to `max` characters) when there is no
 * clean boundary.
 */
const ABBREVIATIONS = /(?:\b(?:e\.g|i\.e|etc|approx|vs|dr|mr|mrs|ms|no|mg|ml|tab|caps|inj)\.)$/i;

export function firstSentence(text, max = 160) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const boundary = /[.!?](?=\s+[A-Z0-9])/g;
  let match;
  while ((match = boundary.exec(clean)) !== null) {
    const candidate = clean.slice(0, match.index + 1);
    if (!ABBREVIATIONS.test(candidate)) {
      return candidate.length <= max ? candidate : `${candidate.slice(0, max - 1).trimEnd()}…`;
    }
  }
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export default firstSentence;

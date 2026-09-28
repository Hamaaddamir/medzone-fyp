/**
 * Resolve a brand name typed into Add Medicine to its salt.
 *
 * The pharmacist usually types what is printed on the box — "Calpol", not
 * "Paracetamol". Without a generic name the salt dictionary has nothing to
 * search with, so the description stays empty and the medicine never gets
 * patient information. This maps the brand back to its salt using the same
 * data/salt_to_brands.json the chatbot uses, so a brand added there works in
 * both places.
 *
 * WHOLE-WORD MATCHES ONLY. A substring match has already caused a real false
 * positive in this project: "Fusiderm H" contains "Fusiderm", but the H means
 * it also contains hydrocortisone, so matching loosely would describe only
 * half of what is in the tube. The pattern below is anchored on both sides,
 * and the whole typed name has to be the brand — "Panadol Extra" does not
 * resolve as "Panadol".
 */
import brandData from '../../../data/salt_to_brands.json';

const SALT_TO_BRANDS = brandData?.saltToBrands || {};

const normalise = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/\s*\+\s*/g, ' + ')
    .replace(/[\s-]+/g, ' ')
    .trim();

// brand (normalised) -> salt name. Built once. Where two salts claim the same
// brand the first wins, which keeps the result stable rather than arbitrary.
const BRAND_INDEX = (() => {
  const index = new Map();
  Object.entries(SALT_TO_BRANDS).forEach(([salt, brands]) => {
    (brands || []).forEach((brand) => {
      const key = normalise(brand);
      if (key && !index.has(key)) index.set(key, salt);
    });
  });
  return index;
})();

/**
 * @param {string} medicineName what the pharmacist typed
 * @returns {string|null} the salt name, or null when nothing matches exactly
 */
export function saltForBrand(medicineName) {
  const key = normalise(medicineName);
  if (!key) return null;
  return BRAND_INDEX.get(key) || null;
}

/** Number of brands known, for tests and diagnostics. */
export const BRAND_COUNT = BRAND_INDEX.size;

export default saltForBrand;

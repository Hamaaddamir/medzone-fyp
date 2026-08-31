/**
 * Guards against MongoDB operator injection.
 *
 * Express parses both JSON bodies and bracketed query strings into nested
 * objects, so a field a route expects to be a string can arrive as
 * `{ "$ne": null }` or `{ "$regex": "^admin" }` and be spliced straight into a
 * query as an operator. Two confirmed consequences before this existed:
 *
 *   - POST /auth/signup with `email: { $regex: "^admin" }` answered "User already
 *     exists" for a matching prefix and something else for a non-matching one,
 *     turning the public signup form into an oracle an attacker could
 *     binary-search to recover every registered email address.
 *   - GET /medicines/search?category[$ne]=Vitamins inverted the filter, returning
 *     14 records where the intended query returned 0.
 */

/**
 * Return `value` only if it is genuinely a string; otherwise `undefined`.
 * Use for values that are about to be used as an equality match in a query.
 */
export const asString = (value) => (typeof value === 'string' ? value : undefined);

/**
 * True when every named field is either absent or a string.
 *
 * Lets a route reject an operator object up front with its own 400 rather than
 * letting it reach the database.
 */
export const areStrings = (source, fields) =>
    fields.every((field) => source?.[field] === undefined || typeof source[field] === 'string');

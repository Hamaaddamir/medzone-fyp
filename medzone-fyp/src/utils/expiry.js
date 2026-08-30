// Shared expiry helpers for customer-facing medicine cards.
//
// Medicines with 7 or fewer days left (including already-expired stock) are
// filtered out server-side by `customerExpiryCutoff()` in
// backend/utils/expiryChecker.js, so they never reach these components. The
// "critical" branch below is therefore defensive only.

/**
 * Whole days from today until `expiryDate`, both floored to local midnight so
 * the result is a stable integer rather than a fraction of a day.
 * @returns {number|null} null when the date is missing or unparseable
 */
export const daysUntilExpiry = (expiryDate) => {
    if (!expiryDate) return null;
    const exp = new Date(expiryDate);
    if (isNaN(exp.getTime())) return null;
    exp.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((exp - today) / 86400000);
};

/** "Expires: Aug 15, 2026" */
export const formatExpiry = (expiryDate) => {
    if (!expiryDate) return "";
    const date = new Date(expiryDate);
    if (isNaN(date.getTime())) return "";
    return `Expires: ${date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    })}`;
};

/** Green above 30 days, amber from 8 to 30. */
export const expiryTone = (expiryDate) => {
    const days = daysUntilExpiry(expiryDate);
    if (days === null) return null;
    if (days > 30) return "ok";
    if (days > 7) return "soon";
    return "critical";
};

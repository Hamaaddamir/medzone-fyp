/**
 * The colour convention for a rider's rating: green at 4 and above, amber in the
 * middle, red below 3.
 *
 * A separate module from components/StarRating.jsx on purpose — exporting a helper
 * alongside a component breaks Vite's fast refresh, which the
 * `react-refresh/only-export-components` lint rule flags. The rider profile, the
 * admin rider card badge and the admin modal all import from here, so the three
 * agree instead of each picking their own hex.
 */
export const ratingColor = (rating) => {
    const value = Number(rating) || 0;
    if (value >= 4) return '#059669';
    if (value >= 3) return '#b45309';
    return '#dc2626';
};

/** Below this, with enough reviews behind it, a rider is flagged for review. */
export const LOW_RATING_THRESHOLD = 2.5;

/** Reviews needed before an average is treated as actionable. Mirrors
 *  RATING_WARN_MIN_REVIEWS in backend/utils/riderRating.js — the server is the
 *  authority; this only decides whether to draw the warning styling. */
export const LOW_RATING_MIN_REVIEWS = 5;

/** Whether a rider's rating should be shown as a problem. */
export const isLowRated = (rating, totalReviews) =>
    (Number(totalReviews) || 0) >= LOW_RATING_MIN_REVIEWS
    && (Number(rating) || 0) < LOW_RATING_THRESHOLD;

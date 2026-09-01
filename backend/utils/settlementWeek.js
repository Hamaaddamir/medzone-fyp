/**
 * Rider settlement cycles.
 *
 * Riders collect COD cash on the road and owe it back on a fixed weekly cycle:
 * the working week runs Saturday → Thursday, and the money for that week is
 * settled on the following Friday. Every order is stamped with its cycle id at
 * creation (see the pre-save hook in models/Order.js) and never re-stamped —
 * without that, editing an order later would silently move cash between weeks.
 *
 * Friday itself is the settlement day, not a working day of the cycle it pays
 * out: that cycle's books are being closed, so an order created on a Friday
 * belongs to the UPCOMING Saturday → Thursday cycle. Combined with Sat..Thu
 * walking back to its own Saturday, every calendar day maps to exactly one cycle.
 *
 * All arithmetic is done in Asia/Karachi (UTC+5, no DST) rather than server-local
 * time, so a deployment in UTC produces the same week boundaries as a laptop in
 * Lahore — otherwise an order placed at 2am PKT would land in the previous cycle.
 */

// Pakistan does not observe DST, so a fixed offset is exact rather than an
// approximation. Using Intl here would be heavier and buy nothing.
const KARACHI_OFFSET_MS = 5 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The instant `date` shifted so that its UTC calendar fields read as the
 * Asia/Karachi wall-clock date. Only ever read with the getUTC* accessors.
 */
const toKarachiDayStart = (date) => {
    const shifted = new Date(date.getTime() + KARACHI_OFFSET_MS);
    return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
};

/** 'YYYY-MM-DD' from a UTC-midnight timestamp. */
const formatDate = (timestamp) => new Date(timestamp).toISOString().slice(0, 10);

/**
 * ISO-8601 week-numbering year and week for a UTC-midnight timestamp.
 *
 * Hand-rolled rather than approximated: the ISO year is not always the calendar
 * year, so a cycle starting Saturday 2027-01-02 is week 53 of 2026, and naive
 * `getFullYear() + weekNumber` would label it '2027-W53' — an id that does not
 * exist and that collides with nothing, quietly orphaning that week's ledger.
 */
const isoWeekParts = (timestamp) => {
    // Thursday of the same ISO week determines the ISO year, by definition.
    const date = new Date(timestamp);
    const dayNumber = (date.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    date.setUTCDate(date.getUTCDate() - dayNumber + 3);

    const isoYear = date.getUTCFullYear();
    const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
    const firstDayNumber = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNumber + 3);

    const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
    return { isoYear, week };
};

/**
 * The settlement cycle a date belongs to.
 *
 * @param {Date} date any instant
 * @returns {{ weekStart: string, weekEnd: string, settlementDay: string, settlementWeekId: string }}
 *   weekStart (Saturday), weekEnd (Thursday) and settlementDay (Friday) as
 *   'YYYY-MM-DD', plus the cycle id as '2026-W35'.
 */
export function getSettlementWeek(date) {
    const input = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(input.getTime())) {
        throw new TypeError('getSettlementWeek requires a valid Date');
    }

    const dayStart = toKarachiDayStart(input);
    const weekday = new Date(dayStart).getUTCDay(); // Sun=0 … Sat=6

    // Saturday is 6. Sat..Thu walk back to their own Saturday; Friday (5) is the
    // settlement day of a cycle that is closing, so it walks FORWARD one day into
    // the next cycle.
    const weekStart = weekday === 5
        ? dayStart + DAY_MS
        : dayStart - ((weekday + 1) % 7) * DAY_MS;

    const { isoYear, week } = isoWeekParts(weekStart);

    return {
        weekStart: formatDate(weekStart),
        weekEnd: formatDate(weekStart + 5 * DAY_MS),
        settlementDay: formatDate(weekStart + 6 * DAY_MS),
        settlementWeekId: `${isoYear}-W${String(week).padStart(2, '0')}`,
    };
}

/**
 * Just the cycle id, for stamping an order at creation.
 * @param {Date} date
 * @returns {string} e.g. '2026-W35'
 */
export function getSettlementWeekId(date) {
    return getSettlementWeek(date).settlementWeekId;
}

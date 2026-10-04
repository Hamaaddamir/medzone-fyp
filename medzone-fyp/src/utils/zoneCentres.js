/**
 * Simulated rider positions, one fixed point per delivery zone.
 *
 * Mirrors backend/utils/geo.js's ZONE_CENTRES exactly — the two runtimes can't
 * literally share a module, so this is the frontend's single copy, used by both
 * RiderHome's own map (previously a private local constant) and the admin fleet
 * map's default view, rather than each picking its own citywide fallback.
 */
export const ZONE_CENTRES = {
    DHA: [31.4697, 74.4136],
    Gulberg: [31.5204, 74.3587],
    'Model Town': [31.4805, 74.3239],
    'Johar Town': [31.4697, 74.2728],
    'Bahria Town': [31.3660, 74.1830],
    Cantt: [31.5497, 74.3736],
    'Faisal Town': [31.4818, 74.3050],
    'Wapda Town': [31.4340, 74.2670],
    'Garden Town': [31.5040, 74.3260],
    Township: [31.4430, 74.3000],
    'Iqbal Town': [31.5130, 74.2900],
};

export const DEFAULT_CENTRE = [31.5204, 74.3587]; // Lahore

// The zones a rider can fall back to when they deny location access, in the order
// shown. 'Other' has no centre of its own and uses DEFAULT_CENTRE.
// TODO: make city configurable — currently hardcoded for Lahore
export const RIDER_FALLBACK_ZONES = [
    'DHA', 'Gulberg', 'Model Town', 'Johar Town', 'Bahria Town', 'Wapda Town',
    'Faisal Town', 'Garden Town', 'Township', 'Iqbal Town', 'Cantt', 'Other',
];

export const centreForZone = (zone) => ZONE_CENTRES[zone] || DEFAULT_CENTRE;

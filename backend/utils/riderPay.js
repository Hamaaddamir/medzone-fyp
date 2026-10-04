/**
 * Commercial terms for rider delivery.
 *
 * Every rate the rider system charges or pays lives here, so changing what a
 * delivery is worth is a one-line edit rather than a hunt through route files.
 *
 * The fee is flat per delivery rather than distance-based: orders carry only a
 * text address with no coordinates (see models/Order.js `deliveryAddress`), so
 * there is nothing to measure a distance against without geocoding every order.
 */

// What the customer's delivery is worth, in rupees.
export const DELIVERY_FEE = 100;

// The smallest MEDICINE subtotal a delivery order may have. The delivery fee is
// deliberately not part of the comparison — a Rs 50 basket plus the Rs 100 fee is
// still a Rs 50 order. Pickup orders have no delivery, so no minimum.
export const MIN_DELIVERY_ORDER = 150;
export const minOrderMessage = (min = MIN_DELIVERY_ORDER) =>
    `Minimum order of Rs ${min} required for delivery — delivery fee is extra`;

// The rider keeps 90%; MedZone takes 10% as commission.
export const RIDER_SHARE = 0.9;
export const MEDZONE_SHARE = 0.1;

// A rider may hold this much un-deposited COD cash before COD orders stop being
// assigned to them. Prepaid orders are unaffected — the risk being capped here is
// cash in a pocket, not workload.
export const COD_CAP = 5000;

// How long after clocking out a rider has to deposit the day's COD.
export const DEPOSIT_WINDOW_MIN = 60;

// Escalation offsets past the deposit deadline, in minutes.
export const ESCALATION_DEACTIVATE_MIN = 60;      // deadline + 1h  → account deactivated
export const ESCALATION_FRAUD_FLAG_MIN = 24 * 60; // deadline + 24h → high-severity fraud flag

// Fraud flags that trigger an automatic permanent ban.
export const FRAUD_FLAGS_BEFORE_BAN = 3;

/**
 * Whether a rider sees the customer's full phone number without being granted it.
 *
 * `false` means the number is masked in every rider-facing payload until the
 * customer answers the in-chat share prompt. That is what makes the prompt mean
 * something — while the number was returned unconditionally, asking permission for
 * it was theatre.
 *
 * Set to `true` to restore the old behaviour if masking proves too costly
 * operationally (a rider who cannot find a door currently just calls). The
 * address, the map deep-link and the manager thread work either way.
 */
export const REVEAL_PHONE_WITHOUT_CONSENT = false;

/**
 * A phone number reduced to what a rider needs to confirm they have the right
 * person at the door, without being handed a number they can keep.
 */
export const maskPhone = (phone) => {
    const digits = String(phone || '').trim();
    if (!digits) return '';
    if (digits.length <= 3) return '•'.repeat(digits.length);
    return `••••••${digits.slice(-3)}`;
};

/**
 * The rider's share of a delivery fee, in whole rupees.
 *
 * Rounded rather than left fractional because these figures become ledger rows
 * and a rider's payout is cash in hand — nobody hands over 0.4 of a rupee.
 */
export const riderCut = (fee) => Math.round((Number(fee) || 0) * RIDER_SHARE);

/**
 * MedZone's commission on a delivery fee, in whole rupees.
 *
 * Deliberately derived as `fee − riderCut(fee)` rather than `fee * MEDZONE_SHARE`
 * so the two shares always sum back to exactly the fee. Computing both by
 * rounding independently loses or invents a rupee on odd fees (an Rs 95 fee
 * rounds to 86 + 10 = 96), which would make every weekly reconciliation drift.
 */
export const medzoneCut = (fee) => (Number(fee) || 0) - riderCut(fee);

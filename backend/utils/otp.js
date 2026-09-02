import crypto from 'crypto';

/**
 * Delivery / return handover codes.
 *
 * The code proves a rider physically reached the person who has to receive or
 * receive-back the order: the customer reads out the delivery OTP, the pharmacy
 * manager reads out the return OTP. That only works if the rider cannot obtain
 * the code any other way — see the `select: false` on `deliveryOTP`/`returnOTP`
 * in models/Order.js, without which the rider's own order payload would contain
 * the answer.
 */

// Codes expire so a rider cannot bank one at the door and complete the order
// hours later from somewhere else.
export const OTP_TTL_MINUTES = 15;

// Wrong guesses allowed before the attempt itself becomes a fraud signal.
export const OTP_MAX_ATTEMPTS = 3;

/**
 * Whether a code's guess budget is spent.
 *
 * The counter used to be advisory: the verify routes incremented it, reported
 * "0 attempts left", and then compared the next guess anyway. A 4-digit code is
 * 10,000 possibilities and the TTL is 15 minutes, so an unenforced budget is no
 * budget at all — the rider could complete a delivery without ever meeting the
 * customer. Both verify routes now refuse before comparing.
 */
export function otpAttemptsExhausted(attempts) {
    return (attempts || 0) >= OTP_MAX_ATTEMPTS;
}

/**
 * A 4-digit code as a string, zero-padded.
 *
 * `crypto.randomInt` rather than `Math.random`: these codes gate money changing
 * hands, and Math.random is a predictable PRNG whose sequence can be recovered
 * from a few observed outputs.
 */
export function generateOtp() {
    return String(crypto.randomInt(0, 10000)).padStart(4, '0');
}

/** Whether a code issued at `issuedAt` is past its TTL. */
export function isOtpExpired(issuedAt, now = new Date()) {
    if (!issuedAt) return true;
    return now.getTime() - new Date(issuedAt).getTime() > OTP_TTL_MINUTES * 60 * 1000;
}

/**
 * Compare a submitted code against the stored one without leaking length or
 * position through timing.
 *
 * Both sides are normalised to the same byte length first because
 * `crypto.timingSafeEqual` throws on a length mismatch — and that throw would
 * itself be the timing signal it exists to avoid.
 */
export function otpMatches(submitted, stored) {
    if (!submitted || !stored) return false;
    const a = Buffer.from(String(submitted).trim().padEnd(8, '\0'));
    const b = Buffer.from(String(stored).trim().padEnd(8, '\0'));
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

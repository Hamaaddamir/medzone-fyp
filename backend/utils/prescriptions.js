import fs from 'fs';
import path from 'path';
import Order from '../models/Order.js';

// Same shape multer produces in middleware/upload.js and the same pattern the
// guarded download route in server.js accepts — kept identical on purpose so a
// URL that passes here is always one that route can later serve.
const PRESCRIPTION_URL = /^\/uploads\/prescriptions\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|pdf)$/i;

const PRESCRIPTIONS_DIR = path.resolve('uploads', 'prescriptions');

/**
 * Verify that a client-supplied `prescriptionUrl` is a real, unclaimed upload.
 *
 * The order routes previously gated prescription-only medicines on nothing more
 * than `!!prescriptionUrl`, so sending the literal string "x" was enough to order
 * a controlled medicine with no prescription at all. Three things are checked:
 *
 *   1. the value is a prescription upload path, not arbitrary text or a path
 *      pointing somewhere else on disk
 *   2. the file is actually on disk — a URL for an upload that never happened
 *      (or has since been cleaned up) is not evidence of anything
 *   3. no OTHER customer's order already cites it, so one person's prescription
 *      cannot be replayed by everyone who sees the URL
 *
 * @returns {Promise<{ok: true, url: string} | {ok: false, message: string}>}
 */
export async function assertUsablePrescription(prescriptionUrl, customerId) {
    if (typeof prescriptionUrl !== 'string' || !PRESCRIPTION_URL.test(prescriptionUrl)) {
        return {
            ok: false,
            message: 'A valid prescription upload is required for one or more items in this order',
        };
    }

    const filename = path.basename(prescriptionUrl);
    const filePath = path.join(PRESCRIPTIONS_DIR, filename);
    // path.basename already strips separators; this re-check makes the containment
    // guarantee explicit rather than implied by the regex above.
    if (path.dirname(path.resolve(filePath)) !== PRESCRIPTIONS_DIR || !fs.existsSync(filePath)) {
        return { ok: false, message: 'The uploaded prescription could not be found. Please upload it again.' };
    }

    const claimedByAnother = await Order.exists({
        prescriptionUrl,
        customerId: { $ne: customerId },
    });
    if (claimedByAnother) {
        return { ok: false, message: 'That prescription belongs to a different order. Please upload your own.' };
    }

    return { ok: true, url: prescriptionUrl };
}

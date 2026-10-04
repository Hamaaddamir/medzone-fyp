import ControlledDrugBlockLog from '../models/ControlledDrugBlockLog.js';

export const CONTROLLED_BLOCK_MESSAGE =
    'Controlled substances cannot be purchased online. Please visit the pharmacy in person.';

/**
 * Refuse a storefront order that contains a controlled drug.
 *
 * Controlled substances may only be sold in person (Schedule G, Drug Rules), so
 * every storefront order route — delivery and pickup, cash and card — runs this
 * BEFORE reserving any stock or contacting Stripe. A client that skips the
 * storefront's own notice (devtools, curl) gets the same refusal.
 *
 * @param {object} req            the request (req.user is the customer)
 * @param {object} res
 * @param {Iterable<object>} meds Medicine documents named by the order's items
 * @returns {Promise<boolean>} true when the request was refused and answered
 */
export async function refuseIfControlled(req, res, meds) {
    const controlled = [...meds].filter((m) => m?.isControlledDrug);
    if (controlled.length === 0) return false;

    try {
        await ControlledDrugBlockLog.insertMany(controlled.map((m) => ({
            customerId: req.user.id,
            medicineId: m._id,
            medicineName: m.name,
            attemptedAt: new Date(),
            channel: 'online',
        })));
    } catch (error) {
        // The refusal must stand even if the trace cannot be written.
        console.error(`Failed to log a blocked controlled-drug attempt: ${error.message}`);
    }

    res.status(403).json({
        success: false,
        code: 'CONTROLLED_DRUG_BLOCKED',
        message: CONTROLLED_BLOCK_MESSAGE,
        medicines: controlled.map((m) => m.name),
    });
    return true;
}

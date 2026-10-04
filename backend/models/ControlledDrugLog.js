import mongoose from 'mongoose';

/**
 * The controlled-drug register: one row per controlled item dispensed.
 *
 * This is a DRAP compliance record, not a convenience feature. It is written
 * inside the same transaction as the sale, so a sale that fails leaves no row
 * and a row never exists without its sale. Nothing in the app edits or deletes
 * one — a register that can be rewritten after the fact is not a register.
 *
 * The patient's CNIC lives here and ONLY here. It is deliberately never put on
 * the printed receipt: the receipt is handed to the customer and often kept in
 * a shop copy, and a national identity number on a slip of paper is a privacy
 * problem with no upside. The receipt shows only the "[CONTROLLED — CNIC
 * LOGGED]" tag, which says the record exists without reproducing it.
 */

/** XXXXX-XXXXXXX-X — the stored, canonical form. */
const CNIC_DASHED = /^\d{5}-\d{7}-\d$/;

/**
 * Accept a CNIC with or without dashes and return the canonical dashed form.
 *
 * Cashiers type these off a physical card under time pressure, and the card
 * itself prints them dashed while most keypads make the dashes a nuisance —
 * so both forms arrive in practice. Normalising on the way IN means the
 * register only ever holds one shape, which is what makes "filter by CNIC"
 * work at all: storing both forms would silently split one patient's history
 * into two.
 *
 * @returns {string|null} dashed CNIC, or null when the input is not a CNIC.
 */
export function normalizeCnic(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (CNIC_DASHED.test(trimmed)) return trimmed;

    // 13 consecutive digits — group as 5-7-1.
    const digitsOnly = trimmed.replace(/[\s-]/g, '');
    if (/^\d{13}$/.test(digitsOnly)) {
        return `${digitsOnly.slice(0, 5)}-${digitsOnly.slice(5, 12)}-${digitsOnly.slice(12)}`;
    }
    return null;
}

const controlledDrugLogSchema = new mongoose.Schema({
    medicineId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Medicine',
        required: true,
    },
    // Snapshot, not a join. A medicine can be renamed or deleted years later;
    // an audit record has to keep reading the way it was written.
    medicineName: {
        type: String,
        required: true,
        trim: true,
    },

    // The lot actually dispensed. Empty string for legacy stock with no
    // MedicineBatch record — recorded honestly as "unknown" rather than left
    // looking like a lot whose number happens to be blank.
    batchNumber: {
        type: String,
        default: '',
        trim: true,
    },

    quantitySold: {
        type: Number,
        required: true,
        min: [1, 'Quantity sold must be at least 1'],
    },

    patientName: {
        type: String,
        required: [true, 'Patient name is required'],
        trim: true,
        maxlength: 200,
    },
    patientCNIC: {
        type: String,
        required: [true, 'Patient CNIC is required'],
        trim: true,
        // Second line of defence. The route normalises and validates before it
        // gets here, but a register is exactly the place to also make the
        // database refuse a malformed value outright.
        match: [CNIC_DASHED, 'CNIC must be 13 digits in format XXXXX-XXXXXXX-X'],
    },

    // Required here as well as in the route: a register row without its
    // prescription and prescriber is not a register row, and the database should
    // refuse one outright rather than rely on every writer remembering.
    prescriptionRefNumber: { type: String, required: [true, 'Prescription reference number is required'], trim: true, maxlength: 100 },
    doctorName: { type: String, required: [true, 'Doctor name is required'], trim: true, maxlength: 200 },
    doctorPMDC: { type: String, required: [true, 'Doctor PMDC number is required'], trim: true, maxlength: 50 },

    // Who is legally answerable: the pharmacy the sale belongs to, and the
    // individual who rang it up.
    sellingPharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    cashierId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    },
    orderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Order',
    },

    soldAt: { type: Date, default: Date.now },
}, { timestamps: true });

// The register view: this pharmacy's rows, newest first, usually within a
// date window.
controlledDrugLogSchema.index({ sellingPharmacistId: 1, soldAt: -1 });
// "Show me everything dispensed to this patient" — the query a DRAP inspector
// actually asks, and the reason CNIC is normalised on write.
controlledDrugLogSchema.index({ sellingPharmacistId: 1, patientCNIC: 1, soldAt: -1 });

const ControlledDrugLog = mongoose.model('ControlledDrugLog', controlledDrugLogSchema);

export default ControlledDrugLog;

import mongoose from 'mongoose';

/**
 * Patient-facing information about one active ingredient (salt / molecule).
 *
 * Keyed on the SALT, not the brand: Panadol, Calpol and a generic
 * "Paracetamol 500mg" all point at the one Paracetamol entry through their
 * Medicine.genericName, so the wording is written and reviewed once rather than
 * once per brand.
 *
 * `descriptionTemplate` deliberately starts mid-sentence ("is a common pain
 * reliever...") so it reads correctly with any brand name placed in front of
 * it — see utils/saltLookup.js composeDescription().
 *
 * Seeded from data/salt_dictionary.json by scripts/seedSaltDictionary.js,
 * never on server start.
 */
const saltDictionarySchema = new mongoose.Schema({
    saltName: { type: String, required: true, unique: true, trim: true },
    aliases: { type: [String], default: [] },
    drugClass: { type: String, default: '', trim: true },
    descriptionTemplate: { type: String, default: '', trim: true },
    uses: { type: [String], default: [] },
    sideEffects: { type: [String], default: [] },
    pregnancyWarning: { type: String, default: '', trim: true },
    warnings: { type: [String], default: [] },
    requiresPrescription: { type: Boolean, default: false },
    isControlled: { type: Boolean, default: false },
}, { timestamps: true });

// saltName is indexed by `unique` above. Aliases are searched on every lookup,
// so they are indexed too.
saltDictionarySchema.index({ aliases: 1 });

const SaltDictionary = mongoose.model('SaltDictionary', saltDictionarySchema);

export default SaltDictionary;

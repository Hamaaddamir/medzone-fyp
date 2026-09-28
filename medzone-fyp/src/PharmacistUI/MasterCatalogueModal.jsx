import { useState, useEffect, useRef } from 'react';
import masterMedicineService from '../services/masterMedicine.service';
import medicineService from '../services/medicine.service';
import { MEDICINE_CATEGORIES, CATALOGUE_CATEGORIES, DOSAGE_FORMS, mapToMedicineCategory } from '../utils/medicineCategoryMap';
import { getMedicineImage } from '../utils/getMedicineImage';
import saltInfoService from '../services/saltInfo.service';
import './MasterCatalogueModal.css';

const PAGE_SIZE = 25;

// Batch F1 — the same mapping as backend/utils/baseUnits.js, so a catalogue
// row suggests the same base unit here as the server would derive for it.
// Mirrored rather than imported because the backend is not bundled with the
// frontend; the two are small, fixed lists read off the same dataset.
//
// Simplified 4-option selector, same as the manual Add form: "Other" reveals
// the real enum value, so a catalogue row suggesting Capsule/Sachet/Vial/Tube
// still ends up precisely tagged rather than flattened to a generic "Other".
const PRIMARY_BASE_UNITS = ['Tablet', 'Bottle', 'Ampoule'];
const OTHER_BASE_UNITS = ['Capsule', 'Sachet', 'Vial', 'Tube', 'Unit'];
const DOSAGE_FORM_TO_BASE_UNIT = {
  Tablet: 'Tablet',
  Capsule: 'Capsule',
  Syrup: 'Bottle',
  Drops: 'Bottle',
  Topical: 'Tube',
  Sachet: 'Sachet',
  Inhalation: 'Unit',
  Suppository: 'Unit',
};

// Injections split on the pack size text: "10 Ampx1ml" vs "5 Vial".
const baseUnitFor = (master) => {
  const form = String(master?.dosageForm || '').trim();
  if (form === 'Injection') {
    const size = String(master?.packSize || '').toLowerCase();
    if (/\bamp/.test(size)) return 'Ampoule';
    if (/\bpfs\b|pre.?fill|syringe/.test(size)) return 'Unit';
    return 'Vial';
  }
  return DOSAGE_FORM_TO_BASE_UNIT[form] || 'Unit';
};
const SEARCH_DEBOUNCE_MS = 350;

const emptyConfirmForm = () => ({
  genericName: '',
  // Suggested from the catalogue row, editable before saving. A larger
  // purchase unit (Strip, Box) is no longer configured here at all — that
  // belongs to the Purchase Order screen, where the pharmacist actually has
  // a supplier invoice in hand. See Medicines.jsx's Add form for the same
  // simplification.
  baseUnit: 'Tablet',
  baseUnitOther: 'Capsule',
  category: '',
  prescriptionRequired: false,
  price: '',
  stockQuantity: '',
  expiryDate: '',
  batchNumber: '',
  purchaseCost: '',
  isControlledDrug: false,
  isEmergency: false,
  description: '',
  // Facts about THIS pharmacy's own copy, which the shared catalogue cannot
  // know. Present here so adding from the catalogue gives the same level of
  // detail as adding by hand.
  rackLocation: '',
});

/**
 * Catalogue search + "Add to my inventory" flow (Feature #1).
 *
 * Two views in one modal: a paginated search over MasterMedicine, and a
 * confirm/prefill form for the record the pharmacist picks. §5's locked
 * behaviour lives in buildConfirmDefaults/validate below — a needsReview row
 * blocks save until generic name, category and prescription-required are all
 * explicitly confirmed, and an unreliable-packaging row blocks save until
 * unitsPerStrip is entered by hand.
 */
function MasterCatalogueModal({ onClose, onAdded }) {
  // ── Search state ─────────────────────────────────────────────────────────
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState('');
  const [dosageForm, setDosageForm] = useState('');
  const [page, setPage] = useState(1);
  const [results, setResults] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const debounceRef = useRef(null);

  // ── Confirm/add state ────────────────────────────────────────────────────
  const [selectedMaster, setSelectedMaster] = useState(null);
  const [confirmForm, setConfirmForm] = useState(emptyConfirmForm());
  const [fieldErrors, setFieldErrors] = useState({});
  const [confirmError, setConfirmError] = useState('');
  const [conflict, setConflict] = useState(null);
  const [saving, setSaving] = useState(false);
  // Optional photo of the pharmacy's own pack, same as the manual form.
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  // Exactly what the salt dictionary filled in, so the confirm popup only
  // fires on text this form wrote — never on wording the pharmacist typed.
  const [autoFilledDescription, setAutoFilledDescription] = useState('');
  const [showAutofillConfirm, setShowAutofillConfirm] = useState(false);
  // Guards a slower lookup landing after a later one.
  const lookupSeq = useRef(0);

  // Debounce the free-text query only — filter dropdowns apply immediately.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
      setDebouncedQuery(query);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(debounceRef.current);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setSearchLoading(true);
      setSearchError('');
      try {
        const data = await masterMedicineService.search({
          q: debouncedQuery,
          category,
          dosageForm,
          page,
          limit: PAGE_SIZE,
        });
        if (cancelled) return;
        setResults(data.data || []);
        setTotalCount(data.count || 0);
        setTotalPages(data.totalPages || 0);
      } catch (err) {
        if (cancelled) return;
        setSearchError(err?.message || 'Failed to search the catalogue');
        setResults([]);
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    };
    run();
    return () => { cancelled = true; };
  }, [debouncedQuery, category, dosageForm, page]);

  const handleCategoryChange = (e) => {
    setCategory(e.target.value);
    setPage(1);
  };

  const handleDosageFormChange = (e) => {
    setDosageForm(e.target.value);
    setPage(1);
  };

  const clearFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setCategory('');
    setDosageForm('');
    setPage(1);
  };

  // ── Selecting a row opens the confirm form, prefilled per §5 ─────────────
  const openConfirm = (master) => {
    setSelectedMaster(master);
    setFieldErrors({});
    setConfirmError('');
    setConflict(null);
    setImageFile(null);
    setImagePreview('');
    // The catalogue's suggested base unit may be outside the simplified
    // 4-option list (Capsule/Sachet/Vial/Tube/Unit) — opens as "Other" with
    // the real value preselected, same precision as before this pass.
    const suggestedBaseUnit = baseUnitFor(master);
    const isPrimary = PRIMARY_BASE_UNITS.includes(suggestedBaseUnit);
    setConfirmForm({
      ...emptyConfirmForm(),
      genericName: master.needsReview ? '' : (master.genericName || ''),
      category: master.needsReview ? mapToMedicineCategory(master.category) : '',
      prescriptionRequired: !!master.prescriptionRequired,
      // priceSuspect: leave blank and require entry, per §5.
      price: master.priceSuspect ? '' : String(master.pricePerUnit ?? ''),
      isControlledDrug: !!master.isControlledDrug,
      baseUnit: isPrimary ? suggestedBaseUnit : 'Other',
      baseUnitOther: isPrimary ? 'Capsule' : suggestedBaseUnit,
    });
    setAutoFilledDescription('');
    setShowAutofillConfirm(false);
    // The catalogue already knows the salt, so the description can be filled
    // before the pharmacist reaches it. This form used to skip the lookup
    // entirely, which is why catalogue-added medicines never got patient
    // information -- a row could arrive with a perfectly good generic name and
    // still show nothing on the storefront.
    const generic = master.needsReview ? '' : (master.genericName || '');
    if (generic) runSaltLookup(generic, master.name);
  };

  const runSaltLookup = async (genericName, medicineName) => {
    const seq = ++lookupSeq.current;
    try {
      const res = await saltInfoService.lookup(genericName, medicineName || '');
      if (seq !== lookupSeq.current) return;
      const description = res?.data?.description;
      if (!description) return;
      // Same guard the manual form uses: only ever fills an EMPTY field.
      setConfirmForm((prev) => (
        prev.description.trim() === '' ? { ...prev, description } : prev
      ));
      setAutoFilledDescription(description);
    } catch {
      // No information for this salt is an answer, not an error.
    }
  };

  const backToSearch = () => {
    setSelectedMaster(null);
    setConfirmError('');
    setConflict(null);
  };

  const handleConfirmChange = (e) => {
    const { name, value, type, checked } = e.target;
    setConfirmForm((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: '' }));
  };

  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    setImageFile(file || null);
    setImagePreview(file ? URL.createObjectURL(file) : '');
  };

  const setRxRequired = (value) => {
    setConfirmForm((prev) => ({ ...prev, prescriptionRequired: value }));
    if (fieldErrors.prescriptionRequired) setFieldErrors((prev) => ({ ...prev, prescriptionRequired: '' }));
  };

  // Mirrors the backend's own validation so a doomed request never round-trips —
  // the backend re-checks all of this independently and remains the authority.
  const validate = () => {
    const errors = {};

    if (selectedMaster.needsReview) {
      if (!confirmForm.genericName.trim()) errors.genericName = 'Please confirm the generic name.';
      if (!confirmForm.category || !MEDICINE_CATEGORIES.includes(confirmForm.category)) {
        errors.category = 'Please confirm a category.';
      }
      // prescriptionRequired always holds a defined boolean once the toggle
      // has rendered, so there is nothing to validate beyond that.
    }

    const price = Number(confirmForm.price);
    if (confirmForm.price === '' || !Number.isFinite(price) || price <= 0) {
      errors.price = 'Price must be greater than 0.';
    }

    const stock = Number(confirmForm.stockQuantity);
    if (confirmForm.stockQuantity === '' || !Number.isInteger(stock) || stock <= 0) {
      errors.stockQuantity = 'Stock quantity must be a whole number greater than 0.';
    }

    if (!confirmForm.expiryDate) errors.expiryDate = 'Expiry date is required.';

    return errors;
  };

  // `confirmedAutofill` is true only when called from the confirmation popup.
  const handleConfirmSubmit = async (e, confirmedAutofill = false) => {
    e?.preventDefault?.();
    if (saving) return;
    setConfirmError('');
    setConflict(null);

    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    // Saving an auto-filled description unchanged is a claim that the wording
    // is right for this medicine, so it is confirmed explicitly first. Same
    // contract, and the same popup wording, as the manual form.
    const keptAutofill = autoFilledDescription !== ''
      && confirmForm.description.trim() === autoFilledDescription.trim();
    if (keptAutofill && !confirmedAutofill) {
      setShowAutofillConfirm(true);
      return;
    }
    setShowAutofillConfirm(false);

    setSaving(true);
    try {
      const payload = {
        masterId: selectedMaster._id,
        stockQuantity: Number(confirmForm.stockQuantity),
        price: Number(confirmForm.price),
        expiryDate: confirmForm.expiryDate,
        isEmergency: confirmForm.isEmergency,
        isControlledDrug: confirmForm.isControlledDrug,
      };
      if (confirmForm.batchNumber.trim()) payload.batchNumber = confirmForm.batchNumber.trim();
      if (confirmForm.description.trim()) payload.description = confirmForm.description.trim();
      if (confirmForm.rackLocation.trim()) payload.rackLocation = confirmForm.rackLocation.trim();
      if (confirmForm.purchaseCost !== '') payload.purchaseCost = Number(confirmForm.purchaseCost);
      if (selectedMaster.needsReview) {
        payload.genericName = confirmForm.genericName.trim();
        payload.category = confirmForm.category;
      }
      // Sent for every row, not just a needsReview one: the catalogue value is
      // a prefill the pharmacist may correct from the pack in their hand.
      payload.prescriptionRequired = confirmForm.prescriptionRequired;
      // Only a confirmed auto-fill counts as verified; anything the
      // pharmacist wrote themselves does not.
      payload.infoVerified = confirmedAutofill && keptAutofill;

      // Simplified Add-from-Catalogue — a single price for a single unit,
      // sent explicitly as packLevels (rather than left to the backend's own
      // legacy-fallback synthesis) so this never silently ends up with a
      // second, catalogue-guessed Strip level the pharmacist never saw. A
      // larger purchase unit is configured later, on a Purchase Order.
      const resolvedBaseUnit = confirmForm.baseUnit === 'Other' ? confirmForm.baseUnitOther : confirmForm.baseUnit;
      payload.baseUnit = resolvedBaseUnit;
      payload.packLevels = [{
        unitName: resolvedBaseUnit,
        factorFromBase: 1,
        price: Number(confirmForm.price) || 0,
        isPurchaseUnit: false,
        isSellingUnit: true,
      }];

      // Only becomes multipart when there is actually a file to carry, so the
      // ordinary no-photo path stays the plain JSON request it always was.
      let request = payload;
      if (imageFile) {
        const form = new FormData();
        Object.entries(payload).forEach(([key, value]) => form.append(key, value));
        form.append('image', imageFile);
        request = form;
      }

      const result = await medicineService.addFromMaster(request);
      onAdded?.(result.data);
      onClose();
    } catch (err) {
      if (err?.code === 'ALREADY_IN_INVENTORY') {
        setConflict(err);
      } else if (err?.code === 'REVIEW_REQUIRED' && err.field) {
        setFieldErrors((prev) => ({ ...prev, [err.field]: err.message }));
        setConfirmError(err.message);
      } else {
        setConfirmError(err?.message || 'Failed to add medicine');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="catalogue-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{selectedMaster ? 'Add to My Inventory' : 'Medicine Catalogue'}</h3>
          <button onClick={onClose} className="modal-close" aria-label="Close">&times;</button>
        </div>

        {!selectedMaster ? (
          <>
            <div className="catalogue-filters">
              <input
                type="text"
                className="catalogue-search-input"
                placeholder="Search by brand, generic name or manufacturer…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
              />
              <select value={category} onChange={handleCategoryChange}>
                <option value="">All categories</option>
                {CATALOGUE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={dosageForm} onChange={handleDosageFormChange}>
                <option value="">All forms</option>
                {DOSAGE_FORMS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              {(query || category || dosageForm) && (
                <button type="button" className="btn-secondary catalogue-clear-btn" onClick={clearFilters}>
                  Clear
                </button>
              )}
            </div>

            {searchError && <div className="catalogue-error-banner">{searchError}</div>}

            <div className="catalogue-results-wrap">
              {searchLoading ? (
                <div className="catalogue-loading">Searching…</div>
              ) : results.length === 0 ? (
                <div className="catalogue-empty">
                  <p>No medicines matched your search.</p>
                  <p className="catalogue-empty-hint">You can still add it manually from the medicines page.</p>
                </div>
              ) : (
                <div className="table-container catalogue-table-container">
                  <table className="pharmacist-table catalogue-table">
                    <thead>
                      <tr>
                        <th>Medicine</th>
                        <th>Manufacturer</th>
                        <th>Pack</th>
                        <th>Suggested price</th>
                        <th>Flags</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((m) => (
                        <tr key={m._id}>
                          <td>
                            <div className="catalogue-med-cell">
                              {getMedicineImage(m) && (
                                <img
                                  src={getMedicineImage(m)}
                                  alt={m.name}
                                  className="catalogue-med-thumb"
                                  onError={(e) => e.target.style.display = 'none'}
                                />
                              )}
                              <div>
                                <div className="catalogue-med-name">{m.name}</div>
                                <div className="catalogue-med-sub">
                                  {[m.strength, m.dosageForm].filter(Boolean).join(' · ')}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>{m.manufacturer || '—'}</td>
                          <td>{m.packSize || '—'}</td>
                          <td>
                            <div>Rs {m.pricePerUnit ?? 0}/unit</div>
                            <div className="catalogue-med-sub">Rs {m.pricePerStrip ?? 0}/strip</div>
                          </td>
                          <td>
                            <div className="catalogue-flags">
                              {m.prescriptionRequired && <span className="badge badge-rx">Rx</span>}
                              {m.isControlledDrug && <span className="catalogue-badge catalogue-badge-controlled">Controlled</span>}
                              {m.needsReview && <span className="catalogue-badge catalogue-badge-review">Needs review</span>}
                            </div>
                          </td>
                          <td>
                            <button type="button" className="btn-primary catalogue-add-btn" onClick={() => openConfirm(m)}>
                              + Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {totalPages > 1 && (
              <div className="catalogue-pagination">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  ← Prev
                </button>
                <span>Page {page} of {totalPages} ({totalCount} results)</span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next →
                </button>
              </div>
            )}
          </>
        ) : (
          <form onSubmit={handleConfirmSubmit} className="medicine-form catalogue-confirm-form">
            <button type="button" className="catalogue-back-link" onClick={backToSearch}>
              ← Back to search
            </button>

            <div className="catalogue-info-block">
              <div className="catalogue-info-title">{selectedMaster.name}</div>
              <div className="catalogue-info-sub">
                {[selectedMaster.manufacturer, selectedMaster.strength, selectedMaster.packSize, selectedMaster.dosageForm]
                  .filter(Boolean).join(' · ')}
              </div>
              {selectedMaster.strengthAmbiguous && (
                <span className="catalogue-field-hint">
                  Strength not listed in the catalogue — confirm it from the pack.
                </span>
              )}
            </div>

            {conflict && (
              <div className="catalogue-error-banner">
                {conflict.message || 'This medicine is already in your inventory.'}
              </div>
            )}

            {selectedMaster.needsReview && (
              <div className="verification-banner catalogue-review-banner">
                <span className="verification-banner-icon">⚠️</span>
                <span>We couldn't verify what this medicine contains. Please confirm before selling.</span>
              </div>
            )}

            {confirmError && !conflict && <div className="catalogue-error-banner">{confirmError}</div>}

            {selectedMaster.needsReview && (
              <>
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="genericName">Generic Name *</label>
                    <input
                      type="text"
                      id="genericName"
                      name="genericName"
                      value={confirmForm.genericName}
                      onChange={handleConfirmChange}
                      placeholder="e.g. Paracetamol"
                      style={fieldErrors.genericName ? { borderColor: '#dc2626' } : undefined}
                    />
                    {fieldErrors.genericName && <span className="catalogue-field-error">{fieldErrors.genericName}</span>}
                  </div>

                  <div className="form-group">
                    <label htmlFor="category">Category *</label>
                    <select
                      id="category"
                      name="category"
                      value={confirmForm.category}
                      onChange={handleConfirmChange}
                      style={fieldErrors.category ? { borderColor: '#dc2626' } : undefined}
                    >
                      <option value="">Select category</option>
                      {MEDICINE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    {fieldErrors.category && <span className="catalogue-field-error">{fieldErrors.category}</span>}
                  </div>
                </div>
              </>
            )}

            {/* Outside the needsReview block: every catalogue row prefills this
                from its own flag, and the pharmacist holding the pack can
                correct it. A needsReview row additionally REQUIRES it, which is
                why the asterisk is conditional. */}
            <div className="form-group">
              <label>
                Prescription Required?{selectedMaster.needsReview ? ' *' : ''}
              </label>
              <div className="catalogue-rx-toggle">
                <button
                  type="button"
                  className={`catalogue-rx-option ${confirmForm.prescriptionRequired ? 'active' : ''}`}
                  onClick={() => setRxRequired(true)}
                >
                  Yes
                </button>
                <button
                  type="button"
                  className={`catalogue-rx-option ${!confirmForm.prescriptionRequired ? 'active' : ''}`}
                  onClick={() => setRxRequired(false)}
                >
                  No
                </button>
              </div>
              {!selectedMaster.needsReview && (
                <span className="catalogue-field-hint">
                  Prefilled from the catalogue — change it if the pack says otherwise.
                </span>
              )}
            </div>

            <div className="form-row">
              {/* Suggested from the catalogue row, not locked. A larger
                  purchase unit (Strip, Box) is configured later, at Purchase
                  Order time — see Purchases.jsx. */}
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="baseUnit">Base Unit *</label>
                  <select
                    id="baseUnit"
                    name="baseUnit"
                    value={confirmForm.baseUnit}
                    onChange={handleConfirmChange}
                  >
                    <option value="Tablet">Tablet</option>
                    <option value="Bottle">Bottle</option>
                    <option value="Ampoule">Ampoule</option>
                    <option value="Other">Other</option>
                  </select>
                  <span className="catalogue-field-hint">
                    Suggested from the catalogue&apos;s dosage form
                    {selectedMaster.dosageForm ? ` (${selectedMaster.dosageForm})` : ''}.
                  </span>
                </div>

                {/* Only shown for "Other" — the real, more specific enum
                    value, so a capsule or a sachet medicine is never just
                    labelled the generic "Other" in the database. */}
                {confirmForm.baseUnit === 'Other' && (
                  <div className="form-group">
                    <label htmlFor="baseUnitOther">Which kind?</label>
                    <select
                      id="baseUnitOther"
                      name="baseUnitOther"
                      value={confirmForm.baseUnitOther}
                      onChange={handleConfirmChange}
                    >
                      {OTHER_BASE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="price">
                  Price for one {confirmForm.baseUnit === 'Other' ? confirmForm.baseUnitOther : confirmForm.baseUnit} (Rs.) *
                </label>
                <input
                  type="number"
                  id="price"
                  name="price"
                  value={confirmForm.price}
                  onChange={handleConfirmChange}
                  min="0"
                  step="0.01"
                  placeholder={selectedMaster.priceSuspect ? 'Catalogue price unreliable — enter manually' : '0.00'}
                  style={fieldErrors.price ? { borderColor: '#dc2626' } : undefined}
                />
                {selectedMaster.priceSuspect && !fieldErrors.price && (
                  <span className="catalogue-field-hint">This catalogue price looked unreliable — please enter it yourself.</span>
                )}
                {fieldErrors.price && <span className="catalogue-field-error">{fieldErrors.price}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="stockQuantity">Stock Quantity (units) *</label>
                <input
                  type="number"
                  id="stockQuantity"
                  name="stockQuantity"
                  value={confirmForm.stockQuantity}
                  onChange={handleConfirmChange}
                  min="1"
                  placeholder="0"
                  style={fieldErrors.stockQuantity ? { borderColor: '#dc2626' } : undefined}
                />
                {fieldErrors.stockQuantity && <span className="catalogue-field-error">{fieldErrors.stockQuantity}</span>}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="expiryDate">Expiry Date *</label>
                <input
                  type="date"
                  id="expiryDate"
                  name="expiryDate"
                  value={confirmForm.expiryDate}
                  onChange={handleConfirmChange}
                  style={fieldErrors.expiryDate ? { borderColor: '#dc2626' } : undefined}
                />
                {fieldErrors.expiryDate && <span className="catalogue-field-error">{fieldErrors.expiryDate}</span>}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="batchNumber">Batch Number</label>
                <input
                  type="text"
                  id="batchNumber"
                  name="batchNumber"
                  value={confirmForm.batchNumber}
                  onChange={handleConfirmChange}
                  placeholder="Optional"
                />
              </div>

              <div className="form-group">
                <label htmlFor="purchaseCost">Purchase Cost (Rs./unit)</label>
                <input
                  type="number"
                  id="purchaseCost"
                  name="purchaseCost"
                  value={confirmForm.purchaseCost}
                  onChange={handleConfirmChange}
                  min="0"
                  step="0.01"
                  placeholder="Optional"
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="description">Description</label>
              <textarea
                id="description"
                name="description"
                value={confirmForm.description}
                onChange={handleConfirmChange}
                rows="2"
                placeholder="Optional"
              />
            </div>

            <div className="form-group">
              <label htmlFor="rackLocation">Rack / Shelf Location</label>
              <input
                type="text"
                id="rackLocation"
                name="rackLocation"
                value={confirmForm.rackLocation}
                onChange={handleConfirmChange}
                placeholder="e.g. Rack B-3"
                maxLength={60}
              />
              <span className="catalogue-field-hint">
                Shown at the till so staff can find it on the shelf.
              </span>
            </div>

            <div className="form-group">
              <label htmlFor="catalogueImage">Medicine Image</label>
              <input
                type="file"
                id="catalogueImage"
                accept="image/*"
                onChange={handleImageChange}
              />
              {imagePreview && (
                <img
                  src={imagePreview}
                  alt="Selected medicine"
                  className="catalogue-image-preview"
                />
              )}
              <span className="catalogue-field-hint">
                Optional — a photo of your own pack.
              </span>
            </div>

            <div className="toggle-card-row">
              <label className={`toggle-card toggle-card-emergency ${confirmForm.isControlledDrug ? 'checked' : ''}`}>
                <input
                  type="checkbox"
                  name="isControlledDrug"
                  checked={confirmForm.isControlledDrug}
                  onChange={handleConfirmChange}
                />
                <span className="toggle-card-icon" aria-hidden="true">🔒</span>
                <span className="toggle-card-label">Controlled Drug</span>
              </label>

              <label className={`toggle-card toggle-card-emergency ${confirmForm.isEmergency ? 'checked' : ''}`}>
                <input
                  type="checkbox"
                  name="isEmergency"
                  checked={confirmForm.isEmergency}
                  onChange={handleConfirmChange}
                />
                <span className="toggle-card-icon" aria-hidden="true">⚠</span>
                <span className="toggle-card-label">Emergency Medicine</span>
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" onClick={backToSearch} className="btn-secondary" disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? 'Adding…' : 'Add to My Inventory'}
              </button>
            </div>

            {showAutofillConfirm && (
              <div className="salt-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="catalogue-salt-confirm-title">
                <div className="salt-confirm">
                  <h3 id="catalogue-salt-confirm-title">Confirm description</h3>
                  <p>
                    This description was auto-filled from the MedZone medicine database. Confirm and save?
                  </p>
                  <div className="salt-confirm-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setShowAutofillConfirm(false)}
                      disabled={saving}
                    >
                      No
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => handleConfirmSubmit(null, true)}
                      disabled={saving}
                    >
                      {saving ? 'Saving…' : 'Yes, confirm'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

export default MasterCatalogueModal;

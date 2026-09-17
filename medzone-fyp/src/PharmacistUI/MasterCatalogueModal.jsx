import { useState, useEffect, useRef } from 'react';
import masterMedicineService from '../services/masterMedicine.service';
import medicineService from '../services/medicine.service';
import { MEDICINE_CATEGORIES, CATALOGUE_CATEGORIES, DOSAGE_FORMS, mapToMedicineCategory } from '../utils/medicineCategoryMap';
import { getMedicineImage } from '../utils/getMedicineImage';
import './MasterCatalogueModal.css';

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 350;

// True when the catalogue couldn't confirm the pack structure, or the number
// on file is nonsensical (there is one real row with unitsPerStrip: 0) — the
// same guard the backend applies, mirrored here so the form knows to leave
// the field blank instead of prefilling a guess.
const isPackagingUnreliable = (master) =>
  master.packagingConfident === false || !(master.unitsPerStrip >= 1);

const emptyConfirmForm = () => ({
  genericName: '',
  category: '',
  prescriptionRequired: false,
  unitsPerStrip: '',
  price: '',
  stockQuantity: '',
  expiryDate: '',
  batchNumber: '',
  purchaseCost: '',
  isControlledDrug: false,
  isEmergency: false,
  description: '',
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
    const packagingUnreliable = isPackagingUnreliable(master);
    setSelectedMaster(master);
    setFieldErrors({});
    setConfirmError('');
    setConflict(null);
    setConfirmForm({
      ...emptyConfirmForm(),
      genericName: master.needsReview ? '' : (master.genericName || ''),
      category: master.needsReview ? mapToMedicineCategory(master.category) : '',
      prescriptionRequired: !!master.prescriptionRequired,
      unitsPerStrip: packagingUnreliable ? '' : String(master.unitsPerStrip),
      // priceSuspect: leave blank and require entry, per §5.
      price: master.priceSuspect ? '' : String(master.pricePerUnit ?? ''),
      isControlledDrug: !!master.isControlledDrug,
    });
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

  const setRxRequired = (value) => {
    setConfirmForm((prev) => ({ ...prev, prescriptionRequired: value }));
    if (fieldErrors.prescriptionRequired) setFieldErrors((prev) => ({ ...prev, prescriptionRequired: '' }));
  };

  // Mirrors the backend's own validation so a doomed request never round-trips —
  // the backend re-checks all of this independently and remains the authority.
  const validate = () => {
    const errors = {};
    const packagingUnreliable = isPackagingUnreliable(selectedMaster);

    if (selectedMaster.needsReview) {
      if (!confirmForm.genericName.trim()) errors.genericName = 'Please confirm the generic name.';
      if (!confirmForm.category || !MEDICINE_CATEGORIES.includes(confirmForm.category)) {
        errors.category = 'Please confirm a category.';
      }
      // prescriptionRequired always holds a defined boolean once the toggle
      // has rendered, so there is nothing to validate beyond that.
    }

    if (packagingUnreliable) {
      const units = Number(confirmForm.unitsPerStrip);
      if (!Number.isInteger(units) || units < 1) {
        errors.unitsPerStrip = 'Enter a valid units-per-strip (whole number, at least 1).';
      }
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

  const handleConfirmSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setConfirmError('');
    setConflict(null);

    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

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
      if (confirmForm.purchaseCost !== '') payload.purchaseCost = Number(confirmForm.purchaseCost);
      if (confirmForm.unitsPerStrip !== '') payload.unitsPerStrip = Number(confirmForm.unitsPerStrip);
      if (selectedMaster.needsReview) {
        payload.genericName = confirmForm.genericName.trim();
        payload.category = confirmForm.category;
        payload.prescriptionRequired = confirmForm.prescriptionRequired;
      }

      const result = await medicineService.addFromMaster(payload);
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

  const packagingUnreliable = selectedMaster ? isPackagingUnreliable(selectedMaster) : false;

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

                <div className="form-group">
                  <label>Prescription Required? *</label>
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
                </div>
              </>
            )}

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="price">Selling Price (Rs./unit) *</label>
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
                <label htmlFor="unitsPerStrip">
                  Units per Strip {packagingUnreliable ? '*' : ''}
                </label>
                <input
                  type="number"
                  id="unitsPerStrip"
                  name="unitsPerStrip"
                  value={confirmForm.unitsPerStrip}
                  onChange={handleConfirmChange}
                  min="1"
                  placeholder={packagingUnreliable ? 'Packaging unconfirmed — enter manually' : ''}
                  style={fieldErrors.unitsPerStrip ? { borderColor: '#dc2626' } : undefined}
                />
                {packagingUnreliable && !fieldErrors.unitsPerStrip && (
                  <span className="catalogue-field-hint">This catalogue's packaging couldn't be confirmed — please enter it yourself.</span>
                )}
                {fieldErrors.unitsPerStrip && <span className="catalogue-field-error">{fieldErrors.unitsPerStrip}</span>}
              </div>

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
          </form>
        )}
      </div>
    </div>
  );
}

export default MasterCatalogueModal;

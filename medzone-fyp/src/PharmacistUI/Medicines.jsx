import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import medicineService from '../services/medicine.service';
import api from '../services/api'; // direct access for FormData uploads
import MedicineImage from '../components/MedicineImage';
import { getMedicineImage } from '../utils/getMedicineImage';
import MasterCatalogueModal from './MasterCatalogueModal';
import BulkImportModal from './BulkImportModal';
import bulkImportService from '../services/bulkImport.service';
import { useAuth } from '../context/AuthContext';
import saltInfoService from '../services/saltInfo.service';
import { saltForBrand } from '../utils/brandToSalt';
import { effectivePackLevels, formatStock } from '../utils/packLevels';
import { showToast } from '../utils/toastStore';
import { confirmAction } from '../utils/confirmStore';
import "./pharmacist.css";

// Whole days until expiry, both sides floored to local midnight so the result
// is a stable integer rather than a fraction of a day.
const daysUntilExpiry = (expiryDate) => {
  if (!expiryDate) return null;
  const exp = new Date(expiryDate);
  if (isNaN(exp.getTime())) return null;
  exp.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((exp - today) / 86400000);
};

// Managers keep seeing near-expiry stock (customers no longer can), so flag it
// red at the point it disappears from the storefront.
const expiryClass = (days) => {
  if (days === null) return '';
  if (days <= 7) return 'expiry-critical';
  if (days <= 30) return 'expiry-soon';
  return '';
};

function Medicines() {
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingMedicine, setEditingMedicine] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    prescriptionRequired: false,
    isEmergency: false,
    isControlledDrug: false,
    category: 'Other',
    expiryDate: '',
    description: '',
    batchNumber: '',
    rackLocation: '',
    genericName: '',
    // Batch F-Simplify — the pharmacist picks only the smallest thing a
    // customer can buy and prices THAT. A larger purchase unit (Strip, Box)
    // is no longer configured here at all: it belongs to the Purchase Order
    // screen, where the pharmacist actually has a supplier invoice in hand
    // telling them what one holds. See `preservedLevels` below for what
    // happens to a larger unit a PO has already set up.
    baseUnit: 'Tablet',
    // Only meaningful when baseUnit === 'Other' — the real enum value
    // (Capsule/Sachet/Vial/Tube/Unit) hidden behind the simplified 4-option
    // selector so a pharmacist isn't shown 8 options up front, without
    // losing the precision of picking the right one.
    baseUnitOther: 'Capsule',
    basePrice: '',
    // Always counted in the base unit itself now — no "counted in Strip/Box"
    // selector, because the pharmacist adding a medicine has no supplier
    // invoice in hand yet to know what a Strip or Box even holds here.
    stockQty: '',
  });
  // The Strip/Box (or any other) levels a Purchase Order has already
  // configured for this medicine, if any — read-only from this form's point
  // of view. Carried through on save exactly as they came in, so editing a
  // medicine's name or price here can never silently erase a PO's pack-level
  // configuration. Empty for a brand-new medicine.
  const [preservedLevels, setPreservedLevels] = useState([]);
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [fieldErrors, setFieldErrors] = useState({ price: '', stock: '' });

  // ─── Salt dictionary ──────────────────────────────────────────────────────
  // What the MedZone database knows about this medicine's active ingredient,
  // shown read-only under the description for reference.
  const [saltInfo, setSaltInfo] = useState(null);
  const [saltLookupDone, setSaltLookupDone] = useState(false);
  // The exact text auto-filled into the description, or '' if nothing was.
  // Compared at save time: if the pharmacist kept it as-is, they are asked to
  // confirm it; if they rewrote it, it is their own wording and no longer
  // "auto-filled".
  const [autoFilledDescription, setAutoFilledDescription] = useState('');
  const [showAutofillConfirm, setShowAutofillConfirm] = useState(false);
  const [saltNames, setSaltNames] = useState([]);

  // Read inside the async lookup, which must decide against the CURRENT
  // description rather than whatever it was when the request left.
  const formRef = useRef(formData);
  const autoFilledRef = useRef('');
  useEffect(() => { formRef.current = formData; }, [formData]);
  useEffect(() => { autoFilledRef.current = autoFilledDescription; }, [autoFilledDescription]);
  // Guards against an earlier, slower lookup landing after a later one.
  const lookupSeq = useRef(0);

  const runSaltLookup = useCallback(async (genericName, medicineName) => {
    const seq = ++lookupSeq.current;
    const name = (genericName || '').trim();
    if (!name) {
      setSaltInfo(null);
      setSaltLookupDone(false);
      return;
    }
    try {
      const res = await saltInfoService.lookup(name, (medicineName || '').trim());
      if (seq !== lookupSeq.current) return;
      const info = res?.data || null;
      setSaltInfo(info);
      setSaltLookupDone(true);

      // Only ever fills a description that is EMPTY — or one that is still
      // exactly what we auto-filled earlier (so fixing the brand name or the
      // generic name refreshes it). A pharmacist's own wording is never
      // overwritten.
      const current = (formRef.current.description || '').trim();
      const untouched = current === '' || current === autoFilledRef.current.trim();
      if (info?.description && untouched) {
        setFormData((prev) => ({ ...prev, description: info.description }));
        setAutoFilledDescription(info.description);
      }
    } catch {
      if (seq === lookupSeq.current) {
        setSaltInfo(null);
        setSaltLookupDone(false);
      }
    }
  }, []);

  // ── Base unit -> the legacy strip/loose numbers ─────────────────────────
  //
  // The POS, checkout, storefront and FEFO all still read unitsPerStrip,
  // stockInStrips, stockLoose, stripPrice and loosePrice — deliberately (see
  // the RETIRING note on the Medicine model). So the form keeps producing
  // them, derived from what the pharmacist actually typed and from whatever
  // larger unit a Purchase Order has already configured, instead of asking
  // for them directly.
  //
  // Simplified 4-option selector; "Other" reveals the real enum value.
  const PRIMARY_BASE_UNITS = ['Tablet', 'Bottle', 'Ampoule'];
  const OTHER_BASE_UNITS = ['Capsule', 'Sachet', 'Vial', 'Tube', 'Unit'];
  const resolvedBaseUnit = formData.baseUnit === 'Other' ? formData.baseUnitOther : formData.baseUnit;

  // preservedLevels (Strip, Box, ...) are carried through byte-for-byte —
  // this form never edits their name, factor or price, only whether they're
  // present at all (they came from a Purchase Order, not from here).
  const packLevels = [
    {
      unitName: resolvedBaseUnit,
      factorFromBase: 1,
      price: Number(formData.basePrice) || 0,
      isPurchaseUnit: false,
      isSellingUnit: true,
    },
    ...preservedLevels,
  ].sort((a, b) => a.factorFromBase - b.factorFromBase);

  // Stock is always entered directly in the base unit now — there is no
  // "counted in Strip/Box" selector here, because a medicine being newly
  // added has no configured larger unit yet to count in.
  const stockInBase = Math.max(0, Math.round(Number(formData.stockQty) || 0));

  const stripLevel = preservedLevels.find((l) => l.unitName.toLowerCase() === 'strip');
  const derivedUnitsPerStrip = stripLevel ? stripLevel.factorFromBase : 1;
  const derivedStockInStrips = Math.floor(stockInBase / derivedUnitsPerStrip);
  const derivedStockLoose = stockInBase % derivedUnitsPerStrip;
  // The storefront price is the price of the unit a customer normally buys:
  // the strip where a Purchase Order has already configured one, otherwise
  // the base unit itself.
  const derivedStripPrice = stripLevel ? stripLevel.price : (Number(formData.basePrice) || 0);

  // Leaving the name field is the moment to work out what this medicine is.
  // Doing it here rather than at save means that by the time the pharmacist
  // has filled in batch, expiry, shelf and price and scrolled down to the
  // description, it is already sitting there waiting.
  //
  // A generic name the pharmacist set themselves always wins: the brand list
  // is a fallback for a blank field, never a correction to a filled one.
  const resolveFromName = useCallback(() => {
    const current = formRef.current;
    if (current.genericName.trim()) {
      // Already known. Refresh an auto-filled description, which opens with
      // the brand name and so goes stale when the name changes.
      if (autoFilledRef.current) runSaltLookup(current.genericName, current.name);
      return;
    }
    const salt = saltForBrand(current.name);
    if (!salt) return;
    setFormData((prev) => ({ ...prev, genericName: salt }));
    runSaltLookup(salt, current.name);
  }, [runSaltLookup]);

  // Every salt name and alias, once each. De-duplicated case-insensitively:
  // the dictionary lists "Levocetirizine" both as its own entry and as an
  // alias of Cetirizine, and a repeated suggestion is a repeated React key.
  const saltSuggestions = (() => {
    const seen = new Set();
    const list = [];
    for (const entry of saltNames) {
      for (const name of [entry.saltName, ...(entry.aliases || [])]) {
        const key = String(name || '').trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        list.push(name);
      }
    }
    return list;
  })();

  const resetSaltState = () => {
    lookupSeq.current += 1;
    setSaltInfo(null);
    setSaltLookupDone(false);
    setAutoFilledDescription('');
    setShowAutofillConfirm(false);
  };

  // Suggestions for the Generic Name field, fetched the first time the form
  // opens rather than on page load.
  useEffect(() => {
    if (!showModal || saltNames.length > 0) return undefined;
    let cancelled = false;
    saltInfoService.getNames()
      .then((res) => { if (!cancelled) setSaltNames(res?.data || []); })
      .catch(() => { /* suggestions are a convenience; the field still works */ });
    return () => { cancelled = true; };
  }, [showModal, saltNames.length]);
  const [saving, setSaving] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [showCatalogueModal, setShowCatalogueModal] = useState(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const { user } = useAuth();
  // Optimistic — flips the instant the pharmacist dismisses, without waiting
  // on the round trip, and never reverts even if that request fails to save
  // (re-showing a banner someone just dismissed is worse than it lingering
  // one extra session on a rare save failure).
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const showImportNudge = !loading && !nudgeDismissed && !user?.importNudgeDismissed && medicines.length < 5;
  const dismissImportNudge = () => {
    setNudgeDismissed(true);
    bulkImportService.dismissNudge().catch(() => {});
  };

  const categories = [
    'Pain Relief',
    'Antibiotics',
    'Vitamins',
    'First Aid',
    'Diabetes',
    'Heart',
    'Digestive',
    'Respiratory',
    'Skin Care',
    'Other',
  ];

  useEffect(() => {
    fetchMedicines();
  }, []);

  // Deep link from the Bulk Import done screen's "Review Pending Medicines"
  // button: /pharmacist/medicines?filter=needsReview — a client-side filter
  // over the already-loaded list, not a separate query, since this page has
  // no other filter mechanism to plug into yet.
  const needsReviewOnly = searchParams.get('filter') === 'needsReview';
  const visibleMedicines = needsReviewOnly ? medicines.filter((m) => m.needsReview) : medicines;
  const pendingReviewCount = medicines.filter((m) => m.needsReview).length;
  const clearNeedsReviewFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('filter');
    setSearchParams(next, { replace: true });
  };

  // Deep link from the expiry-alert bell: /pharmacist/medicines?edit=<id>
  // opens that medicine's edit modal once the list has loaded, then clears the
  // param so a refresh doesn't reopen it.
  useEffect(() => {
    const editId = searchParams.get('edit');
    if (!editId || medicines.length === 0) return;
    const match = medicines.find((m) => m._id === editId);
    if (match) handleEdit(match);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [medicines, searchParams]);

  const fetchMedicines = async () => {
    try {
      setLoading(true);
      const data = await medicineService.getMedicines();
      const medicinesArray = Array.isArray(data) ? data : data?.data || [];
      setMedicines(medicinesArray);
      setError('');
    } catch (err) {
      const msg = err?.message || err?.error || 'Failed to fetch medicines';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData({
      ...formData,
      [name]: type === 'checkbox' ? checked : value,
    });
    // Clear field error as user types
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  const validatePrice = (value) => {
    if (value === '' || value === null || value === undefined) return 'Price is required';
    const num = parseFloat(value);
    if (Number.isNaN(num)) return 'Price must be a valid number';
    if (num <= 0) return 'Price must be greater than 0';
    return '';
  };

  // One quantity, always counted in the base unit itself now.
  const validateStockFields = (values) => {
    const qty = Number(values.stockQty);
    if (values.stockQty === '' || !Number.isFinite(qty) || qty < 0) return 'Enter a stock quantity (0 or more)';
    if (!Number.isInteger(qty)) return 'Stock must be a whole number';
    if (qty <= 0) return 'Total stock must be greater than 0';
    return '';
  };

  const handlePriceBlur = () => {
    setFieldErrors((prev) => ({ ...prev, price: validatePrice(formData.basePrice) }));
  };

  const handleStockBlur = () => {
    setFieldErrors((prev) => ({ ...prev, stock: validateStockFields(formData) }));
  };



  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    setImageFile(file || null);
    if (file) {
      setImagePreview(URL.createObjectURL(file));
    } else {
      setImagePreview('');
    }
  };

  // `confirmedAutofill` is true only when called from the confirmation popup.
  const handleSubmit = async (e, confirmedAutofill = false) => {
    e?.preventDefault?.();
    if (saving) return;
    setError('');

    const priceErr = validatePrice(formData.basePrice);
    const stockErr = validateStockFields(formData);
    setFieldErrors({ price: priceErr, stock: stockErr });
    if (priceErr || stockErr) return;

    // Saving an auto-filled description unchanged is a claim that the wording
    // is right for this medicine, so it is confirmed explicitly first.
    const keptAutofill = autoFilledDescription !== ''
      && formData.description.trim() === autoFilledDescription.trim();
    if (keptAutofill && !confirmedAutofill) {
      setShowAutofillConfirm(true);
      return;
    }
    setShowAutofillConfirm(false);

    // infoVerified: true only on a confirmed auto-fill. An edit that leaves the
    // description exactly as it was keeps whatever the record already had;
    // any other description is the pharmacist's own and is not "verified
    // from the database".
    const loadedDescription = editingMedicine?.description || '';
    const infoVerified = confirmedAutofill && keptAutofill
      ? true
      : (editingMedicine && formData.description === loadedDescription
        ? !!editingMedicine.infoVerified
        : false);

    setSaving(true);
    try {
      // ===== BUILD FORMDATA (multipart) =====
      // Backend has image upload middleware, so it expects FormData, not JSON
      const payload = new FormData();
      payload.append('name', formData.name);
      payload.append('category', formData.category);
      // Batch F1 — the storefront price is the unit a customer normally buys:
      // the strip where one is configured, otherwise the base unit itself.
      payload.append('price', derivedStripPrice);
      // Batch A — stockQuantity is no longer sent; the server derives it from
      // these three so it can never drift out of sync with the real numbers.
      // All three are now DERIVED from the base-unit inputs rather than typed,
      // because the POS, checkout, storefront and FEFO still read them.
      payload.append('stockInStrips', derivedStockInStrips);
      payload.append('stockLoose', derivedStockLoose);
      payload.append('unitsPerStrip', derivedUnitsPerStrip);
      // The base-unit model itself. Sent as the real enum value even though
      // the pharmacist picked from the simplified 4-option selector.
      payload.append('baseUnit', resolvedBaseUnit);
      payload.append('packLevels', JSON.stringify(packLevels));
      payload.append('stockInBase', stockInBase);
      // The storefront price and the POS strip price are one number now. Sent
      // explicitly rather than relying on the backend's fallback, so an EDIT of
      // an older record whose two values had drifted apart is brought back in
      // line instead of quietly keeping the stale strip price.
      payload.append('stripPrice', derivedStripPrice);
      // Always sent, whether derived or hand-entered: leaving it out on an edit
      // would strand whatever the record held before.
      // The base-unit price and the legacy "loose price" are the same number.
      if (formData.basePrice !== '') {
        payload.append('loosePrice', Number(formData.basePrice));
      }
      payload.append('description', formData.description);
      payload.append('genericName', formData.genericName || '');
      payload.append('infoVerified', infoVerified);
      payload.append('prescriptionRequired', formData.prescriptionRequired);
      payload.append('isEmergency', formData.isEmergency);
      payload.append('isControlledDrug', formData.isControlledDrug);
      payload.append('expiryDate', formData.expiryDate);
      payload.append('batchNumber', formData.batchNumber || '');
      payload.append('rackLocation', formData.rackLocation || '');

      if (imageFile) {
        payload.append('image', imageFile);
      }

      if (editingMedicine) {
        await api.put(`/medicines/${editingMedicine._id}`, payload, {
          headers: { 'Content-Type': undefined }, // let browser set multipart boundary
        });
      } else {
        await api.post('/medicines/', payload, {
          headers: { 'Content-Type': undefined }, // let browser set multipart boundary
        });
      }

      fetchMedicines();
      closeModal();
    } catch (err) {
      // Log the full backend response so you can see exactly what it complained about
      console.error('Backend 400 details:', err.response?.data);
      const msg =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Failed to save medicine. Check browser console for backend details.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (medicine) => {
    setEditingMedicine(medicine);

    const units = medicine.unitsPerStrip || 1;
    const strip = medicine.stripPrice ?? medicine.price ?? '';

    // Read the base-unit shape back out. A record migrated from the old
    // fields already carries packLevels; one that predates the migration is
    // reconstructed from unitsPerStrip and the two prices so editing it does
    // not blank anything out.
    const stored = Array.isArray(medicine.packLevels) ? medicine.packLevels : [];
    const storedBase = stored.find((l) => l.factorFromBase === 1);
    const realBaseUnit = medicine.baseUnit || storedBase?.unitName || 'Tablet';
    const basePrice = storedBase?.price ?? medicine.loosePrice ?? (units === 1 ? strip : '');
    // Any larger unit (Strip, Box, ...) is a Purchase Order's, not this
    // form's — carried through untouched rather than shown as editable rows.
    const larger = stored.length > 0
      ? stored.filter((l) => l.factorFromBase > 1)
      : (units > 1
        ? [{ unitName: 'Strip', factorFromBase: units, price: strip, isPurchaseUnit: true, isSellingUnit: true }]
        : []);
    setPreservedLevels(larger);

    // The simplified 4-option selector: a real base unit outside
    // Tablet/Bottle/Ampoule opens as "Other", with the real value preselected
    // in the secondary dropdown — precision is never lost on an edit.
    const isPrimary = PRIMARY_BASE_UNITS.includes(realBaseUnit);

    // Stock is now always shown and edited directly in the base unit — no
    // "3 Strip" reconstruction, since a larger unit's factor is no longer
    // this form's concern to reason about.
    const totalBase = medicine.stockInBase
      ?? ((medicine.stockInStrips ?? 0) * units) + (medicine.stockLoose ?? 0);

    setFormData({
      name: medicine.name || '',
      baseUnit: isPrimary ? realBaseUnit : 'Other',
      baseUnitOther: isPrimary ? 'Capsule' : realBaseUnit,
      basePrice: basePrice === null ? '' : String(basePrice),
      stockQty: String(totalBase),
      prescriptionRequired: medicine.prescriptionRequired || false,
      isEmergency: medicine.isEmergency || false,
      isControlledDrug: medicine.isControlledDrug || false,
      category: medicine.category || 'Other',
      expiryDate: medicine.expiryDate ? medicine.expiryDate.split('T')[0] : '',
      batchNumber: medicine.batchNumber || '',
      rackLocation: medicine.rackLocation || '',
      description: medicine.description || '',
      genericName: medicine.genericName || '',
    });
    setImageFile(null);
    setImagePreview(medicine.image || '');
    resetSaltState();
    // The ref is read by the lookup; update it now rather than waiting for the
    // effect, so an existing description is seen before the response lands.
    formRef.current = { ...formRef.current, description: medicine.description || '' };
    autoFilledRef.current = '';
    setShowModal(true);
    if (medicine.genericName) runSaltLookup(medicine.genericName, medicine.name);
  };

  const handleDelete = async (id) => {
    const confirmed = await confirmAction({ title: 'Delete this medicine?', message: '', confirmText: 'Delete', cancelText: 'Cancel', danger: true });
    if (!confirmed) {
      return;
    }

    try {
      await medicineService.deleteMedicine(id);
      fetchMedicines();
    } catch (err) {
      const msg = err?.message || err?.error || 'Failed to delete medicine';
      setError(msg);
    }
  };

  // ── Bulk delete ────────────────────────────────────────────────────────
  const toggleSelectMode = () => {
    setSelectMode((v) => {
      if (v) setSelectedIds(new Set()); // turning select mode off clears any selection
      return !v;
    });
  };
  const toggleSelected = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  // Grabs everything CURRENTLY VISIBLE — respects the needsReview filter
  // when it's active, same list the grid itself renders.
  const selectAllVisible = () => setSelectedIds(new Set(visibleMedicines.map((m) => m._id)));
  const cancelSelection = () => setSelectedIds(new Set());

  const confirmBulkDelete = async () => {
    setBulkDeleting(true);
    try {
      const res = await medicineService.bulkDeleteMedicines([...selectedIds]);
      const { deletedCount = 0, excludedCount = 0 } = res?.data || {};
      showToast({
        title: 'Bulk delete complete',
        message: excludedCount > 0
          ? `${deletedCount} medicine${deletedCount === 1 ? '' : 's'} deleted. ${excludedCount} excluded — already sold, so removing ${excludedCount === 1 ? 'it' : 'them'} would break order history.`
          : `${deletedCount} medicine${deletedCount === 1 ? '' : 's'} deleted.`,
        variant: excludedCount > 0 ? 'warning' : 'success',
      });
      setShowBulkDeleteConfirm(false);
      setSelectedIds(new Set());
      setSelectMode(false);
      fetchMedicines();
    } catch (err) {
      setError(err?.message || 'Failed to delete the selected medicines');
      setShowBulkDeleteConfirm(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const openAddModal = () => {
    setEditingMedicine(null);
    setFormData({
      name: '',
      prescriptionRequired: false,
      isEmergency: false,
      isControlledDrug: false,
      category: 'Other',
      expiryDate: '',
      batchNumber: '',
      rackLocation: '',
      description: '',
      genericName: '',
      baseUnit: 'Tablet',
      baseUnitOther: 'Capsule',
      basePrice: '',
      stockQty: '',
    });
    setPreservedLevels([]);
    setImageFile(null);
    setImagePreview('');
    resetSaltState();
    setShowModal(true);
  };

  const closeModal = () => {
    resetSaltState();
    setShowModal(false);
    setEditingMedicine(null);
    setError('');
    setImageFile(null);
    setImagePreview('');
    setFieldErrors({ price: '', stock: '' });
  };

  return (
    <>
      <div className="pharmacist-container" style={selectMode && selectedIds.size > 0 ? { paddingBottom: 72 } : undefined}>
        <div className="page-header">
          <h2>Manage Medicines</h2>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button onClick={() => setShowCatalogueModal(true)} className="btn-secondary">
              📋 Add from Catalogue
            </button>
            <button onClick={openAddModal} className="btn-primary">
              + Add New Medicine
            </button>
            <button onClick={() => setShowBulkImportModal(true)} className="btn-secondary">
              📥 Bulk Import
            </button>
            <button onClick={toggleSelectMode} className={selectMode ? 'btn-primary' : 'btn-secondary'}>
              {selectMode ? '✕ Cancel Select' : '☑ Select'}
            </button>
          </div>
        </div>

        {selectMode && (
          <div className="bulk-select-toolbar">
            <button className="btn-secondary btn-xs" onClick={selectAllVisible} disabled={visibleMedicines.length === 0}>
              Select All ({visibleMedicines.length})
            </button>
            {selectedIds.size > 0 && (
              <button className="bulk-select-clear" onClick={cancelSelection}>Clear selection</button>
            )}
          </div>
        )}

        {error && <div className="error-message">{error}</div>}

        {/* Computed straight from the already-loaded `medicines` state, so it
            updates the instant a review action (or fetchMedicines() after
            one) changes that list — no separate fetch, no manual refresh.
            Suppressed while the needsReview filter is already active below,
            so the pharmacist isn't told the same thing twice. */}
        {!loading && !needsReviewOnly && pendingReviewCount > 0 && (
          <div className="verification-banner">
            <span className="verification-banner-icon">⚠️</span>
            <span>
              {pendingReviewCount} medicine{pendingReviewCount === 1 ? '' : 's'} need{pendingReviewCount === 1 ? 's' : ''} your review before customers can see {pendingReviewCount === 1 ? 'it' : 'them'}.
            </span>
            <button
              className="bulk-import-nudge-link"
              onClick={() => setSearchParams({ filter: 'needsReview' }, { replace: true })}
              style={{ marginLeft: 'auto' }}
            >
              Review Now
            </button>
          </div>
        )}

        {showImportNudge && (
          <div className="verification-banner">
            <span className="verification-banner-icon">📥</span>
            <span>
              Starting fresh? Import your existing inventory in minutes.{' '}
              <button
                className="bulk-import-nudge-link"
                onClick={() => setShowBulkImportModal(true)}
              >
                Import
              </button>
            </span>
            <button
              className="modal-close"
              aria-label="Dismiss"
              onClick={dismissImportNudge}
              style={{ marginLeft: 'auto' }}
            >
              &times;
            </button>
          </div>
        )}

        {!loading && needsReviewOnly && (
          <div className="verification-banner">
            <span className="verification-banner-icon">⚠️</span>
            <span>
              Showing {visibleMedicines.length} medicine{visibleMedicines.length === 1 ? '' : 's'} pending your review.
            </span>
            <button
              className="bulk-import-nudge-link"
              onClick={clearNeedsReviewFilter}
              style={{ marginLeft: 'auto' }}
            >
              Show all medicines
            </button>
          </div>
        )}

        {loading ? (
          <div className="skeleton-grid">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div className="skeleton-card" key={i}>
                <div className="skeleton-image"></div>
                <div className="skeleton-title"></div>
                <div className="skeleton-line short"></div>
                <div className="skeleton-line medium"></div>
                <div className="skeleton-line long"></div>
              </div>
            ))}
          </div>
        ) : visibleMedicines.length === 0 ? (
          <div className="empty-state">
            {needsReviewOnly ? (
              <>
                <p>Nothing pending review right now.</p>
                <button onClick={clearNeedsReviewFilter} className="btn-secondary">Show all medicines</button>
              </>
            ) : (
              <>
                <p>No medicines added yet.</p>
                <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button onClick={() => setShowCatalogueModal(true)} className="btn-secondary">
                    📋 Browse Catalogue
                  </button>
                  <button onClick={openAddModal} className="btn-primary">
                    Add Your First Medicine
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="medicines-grid">
            {visibleMedicines.map((medicine) => (
              <div key={medicine._id} className={`medicine-card${selectMode && selectedIds.has(medicine._id) ? ' medicine-card-selected' : ''}`}>
                {selectMode && (
                  <label className="medicine-select-checkbox" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(medicine._id)}
                      onChange={() => toggleSelected(medicine._id)}
                    />
                  </label>
                )}
                <div className="medicine-image">
                  <MedicineImage src={getMedicineImage(medicine)} alt={medicine.name} />
                </div>
                <div className="medicine-content">
                  <h3>{medicine.name}</h3>
                  {(medicine.prescriptionRequired || medicine.isEmergency) && (
                    <div className="medicine-badge-strip">
                      {medicine.prescriptionRequired && (
                        <span className="badge-rx">Rx</span>
                      )}
                      {medicine.isEmergency && (
                        <span className="badge-emergency">⚡ Emergency</span>
                      )}
                    </div>
                  )}
                  <p className="medicine-category">{medicine.category}</p>
                  {medicine.description && (
                    <p className="medicine-description">{medicine.description}</p>
                  )}

                  <div className="medicine-details">
                    <div className="detail-item">
                      <span className="label">Price:</span>
                      <span className="value">Rs. {medicine.price}</span>
                    </div>
                    <div className="detail-item">
                      <span className="label">Stock:</span>
                      {(() => {
                        // Batch F2 — the clearest combination of this
                        // medicine's own units, computed fresh every render
                        // (utils/packLevels.js), never a raw base-unit count.
                        // reorderThresholdBase (0 = off) is the pharmacist's
                        // own low-stock line for THIS medicine; a medicine
                        // that hasn't set one falls back to the old <=2 rule
                        // so nothing regresses for it.
                        const stockInBase = medicine.stockInBase ?? medicine.stockQuantity ?? 0;
                        const threshold = medicine.reorderThresholdBase > 0 ? medicine.reorderThresholdBase : 2;
                        const isLow = stockInBase > 0 && stockInBase <= threshold;
                        const isOut = stockInBase === 0;
                        return (
                          <span className={`value ${isLow || isOut ? 'low-stock' : ''}`}>
                            {formatStock(stockInBase, effectivePackLevels(medicine))}
                            {isLow && ' ⚠ Low Stock'}
                            {isOut && ' ❌ Out of Stock'}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="detail-item">
                      <span className="label">Expiry:</span>
                      <span className={`value ${expiryClass(daysUntilExpiry(medicine.expiryDate))}`}>
                        {medicine.expiryDate
                          ? new Date(medicine.expiryDate).toLocaleDateString()
                          : 'N/A'}
                        {(() => {
                          const d = daysUntilExpiry(medicine.expiryDate);
                          if (d === null) return null;
                          if (d < 0) return ' ⚠ Expired';
                          if (d <= 7) return ` ⚠ ${d}d left — hidden from customers`;
                          if (d <= 30) return ` ⚠ ${d}d left`;
                          return null;
                        })()}
                      </span>
                    </div>
                    <div className="detail-item">
                      <span className="label">Prescription:</span>
                      <span
                        className={`badge ${medicine.prescriptionRequired ? 'badge-required' : 'badge-not-required'
                          }`}
                      >
                        {medicine.prescriptionRequired ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                  </div>

                  <div className="medicine-actions">
                    <button onClick={() => handleEdit(medicine)} className="btn-edit">
                      Edit
                    </button>
                    <button onClick={() => handleDelete(medicine._id)} className="btn-delete">
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {selectMode && selectedIds.size > 0 && (
          <div className="bulk-select-bar">
            <span className="bulk-select-bar-text">
              {selectedIds.size} medicine{selectedIds.size === 1 ? '' : 's'} selected
            </span>
            <div className="bulk-select-bar-actions">
              <button className="btn-secondary" onClick={cancelSelection}>Cancel</button>
              <button className="btn-danger" onClick={() => setShowBulkDeleteConfirm(true)}>
                Delete Selected
              </button>
            </div>
          </div>
        )}

        {showBulkDeleteConfirm && (
          <div className="salt-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="bulk-delete-confirm-title">
            <div className="salt-confirm">
              <h3 id="bulk-delete-confirm-title">Delete {selectedIds.size} medicine{selectedIds.size === 1 ? '' : 's'}?</h3>
              <p>
                This can&apos;t be undone. Any medicine in the selection that has already been sold will be
                excluded automatically — deleting it would break order history and profit reports.
              </p>
              <div className="salt-confirm-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowBulkDeleteConfirm(false)} disabled={bulkDeleting}>
                  Cancel
                </button>
                <button type="button" className="btn-danger" onClick={confirmBulkDelete} disabled={bulkDeleting}>
                  {bulkDeleting ? 'Deleting…' : `Delete ${selectedIds.size}`}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Catalogue search + "Add to my inventory" modal (Feature #1) */}
        {showCatalogueModal && (
          <MasterCatalogueModal
            onClose={() => setShowCatalogueModal(false)}
            onAdded={() => {
              setShowCatalogueModal(false);
              fetchMedicines();
            }}
          />
        )}

        {/* Bulk Import (Batch G1) — upload, match, review. Batch G2 will add
            the actual commit-to-inventory step. */}
        {showBulkImportModal && (
          <BulkImportModal
            onClose={() => { setShowBulkImportModal(false); fetchMedicines(); }}
            // Commit already shows its own results/undo screen inside the
            // modal — refresh the list in the background rather than closing
            // out from under the pharmacist before they've seen it.
            onCommitted={() => fetchMedicines()}
          />
        )}

        {/* Add/Edit Medicine Modal */}
        {showModal && (
          <div className="modal-overlay" onClick={closeModal}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>{editingMedicine ? 'Edit Medicine' : 'Add New Medicine'}</h3>
                <button onClick={closeModal} className="modal-close">
                  &times;
                </button>
              </div>

              <form onSubmit={handleSubmit} className="medicine-form">
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="name">Medicine Name *</label>
                    <input
                      type="text"
                      id="name"
                      name="name"
                      value={formData.name}
                      onChange={handleInputChange}
                      onBlur={resolveFromName}
                      required
                      placeholder="Enter medicine name"
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="category">Category *</label>
                    <select
                      id="category"
                      name="category"
                      value={formData.category}
                      onChange={handleInputChange}
                      required
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* The active ingredient. It is what links this medicine to
                    the MedZone salt dictionary — patient information, and the
                    auto-filled description, both come through it. */}
                <div className="form-group">
                  <label htmlFor="genericName">Generic Name (Salt)</label>
                  <input
                    type="text"
                    id="genericName"
                    name="genericName"
                    list="salt-name-options"
                    value={formData.genericName}
                    onChange={handleInputChange}
                    onBlur={() => runSaltLookup(formData.genericName, formData.name)}
                    placeholder="e.g. Paracetamol"
                    autoComplete="off"
                  />
                  <datalist id="salt-name-options">
                    {saltSuggestions.map((n) => <option key={n} value={n} />)}
                  </datalist>
                  {formData.genericName.trim() !== '' && saltLookupDone && (
                    <span className={`salt-match ${saltInfo ? 'found' : 'missing'}`}>
                      {saltInfo
                        ? `✓ Found in the MedZone medicine database — ${saltInfo.saltName}`
                        : 'Not in the MedZone medicine database yet'}
                    </span>
                  )}
                </div>

                {/* Simplified Add form — the pharmacist picks only the
                    smallest thing a customer can buy and prices/stocks THAT.
                    A larger purchase unit (Strip, Box) is configured later,
                    at Purchase Order time, where the supplier invoice actually
                    says what one holds — see Purchases.jsx. If this medicine
                    already has one (preservedLevels), it rides along untouched
                    in the packLevels this form submits; nothing here can see
                    or edit it. */}
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="baseUnit">Base Unit *</label>
                    <select
                      id="baseUnit"
                      name="baseUnit"
                      value={formData.baseUnit}
                      onChange={handleInputChange}
                      required
                    >
                      <option value="Tablet">Tablet</option>
                      <option value="Bottle">Bottle</option>
                      <option value="Ampoule">Ampoule</option>
                      <option value="Other">Other</option>
                    </select>
                    <span className="catalogue-field-hint">
                      The smallest thing a customer can buy.
                    </span>
                  </div>

                  {/* Only shown for "Other" — the real, more specific enum
                      value, so a capsule or a sachet medicine is never just
                      labelled the generic "Other" in the database. */}
                  {formData.baseUnit === 'Other' && (
                    <div className="form-group">
                      <label htmlFor="baseUnitOther">Which kind?</label>
                      <select
                        id="baseUnitOther"
                        name="baseUnitOther"
                        value={formData.baseUnitOther}
                        onChange={handleInputChange}
                      >
                        {OTHER_BASE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </div>
                  )}

                  <div className="form-group">
                    <label htmlFor="basePrice">Price for one {resolvedBaseUnit} (Rs.) *</label>
                    <input
                      type="number"
                      id="basePrice"
                      name="basePrice"
                      value={formData.basePrice}
                      onChange={handleInputChange}
                      onBlur={handlePriceBlur}
                      required
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      style={fieldErrors.price ? { borderColor: '#dc2626' } : undefined}
                    />
                    {fieldErrors.price && (
                      <span style={{ color: '#dc2626', fontSize: '0.85rem', marginTop: '4px', display: 'block' }}>
                        {fieldErrors.price}
                      </span>
                    )}
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="stockQty">Stock Quantity * ({resolvedBaseUnit}s)</label>
                    <input
                      type="number"
                      id="stockQty"
                      name="stockQty"
                      value={formData.stockQty}
                      onChange={handleInputChange}
                      onBlur={handleStockBlur}
                      required
                      min="0"
                      placeholder="0"
                      style={fieldErrors.stock ? { borderColor: '#dc2626' } : undefined}
                    />
                    {fieldErrors.stock && (
                      <span style={{ color: '#dc2626', fontSize: '0.85rem', marginTop: '4px', display: 'block' }}>
                        {fieldErrors.stock}
                      </span>
                    )}
                    {preservedLevels.length > 0 && (
                      <span className="catalogue-field-hint">
                        Also configured to sell as {preservedLevels.map((l) => l.unitName).join(', ')} —
                        set on a Purchase Order, unaffected by this form.
                      </span>
                    )}
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="expiryDate">Expiry Date *</label>
                    <input
                      type="date"
                      id="expiryDate"
                      name="expiryDate"
                      value={formData.expiryDate}
                      onChange={handleInputChange}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="batchNumber">Batch Number</label>
                    <input
                      type="text"
                      id="batchNumber"
                      name="batchNumber"
                      value={formData.batchNumber || ''}
                      onChange={handleInputChange}
                      placeholder="e.g. BATCH-2026-A (optional)"
                    />
                  </div>

                  {/* Where it physically sits. Shown to the cashier at the
                      till so they are not hunting the shelves mid-sale. */}
                  <div className="form-group">
                    <label htmlFor="rackLocation">Rack/Shelf Location</label>
                    <input
                      type="text"
                      id="rackLocation"
                      name="rackLocation"
                      value={formData.rackLocation || ''}
                      onChange={handleInputChange}
                      placeholder="e.g. A3-S2 (optional)"
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="image">Medicine Image</label>
                    <input
                      type="file"
                      id="image"
                      accept="image/*"
                      capture="environment"
                      onChange={handleImageChange}
                    />
                    {imagePreview && (
                      <div style={{ marginTop: '8px' }}>
                        <MedicineImage
                          src={imagePreview}
                          alt="Preview"
                          style={{
                            width: '100%',
                            maxWidth: '180px',
                            borderRadius: '8px',
                            border: '1px solid #e5e7eb',
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="description">Description</label>
                  <textarea
                    id="description"
                    name="description"
                    value={formData.description}
                    onChange={handleInputChange}
                    rows="3"
                    placeholder="Enter medicine description (optional)"
                  />
                  {autoFilledDescription !== ''
                    && formData.description.trim() === autoFilledDescription.trim() && (
                    <span className="salt-autofill-note">
                      Auto-filled from the MedZone medicine database. You'll be asked to confirm it on save.
                    </span>
                  )}
                </div>

                {/* Reference only — not saved from here and not editable. It
                    shows what customers will see on this medicine's page. */}
                {saltInfo && (
                  <div className="salt-reference" aria-label="MedZone medicine database reference">
                    <div className="salt-reference-head">
                      <span>MedZone medicine database</span>
                      <span className="salt-reference-salt">
                        {saltInfo.saltName}{saltInfo.drugClass ? ` · ${saltInfo.drugClass}` : ''}
                      </span>
                    </div>
                    {saltInfo.uses.length > 0 && (
                      <div className="salt-reference-block">
                        <h4>Uses</h4>
                        <ul>{saltInfo.uses.map((u) => <li key={u}>{u}</li>)}</ul>
                      </div>
                    )}
                    {saltInfo.sideEffects.length > 0 && (
                      <div className="salt-reference-block">
                        <h4>Side effects</h4>
                        <ul>{saltInfo.sideEffects.map((u) => <li key={u}>{u}</li>)}</ul>
                      </div>
                    )}
                    {saltInfo.pregnancyWarning && (
                      <div className="salt-reference-block">
                        <h4>Pregnancy</h4>
                        <p>{saltInfo.pregnancyWarning}</p>
                      </div>
                    )}
                    {saltInfo.warnings.length > 0 && (
                      <div className="salt-reference-block">
                        <h4>Warnings</h4>
                        <ul>{saltInfo.warnings.map((u) => <li key={u}>{u}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="toggle-card-row">
                  <label
                    className={`toggle-card toggle-card-rx ${formData.prescriptionRequired ? 'checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      name="prescriptionRequired"
                      checked={formData.prescriptionRequired}
                      onChange={handleInputChange}
                    />
                    <span className="toggle-card-icon" aria-hidden="true">🅁</span>
                    <span className="toggle-card-label">Prescription Required</span>
                  </label>

                  {/* The manual form never exposed this before — Add from
                      Catalogue already did. Closing that gap here so a
                      manually-added controlled drug can be flagged at
                      creation instead of needing a separate edit. */}
                  <label
                    className={`toggle-card toggle-card-emergency ${formData.isControlledDrug ? 'checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      name="isControlledDrug"
                      checked={formData.isControlledDrug}
                      onChange={handleInputChange}
                    />
                    <span className="toggle-card-icon" aria-hidden="true">🔒</span>
                    <span className="toggle-card-label">Controlled Drug</span>
                  </label>

                  <label
                    className={`toggle-card toggle-card-emergency ${formData.isEmergency ? 'checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      name="isEmergency"
                      checked={formData.isEmergency}
                      onChange={handleInputChange}
                    />
                    <span className="toggle-card-icon" aria-hidden="true">⚠</span>
                    <span className="toggle-card-label">Emergency Medicine</span>
                  </label>
                </div>

                <div className="modal-actions">
                  <button type="button" onClick={closeModal} className="btn-secondary" disabled={saving}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={saving}>
                    {saving ? 'Saving...' : editingMedicine ? 'Update Medicine' : 'Add Medicine'}
                  </button>
                </div>
              </form>

              {showAutofillConfirm && (
                <div className="salt-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="salt-confirm-title">
                  <div className="salt-confirm">
                    <h3 id="salt-confirm-title">Confirm description</h3>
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
                        onClick={() => handleSubmit(null, true)}
                        disabled={saving}
                      >
                        {saving ? 'Saving…' : 'Yes'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default Medicines;
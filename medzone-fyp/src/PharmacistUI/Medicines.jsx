import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import medicineService from '../services/medicine.service';
import api from '../services/api'; // direct access for FormData uploads
import MedicineImage from '../components/MedicineImage';
import { getMedicineImage } from '../utils/getMedicineImage';
import MasterCatalogueModal from './MasterCatalogueModal';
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
    price: '',
    // Batch A — Loose + Strip. Two tiers only, no third "Pack" tier. Stock is
    // no longer entered as one flat number: the server derives the legacy
    // stockQuantity from these (stockInStrips * unitsPerStrip + stockLoose)
    // so the storefront/CEO dashboards keep reading an accurate total.
    stockInStrips: '',
    stockLoose: '0',
    unitsPerStrip: '1',
    // Optional — the backend falls back to `price` above when left blank, so
    // a medicine that only ever sells one way doesn't need the same number
    // entered twice.
    stripPrice: '',
    sellableLoose: false,
    loosePrice: '',
    prescriptionRequired: false,
    isEmergency: false,
    category: 'Other',
    expiryDate: '',
    description: '',
    batchNumber: '',
    rackLocation: '',
  });
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [fieldErrors, setFieldErrors] = useState({ price: '', stock: '', loosePrice: '' });
  const [saving, setSaving] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [showCatalogueModal, setShowCatalogueModal] = useState(false);

  const categories = [
    'Pain Relief',
    'Antibiotics',
    'Vitamins',
    'First Aid',
    'Diabetes',
    'Heart',
    'Digestive',
    'Respiratory',
    'Other',
  ];

  useEffect(() => {
    fetchMedicines();
  }, []);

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

  // Batch A — one combined check across all three stock fields, since
  // "total stock must be > 0" only makes sense read together (0 strips +
  // 5 loose is fine; 0 + 0 is not).
  const validateStockFields = (values) => {
    const strips = parseInt(values.stockInStrips, 10);
    const loose = parseInt(values.stockLoose, 10);
    const units = parseInt(values.unitsPerStrip, 10);
    if (values.stockInStrips === '' || Number.isNaN(strips) || strips < 0) return 'Enter whole strips (0 or more)';
    if (values.stockLoose === '' || Number.isNaN(loose) || loose < 0) return 'Enter loose units (0 or more)';
    if (values.unitsPerStrip === '' || Number.isNaN(units) || units < 1) return 'Units per strip must be at least 1';
    if (strips * units + loose <= 0) return 'Total stock must be greater than 0';
    return '';
  };

  const validateLoosePrice = (values) => {
    if (!values.sellableLoose) return '';
    const num = parseFloat(values.loosePrice);
    if (values.loosePrice === '' || Number.isNaN(num) || num <= 0) {
      return 'Loose price is required when Sellable Loose is on';
    }
    return '';
  };

  const handlePriceBlur = () => {
    setFieldErrors((prev) => ({ ...prev, price: validatePrice(formData.price) }));
  };

  const handleStockBlur = () => {
    setFieldErrors((prev) => ({ ...prev, stock: validateStockFields(formData) }));
  };

  const handleLoosePriceBlur = () => {
    setFieldErrors((prev) => ({ ...prev, loosePrice: validateLoosePrice(formData) }));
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setError('');

    // Validate price, the strip/loose stock fields, and loose price (only
    // when Sellable Loose is on).
    const priceErr = validatePrice(formData.price);
    const stockErr = validateStockFields(formData);
    const loosePriceErr = validateLoosePrice(formData);
    setFieldErrors({ price: priceErr, stock: stockErr, loosePrice: loosePriceErr });
    if (priceErr || stockErr || loosePriceErr) return;

    setSaving(true);
    try {
      // ===== BUILD FORMDATA (multipart) =====
      // Backend has image upload middleware, so it expects FormData, not JSON
      const payload = new FormData();
      payload.append('name', formData.name);
      payload.append('category', formData.category);
      payload.append('price', formData.price);
      // Batch A — stockQuantity is no longer sent; the server derives it from
      // these three so it can never drift out of sync with the real numbers.
      payload.append('stockInStrips', formData.stockInStrips);
      payload.append('stockLoose', formData.stockLoose);
      payload.append('unitsPerStrip', formData.unitsPerStrip);
      if (formData.stripPrice !== '') payload.append('stripPrice', formData.stripPrice);
      payload.append('sellableLoose', formData.sellableLoose);
      if (formData.sellableLoose && formData.loosePrice !== '') {
        payload.append('loosePrice', formData.loosePrice);
      }
      payload.append('description', formData.description);
      payload.append('prescriptionRequired', formData.prescriptionRequired);
      payload.append('isEmergency', formData.isEmergency);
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
    setFormData({
      name: medicine.name || '',
      price: medicine.price || '',
      // Prefilled from whatever this medicine already has — a catalogue-
      // sourced medicine already carries real values here from Feature #1's
      // /medicines/from-master flow, not the schema defaults.
      stockInStrips: medicine.stockInStrips ?? 0,
      stockLoose: medicine.stockLoose ?? 0,
      unitsPerStrip: medicine.unitsPerStrip ?? 1,
      stripPrice: medicine.stripPrice ?? '',
      sellableLoose: medicine.sellableLoose || false,
      loosePrice: medicine.loosePrice ?? '',
      prescriptionRequired: medicine.prescriptionRequired || false,
      isEmergency: medicine.isEmergency || false,
      category: medicine.category || 'Other',
      expiryDate: medicine.expiryDate ? medicine.expiryDate.split('T')[0] : '',
      batchNumber: medicine.batchNumber || '',
      rackLocation: medicine.rackLocation || '',
      description: medicine.description || '',
    });
    setImageFile(null);
    setImagePreview(medicine.image || '');
    setShowModal(true);
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this medicine?')) {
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

  const openAddModal = () => {
    setEditingMedicine(null);
    setFormData({
      name: '',
      price: '',
      stockInStrips: '',
      stockLoose: '0',
      unitsPerStrip: '1',
      stripPrice: '',
      sellableLoose: false,
      loosePrice: '',
      prescriptionRequired: false,
      isEmergency: false,
      category: 'Other',
      expiryDate: '',
      batchNumber: '',
      rackLocation: '',
      description: '',
    });
    setImageFile(null);
    setImagePreview('');
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingMedicine(null);
    setError('');
    setImageFile(null);
    setImagePreview('');
    setFieldErrors({ price: '', stock: '', loosePrice: '' });
  };

  return (
    <>
      <div className="pharmacist-container">
        <div className="page-header">
          <h2>Manage Medicines</h2>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button onClick={() => setShowCatalogueModal(true)} className="btn-secondary">
              📋 Add from Catalogue
            </button>
            <button onClick={openAddModal} className="btn-primary">
              + Add New Medicine
            </button>
          </div>
        </div>

        {error && <div className="error-message">{error}</div>}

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
        ) : medicines.length === 0 ? (
          <div className="empty-state">
            <p>No medicines added yet.</p>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button onClick={() => setShowCatalogueModal(true)} className="btn-secondary">
                📋 Browse Catalogue
              </button>
              <button onClick={openAddModal} className="btn-primary">
                Add Your First Medicine
              </button>
            </div>
          </div>
        ) : (
          <div className="medicines-grid">
            {medicines.map((medicine) => (
              <div key={medicine._id} className="medicine-card">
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
                      <span
                        className={`value ${(medicine.stockQuantity ?? 0) <= 2 ? 'low-stock' : ''
                          }`}
                      >
                        {medicine.stockQuantity ?? 0} units
                        {(medicine.stockQuantity ?? 0) <= 2 &&
                          (medicine.stockQuantity ?? 0) > 0 &&
                          ' ⚠ Low Stock'}
                        {(medicine.stockQuantity ?? 0) === 0 && ' ❌ Out of Stock'}
                      </span>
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

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="price">Price (Rs.) *</label>
                    <input
                      type="number"
                      id="price"
                      name="price"
                      value={formData.price}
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
                    <span style={{ color: '#6b7280', fontSize: '0.8rem', marginTop: '4px', display: 'block' }}>
                      Used by the online storefront — unchanged by Loose + Strip below.
                    </span>
                  </div>

                  <div className="form-group">
                    <label htmlFor="unitsPerStrip">Units per Strip *</label>
                    <input
                      type="number"
                      id="unitsPerStrip"
                      name="unitsPerStrip"
                      value={formData.unitsPerStrip}
                      onChange={handleInputChange}
                      onBlur={handleStockBlur}
                      required
                      min="1"
                      placeholder="1"
                    />
                  </div>
                </div>

                {/* Batch A — Loose + Strip. Two tiers only: a whole box is
                    just N strips, never a separate third tier. */}
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="stockInStrips">Stock (Strips) *</label>
                    <input
                      type="number"
                      id="stockInStrips"
                      name="stockInStrips"
                      value={formData.stockInStrips}
                      onChange={handleInputChange}
                      onBlur={handleStockBlur}
                      required
                      min="0"
                      placeholder="0"
                      style={fieldErrors.stock ? { borderColor: '#dc2626' } : undefined}
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="stockLoose">Stock (Loose)</label>
                    <input
                      type="number"
                      id="stockLoose"
                      name="stockLoose"
                      value={formData.stockLoose}
                      onChange={handleInputChange}
                      onBlur={handleStockBlur}
                      min="0"
                      placeholder="0"
                      style={fieldErrors.stock ? { borderColor: '#dc2626' } : undefined}
                    />
                    {fieldErrors.stock && (
                      <span style={{ color: '#dc2626', fontSize: '0.85rem', marginTop: '4px', display: 'block' }}>
                        {fieldErrors.stock}
                      </span>
                    )}
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="stripPrice">Strip Price (Rs.)</label>
                    <input
                      type="number"
                      id="stripPrice"
                      name="stripPrice"
                      value={formData.stripPrice}
                      onChange={handleInputChange}
                      min="0"
                      step="0.01"
                      placeholder={`Defaults to Rs. ${formData.price || '0.00'}`}
                    />
                    <span style={{ color: '#6b7280', fontSize: '0.8rem', marginTop: '4px', display: 'block' }}>
                      Charged at the in-person POS. Leave blank to reuse Price above.
                    </span>
                  </div>

                  <div className="form-group">
                    <label htmlFor="loosePrice">Loose Price (Rs.){formData.sellableLoose ? ' *' : ''}</label>
                    <input
                      type="number"
                      id="loosePrice"
                      name="loosePrice"
                      value={formData.loosePrice}
                      onChange={handleInputChange}
                      onBlur={handleLoosePriceBlur}
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      disabled={!formData.sellableLoose}
                      style={fieldErrors.loosePrice ? { borderColor: '#dc2626' } : undefined}
                    />
                    {fieldErrors.loosePrice && (
                      <span style={{ color: '#dc2626', fontSize: '0.85rem', marginTop: '4px', display: 'block' }}>
                        {fieldErrors.loosePrice}
                      </span>
                    )}
                  </div>
                </div>

                <div className="toggle-card-row">
                  <label
                    className={`toggle-card toggle-card-rx ${formData.sellableLoose ? 'checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      name="sellableLoose"
                      checked={formData.sellableLoose}
                      onChange={handleInputChange}
                    />
                    <span className="toggle-card-icon" aria-hidden="true">💊</span>
                    <span className="toggle-card-label">Sellable Loose</span>
                  </label>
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
                </div>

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
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default Medicines;
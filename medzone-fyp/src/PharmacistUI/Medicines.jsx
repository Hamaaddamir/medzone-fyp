import { useState, useEffect } from 'react';
import medicineService from '../services/medicine.service';
import api from '../services/api'; // <-- ADDED: direct access for FormData
import "./pharmacist.css";

function Medicines() {
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingMedicine, setEditingMedicine] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    price: '',
    stockQuantity: '',
    prescriptionRequired: false,
    isEmergency: false,
    category: 'Other',
    expiryDate: '',
    description: '',
  });
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [fieldErrors, setFieldErrors] = useState({ price: '', stockQuantity: '' });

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

  const validateStockQuantity = (value) => {
    if (value === '' || value === null || value === undefined) return 'Stock quantity is required';
    const num = parseInt(value, 10);
    if (Number.isNaN(num)) return 'Stock quantity must be a valid number';
    if (num <= 0) return 'Stock quantity must be greater than 0';
    return '';
  };

  const handlePriceBlur = () => {
    setFieldErrors((prev) => ({ ...prev, price: validatePrice(formData.price) }));
  };

  const handleStockBlur = () => {
    setFieldErrors((prev) => ({ ...prev, stockQuantity: validateStockQuantity(formData.stockQuantity) }));
  };

  const getMediaUrl = (url) => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `http://localhost:5000${url}`;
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
    setError('');

    // Validate price and stock quantity
    const priceErr = validatePrice(formData.price);
    const stockErr = validateStockQuantity(formData.stockQuantity);
    setFieldErrors({ price: priceErr, stockQuantity: stockErr });
    if (priceErr || stockErr) return;

    try {
      // ===== BUILD FORMDATA (multipart) =====
      // Backend has image upload middleware, so it expects FormData, not JSON
      const payload = new FormData();
      payload.append('name', formData.name);
      payload.append('category', formData.category);
      payload.append('price', formData.price);
      payload.append('stockQuantity', formData.stockQuantity);
      payload.append('description', formData.description);
      payload.append('prescriptionRequired', formData.prescriptionRequired);
      payload.append('isEmergency', formData.isEmergency);
      payload.append('expiryDate', formData.expiryDate);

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
    }
  };

  const handleEdit = (medicine) => {
    setEditingMedicine(medicine);
    setFormData({
      name: medicine.name || '',
      price: medicine.price || '',
      stockQuantity: medicine.stockQuantity || medicine.stock || '',
      prescriptionRequired: medicine.prescriptionRequired || false,
      isEmergency: medicine.isEmergency || false,
      category: medicine.category || 'Other',
      expiryDate: medicine.expiryDate ? medicine.expiryDate.split('T')[0] : '',
      description: medicine.description || '',
    });
    setImageFile(null);
    setImagePreview(getMediaUrl(medicine.image || ''));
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
      stockQuantity: '',
      prescriptionRequired: false,
      isEmergency: false,
      category: 'Other',
      expiryDate: '',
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
    setFieldErrors({ price: '', stockQuantity: '' });
  };

  return (
    <>
      <div className="pharmacist-container">
        <div className="page-header">
          <h2>Manage Medicines</h2>
          <button onClick={openAddModal} className="btn-primary">
            + Add New Medicine
          </button>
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
            <button onClick={openAddModal} className="btn-primary">
              Add Your First Medicine
            </button>
          </div>
        ) : (
          <div className="medicines-grid">
            {medicines.map((medicine) => (
              <div key={medicine._id} className="medicine-card">
                {medicine.image && (
                  <div className="medicine-image">
                    <img src={getMediaUrl(medicine.image)} alt={medicine.name} />
                  </div>
                )}
                <div className="medicine-content">
                  <h3>
                    {medicine.name}
                    {medicine.isEmergency && (
                      <span
                        className="badge badge-emergency"
                        style={{
                          marginLeft: '8px',
                          background: '#fee2e2',
                          color: '#dc2626',
                          padding: '2px 8px',
                          borderRadius: '4px',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                        }}
                      >
                        🚨 Emergency
                      </span>
                    )}
                  </h3>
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
                        className={`value ${(medicine.stockQuantity || medicine.stock || 0) <= 2 ? 'low-stock' : ''
                          }`}
                      >
                        {medicine.stockQuantity || medicine.stock || 0} units
                        {(medicine.stockQuantity || medicine.stock || 0) <= 2 &&
                          (medicine.stockQuantity || medicine.stock || 0) > 0 &&
                          ' ⚠ Low Stock'}
                        {(medicine.stockQuantity || medicine.stock || 0) === 0 && ' ❌ Out of Stock'}
                      </span>
                    </div>
                    <div className="detail-item">
                      <span className="label">Expiry:</span>
                      <span className="value">
                        {medicine.expiryDate
                          ? new Date(medicine.expiryDate).toLocaleDateString()
                          : 'N/A'}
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
                  </div>

                  <div className="form-group">
                    <label htmlFor="stockQuantity">Stock Quantity *</label>
                    <input
                      type="number"
                      id="stockQuantity"
                      name="stockQuantity"
                      value={formData.stockQuantity}
                      onChange={handleInputChange}
                      onBlur={handleStockBlur}
                      required
                      min="0"
                      placeholder="0"
                      style={fieldErrors.stockQuantity ? { borderColor: '#dc2626' } : undefined}
                    />
                    {fieldErrors.stockQuantity && (
                      <span style={{ color: '#dc2626', fontSize: '0.85rem', marginTop: '4px', display: 'block' }}>
                        {fieldErrors.stockQuantity}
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
                        <img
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

                <div className="form-group checkbox-group">
                  <label>
                    <input
                      type="checkbox"
                      name="prescriptionRequired"
                      checked={formData.prescriptionRequired}
                      onChange={handleInputChange}
                    />
                    <span>Prescription Required</span>
                  </label>
                </div>

                <div className="form-group checkbox-group">
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      name="isEmergency"
                      checked={formData.isEmergency}
                      onChange={handleInputChange}
                    />
                    <span>🚨 Emergency Medicine (Priority Delivery)</span>
                  </label>
                </div>

                <div className="modal-actions">
                  <button type="button" onClick={closeModal} className="btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary">
                    {editingMedicine ? 'Update Medicine' : 'Add Medicine'}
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
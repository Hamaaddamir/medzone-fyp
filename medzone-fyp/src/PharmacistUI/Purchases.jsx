import { useState, useEffect, useCallback, useMemo } from 'react';
import purchaseService from '../services/purchase.service';
import medicineService from '../services/medicine.service';
import missedSaleService from '../services/missedSale.service';
import { purchaseLevels, findLevel, formatStock } from '../utils/packLevels';
import './pharmacist.css';
import './Purchases.css';

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const STATUS_LABELS = {
  draft: 'Draft',
  sent: 'Sent',
  partial: 'Partially Received',
  received: 'Received',
  cancelled: 'Cancelled',
};

// A line is receivable while anything on it is still outstanding.
const outstandingOf = (item) => Math.max(0, (item.quantityOrdered || 0) - (item.quantityReceived || 0));

const MISSED_REASONS = {
  out_of_stock: 'Out of stock',
  not_stocked: "Don't stock it",
  wrong_brand: 'Wanted another brand',
  price_too_high: 'Price too high',
  other: 'Other',
};

const blankSupplier = { name: '', phone: '', email: '', address: '', creditLimit: '', paymentTerms: '30' };
const blankPoLine = {
  medicineId: '', medicineName: '', genericName: '', quantityOrdered: '', unitCost: '',
  discountPercent: '0', freightCost: '0',
  // Batch F2 — which of the medicine's own units this line is raised in
  // (Box, Strip, ...). 'Strip' is the sensible default for a line not yet
  // linked to a medicine, matching a legacy PO line's meaning exactly.
  unit: 'Strip', factorFromBase: 1,
  // Add-form-simplification pass — the customer-facing selling price for a
  // unit being configured for the FIRST time on this PO (a Box nobody has
  // ordered before). Blank/unused once that unit already exists on the
  // medicine's own packLevels; see the "how are you ordering this" section.
  sellPrice: '',
};

function Purchases() {
  const [activeTab, setActiveTab] = useState('suppliers');

  const [suppliers, setSuppliers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [medicines, setMedicines] = useState([]);
  const [missed, setMissed] = useState({ rows: [], topThisWeek: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Set when "View PO history" is clicked on a supplier row — the orders tab
  // then shows only that supplier's orders until the filter is cleared.
  const [supplierFilter, setSupplierFilter] = useState(null);

  const [supplierModal, setSupplierModal] = useState(null); // { editingId, form }
  const [poModal, setPoModal] = useState(null);             // { supplierId, status, expectedDeliveryDate, notes, lines }
  const [detail, setDetail] = useState(null);               // full PO from GET /:id
  const [receiveForm, setReceiveForm] = useState(null);     // { [itemId]: { quantityReceived, batchNumber, expiryDate, medicineId } }
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // Medicines are fetched alongside because both the Create PO line picker
      // and the receive form's "link this line" dropdown need the inventory.
      const [supRes, poRes, medRes, missedRes] = await Promise.all([
        purchaseService.getSuppliers(),
        purchaseService.getPurchaseOrders(),
        medicineService.getMedicines(),
        // Missed sales are a demand signal for purchasing, which is why they
        // live on this screen: the whole point is to turn one into a PO.
        missedSaleService.list(),
      ]);
      setSuppliers(supRes?.data || []);
      setOrders(poRes?.data || []);
      setMedicines(medRes?.data || []);
      setMissed(missedRes?.data || { rows: [], topThisWeek: [] });
    } catch (err) {
      setError(err?.message || 'Failed to load purchasing data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Auto-clear the success banner so it doesn't linger over unrelated actions.
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const supplierNameById = useMemo(
    () => new Map(suppliers.map((s) => [String(s._id), s.name])),
    [suppliers]
  );

  const visibleOrders = useMemo(
    () => (supplierFilter ? orders.filter((o) => String(o.supplierId?._id || o.supplierId) === String(supplierFilter)) : orders),
    [orders, supplierFilter]
  );

  // ─── Suppliers ──────────────────────────────────────────────────────────────

  const saveSupplier = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { editingId, form } = supplierModal;
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        address: form.address.trim(),
        creditLimit: Number(form.creditLimit) || 0,
        paymentTerms: Number(form.paymentTerms) || 0,
      };
      const res = editingId
        ? await purchaseService.updateSupplier(editingId, payload)
        : await purchaseService.createSupplier(payload);
      setNotice(res?.message || 'Supplier saved');
      setSupplierModal(null);
      await load();
    } catch (err) {
      setError(err?.message || 'Failed to save supplier');
    } finally {
      setSaving(false);
    }
  };

  // ─── Create PO ──────────────────────────────────────────────────────────────

  const poTotal = useMemo(() => {
    if (!poModal) return 0;
    return poModal.lines.reduce((sum, l) => {
      const qty = Number(l.quantityOrdered) || 0;
      const cost = Number(l.unitCost) || 0;
      const disc = Number(l.discountPercent) || 0;
      const freight = Number(l.freightCost) || 0;
      return sum + (cost * (1 - disc / 100) * qty) + freight;
    }, 0);
  }, [poModal]);

  const setLine = (idx, patch) => {
    setPoModal((prev) => ({
      ...prev,
      lines: prev.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    }));
  };

  // Picking an inventory medicine fills the name snapshot from the real
  // record, AND defaults the unit to that medicine's own purchase level
  // (usually Box or Strip) — choosing "not in inventory" clears both and
  // lets the name and unit be typed/picked by hand.
  const pickLineMedicine = (idx, medicineId) => {
    const med = medicines.find((m) => String(m._id) === medicineId);
    if (!med) {
      setLine(idx, { medicineId: '', medicineName: '', genericName: '', unit: 'Strip', factorFromBase: 1, sellPrice: '' });
      return;
    }
    const level = purchaseLevels(med)[0];
    setLine(idx, {
      medicineId,
      medicineName: med.name,
      genericName: med.genericName || '',
      unit: level?.unitName || 'Strip',
      factorFromBase: level?.factorFromBase || 1,
      sellPrice: '',
    });
  };

  // A new purchase unit for THIS medicine — one that doesn't already appear
  // on its own packLevels. Only meaningful for a linked line: an unlinked
  // one has no packLevels to compare against and is always "new" by
  // definition (it becomes a real medicine, with real packLevels, only once
  // received — see routes/purchases.js /receive's UNLINKED_ITEM path).
  const isNewUnitFor = (line) => {
    if (!line.medicineId) return true;
    const med = medicines.find((m) => String(m._id) === line.medicineId);
    return !findLevel(med, line.unit);
  };

  const submitPo = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        supplierId: poModal.supplierId,
        status: poModal.status,
        expectedDeliveryDate: poModal.expectedDeliveryDate || null,
        notes: poModal.notes,
        items: poModal.lines.map((l) => ({
          medicineId: l.medicineId || null,
          medicineName: l.medicineName.trim(),
          genericName: l.genericName.trim(),
          quantityOrdered: Number(l.quantityOrdered) || 0,
          unitCost: Number(l.unitCost) || 0,
          discountPercent: Number(l.discountPercent) || 0,
          freightCost: Number(l.freightCost) || 0,
          // Batch F2 — the unit this line is raised in. For a linked
          // medicine ordering in a unit it already has, the server re-derives
          // factorFromBase from the medicine's own packLevels; for an
          // unlinked line, or a linked one configuring a brand-new unit, it
          // takes factorFromBase (and, for a linked new unit, sellPrice) as
          // entered instead.
          unit: l.unit.trim() || 'Strip',
          factorFromBase: Number(l.factorFromBase) || 1,
          ...(l.sellPrice !== '' ? { sellPrice: Number(l.sellPrice) } : {}),
        })),
      };
      const res = await purchaseService.createPurchaseOrder(payload);
      setNotice(res?.message || 'Purchase order created');
      setPoModal(null);
      setActiveTab('orders');
      await load();
    } catch (err) {
      setError(err?.message || 'Failed to create purchase order');
    } finally {
      setSaving(false);
    }
  };

  /**
   * Open the existing Create PO modal, prefilled from a missed-sale row.
   *
   * Deliberately the same `poModal` state the "Create PO" button sets — there
   * is one purchase-order form in this app, and a second copy prefilled with
   * suggestions would drift from it the first time either changed.
   */
  const createPoFromMissed = (row) => {
    const med = medicines.find(
      (m) => String(m._id) === String(row.medicineId)
        || m.name.trim().toLowerCase() === row.medicineName.trim().toLowerCase()
    );
    setActiveTab('orders');
    setPoModal({
      supplierId: '',
      status: 'sent',
      expectedDeliveryDate: '',
      notes: `Suggested from ${row.requests} missed sale${row.requests === 1 ? '' : 's'} this week.`,
      lines: [{
        ...blankPoLine,
        medicineId: med ? String(med._id) : '',
        medicineName: med ? med.name : row.medicineName,
        genericName: row.genericName || med?.genericName || '',
        quantityOrdered: String(row.suggestedOrderQty || ''),
      }],
    });
  };

  // ─── PO detail + receive ────────────────────────────────────────────────────

  const openDetail = async (orderId) => {
    setError('');
    try {
      const res = await purchaseService.getPurchaseOrder(orderId);
      setDetail(res?.data || null);
      setReceiveForm(null);
    } catch (err) {
      setError(err?.message || 'Failed to open purchase order');
    }
  };

  const startReceiving = () => {
    const form = {};
    for (const item of detail.items || []) {
      const outstanding = outstandingOf(item);
      if (outstanding <= 0) continue;
      form[String(item._id)] = {
        // Pre-filled with what's outstanding — the common case is a full
        // delivery, and the cashier-facing lesson applies here too: make the
        // likely answer the default, but keep it editable.
        quantityReceived: String(outstanding),
        batchNumber: '',
        expiryDate: '',
        medicineId: item.medicineId?._id ? String(item.medicineId._id) : '',
      };
    }
    setReceiveForm(form);
  };

  const setReceiveField = (itemId, patch) => {
    setReceiveForm((prev) => ({ ...prev, [itemId]: { ...prev[itemId], ...patch } }));
  };

  const submitReceive = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const items = Object.entries(receiveForm)
        .map(([itemId, v]) => ({
          itemId,
          quantityReceived: Number(v.quantityReceived) || 0,
          batchNumber: v.batchNumber.trim(),
          expiryDate: v.expiryDate || null,
          // Only meaningful for a line the PO raised without an inventory
          // link; the server ignores it when the line is already linked.
          medicineId: v.medicineId || null,
        }))
        .filter((i) => i.quantityReceived > 0);

      if (items.length === 0) {
        setError('Enter a received quantity for at least one line');
        return;
      }

      const res = await purchaseService.receivePurchaseOrder(detail._id, items);
      setNotice(res?.message || 'Goods received');
      setReceiveForm(null);
      await openDetail(detail._id);
      await load();
    } catch (err) {
      setError(err?.message || 'Failed to record the goods receipt');
    } finally {
      setSaving(false);
    }
  };

  // ─── Render ─────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="pharmacist-container">
        <div className="page-header"><h1>Purchases</h1></div>
        <div className="empty-state">Loading…</div>
      </div>
    );
  }

  const canReceive = detail && ['sent', 'partial'].includes(detail.status);

  return (
    <div className="pharmacist-container">
      <div className="page-header">
        <div>
          <h1>Purchases</h1>
          <p className="purchases-subtitle">Suppliers, purchase orders and goods receipts</p>
        </div>
        {activeTab !== 'missed' && (
        <button
          className="btn-primary"
          onClick={() => (activeTab === 'suppliers'
            ? setSupplierModal({ editingId: null, form: { ...blankSupplier } })
            : setPoModal({ supplierId: '', status: 'sent', expectedDeliveryDate: '', notes: '', lines: [{ ...blankPoLine }] }))}
        >
          <i className="bi bi-plus-lg me-1"></i>
          {activeTab === 'suppliers' ? 'Add Supplier' : 'Create PO'}
        </button>
        )}
      </div>

      {error && <div className="error-message">{error}</div>}
      {notice && <div className="purchases-notice">{notice}</div>}

      <div className="purchases-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={activeTab === 'suppliers'}
          className={activeTab === 'suppliers' ? 'purchases-tab active' : 'purchases-tab'}
          onClick={() => setActiveTab('suppliers')}
        >
          Suppliers <span className="purchases-tab-count">{suppliers.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'orders'}
          className={activeTab === 'orders' ? 'purchases-tab active' : 'purchases-tab'}
          onClick={() => setActiveTab('orders')}
        >
          Purchase Orders <span className="purchases-tab-count">{orders.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'missed'}
          className={activeTab === 'missed' ? 'purchases-tab active' : 'purchases-tab'}
          onClick={() => setActiveTab('missed')}
        >
          Missed Sales <span className="purchases-tab-count">{missed.rows.length}</span>
        </button>
      </div>

      {/* ─── Suppliers tab ─────────────────────────────────────────────────── */}
      {activeTab === 'suppliers' && (
        suppliers.length === 0 ? (
          <div className="empty-state">
            <div className="purchases-empty-icon">🏭</div>
            No suppliers yet. Add one to start raising purchase orders.
          </div>
        ) : (
          <div className="purchases-table-wrap">
            <table className="purchases-table">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Phone</th>
                  <th className="num">Balance Owed</th>
                  <th className="num">Credit Limit</th>
                  <th className="num">Terms</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => {
                  // Only meaningful once a limit has actually been agreed; 0
                  // means "not agreed", not "no credit".
                  const overLimit = s.creditLimit > 0 && s.currentBalance > s.creditLimit;
                  return (
                    <tr key={s._id} className={s.isActive ? undefined : 'purchases-row-inactive'}>
                      <td>
                        <strong>{s.name}</strong>
                        {!s.isActive && <span className="purchases-pill muted">Inactive</span>}
                        {s.email && <div className="purchases-subtle">{s.email}</div>}
                      </td>
                      <td>{s.phone || '—'}</td>
                      <td className={overLimit ? 'num purchases-over-limit' : 'num'}>
                        {money(s.currentBalance)}
                        {overLimit && <div className="purchases-subtle">over limit</div>}
                      </td>
                      <td className="num">{s.creditLimit > 0 ? money(s.creditLimit) : '—'}</td>
                      <td className="num">{s.paymentTerms}d</td>
                      <td>
                        <div className="purchases-actions">
                          <button
                            className="btn-secondary btn-xs"
                            onClick={() => setSupplierModal({
                              editingId: s._id,
                              form: {
                                name: s.name || '',
                                phone: s.phone || '',
                                email: s.email || '',
                                address: s.address || '',
                                creditLimit: String(s.creditLimit ?? ''),
                                paymentTerms: String(s.paymentTerms ?? 30),
                              },
                            })}
                          >
                            Edit
                          </button>
                          <button
                            className="btn-secondary btn-xs"
                            onClick={() => { setSupplierFilter(String(s._id)); setActiveTab('orders'); }}
                          >
                            PO History
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* ─── Purchase orders tab ───────────────────────────────────────────── */}
      {activeTab === 'orders' && (
        <>
          {supplierFilter && (
            <div className="purchases-filter-bar">
              Showing orders for <strong>{supplierNameById.get(String(supplierFilter)) || 'this supplier'}</strong>
              <button className="btn-secondary btn-xs" onClick={() => setSupplierFilter(null)}>Clear filter</button>
            </div>
          )}
          {visibleOrders.length === 0 ? (
            <div className="empty-state">
              <div className="purchases-empty-icon">📦</div>
              {supplierFilter ? 'No purchase orders for this supplier yet.' : 'No purchase orders yet.'}
            </div>
          ) : (
            <div className="purchases-table-wrap">
              <table className="purchases-table">
                <thead>
                  <tr>
                    <th>PO Number</th>
                    <th>Supplier</th>
                    <th>Ordered</th>
                    <th>Status</th>
                    <th className="num">Total</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((o) => (
                    <tr key={o._id}>
                      <td><strong>{o.poNumber}</strong></td>
                      <td>{o.supplierId?.name || '—'}</td>
                      <td>{fmtDate(o.orderDate)}</td>
                      <td><span className={`purchases-pill status-${o.status}`}>{STATUS_LABELS[o.status] || o.status}</span></td>
                      <td className="num">{money(o.totalCost)}</td>
                      <td>
                        <button className="btn-secondary btn-xs" onClick={() => openDetail(o._id)}>View Detail</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ─── Missed sales tab ──────────────────────────────────────────────── */}
      {activeTab === 'missed' && (
        <>
          {missed.topThisWeek.length > 0 && (
            <div className="missed-top-card">
              <h3>Top Missed Medicines This Week</h3>
              <p className="purchases-subtle">
                What customers asked for and left without. Ordering these is the point of tracking them.
              </p>
              <div className="missed-top-list">
                {missed.topThisWeek.map((r) => (
                  <div className="missed-top-row" key={r.medicineName}>
                    <div className="missed-top-main">
                      <strong>{r.medicineName}</strong>
                      <span className="purchases-subtle">
                        {r.requests} request{r.requests === 1 ? '' : 's'} · {r.totalQty} unit{r.totalQty === 1 ? '' : 's'} asked for
                      </span>
                    </div>
                    <span className="missed-count">{r.requests}</span>
                    {/* Opens the SAME Create PO modal, prefilled — not a
                        second purchase-order form. */}
                    <button className="btn-secondary btn-xs" onClick={() => createPoFromMissed(r)}>
                      Create PO Suggestion ({r.suggestedOrderQty})
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {missed.rows.length === 0 ? (
            <div className="empty-state">
              <div className="purchases-empty-icon">📝</div>
              No missed sales logged yet. Cashiers can log one from the POS screen.
            </div>
          ) : (
            <div className="purchases-table-wrap">
              <table className="purchases-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Medicine</th>
                    <th className="num">Qty</th>
                    <th>Reason</th>
                    <th>Customer Phone</th>
                    <th>Logged By</th>
                  </tr>
                </thead>
                <tbody>
                  {missed.rows.map((r) => (
                    <tr key={r._id}>
                      <td>{fmtDate(r.createdAt)}</td>
                      <td>
                        <strong>{r.medicineName}</strong>
                        {r.genericName && <div className="purchases-subtle">{r.genericName}</div>}
                      </td>
                      <td className="num">{r.requestedQty}</td>
                      <td><span className="purchases-pill muted">{MISSED_REASONS[r.reason] || r.reason}</span></td>
                      <td>{r.customerPhone || '—'}</td>
                      <td>{r.loggedBy?.name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ─── Supplier modal ────────────────────────────────────────────────── */}
      {supplierModal && (
        <div className="modal-overlay" onClick={() => setSupplierModal(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{supplierModal.editingId ? 'Edit Supplier' : 'Add Supplier'}</h2>
              <button className="modal-close" onClick={() => setSupplierModal(null)} aria-label="Close">&times;</button>
            </div>
            <form className="medicine-form" onSubmit={saveSupplier}>
              <div className="form-group">
                <label htmlFor="sup-name">Supplier Name *</label>
                <input
                  id="sup-name"
                  type="text"
                  required
                  value={supplierModal.form.name}
                  onChange={(e) => setSupplierModal((p) => ({ ...p, form: { ...p.form, name: e.target.value } }))}
                  placeholder="e.g. Getz Pharma"
                />
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="sup-phone">Phone</label>
                  <input
                    id="sup-phone"
                    type="text"
                    value={supplierModal.form.phone}
                    onChange={(e) => setSupplierModal((p) => ({ ...p, form: { ...p.form, phone: e.target.value } }))}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="sup-email">Email</label>
                  <input
                    id="sup-email"
                    type="email"
                    value={supplierModal.form.email}
                    onChange={(e) => setSupplierModal((p) => ({ ...p, form: { ...p.form, email: e.target.value } }))}
                  />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="sup-address">Address</label>
                <input
                  id="sup-address"
                  type="text"
                  value={supplierModal.form.address}
                  onChange={(e) => setSupplierModal((p) => ({ ...p, form: { ...p.form, address: e.target.value } }))}
                />
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="sup-credit">Credit Limit (Rs)</label>
                  <input
                    id="sup-credit"
                    type="number"
                    min="0"
                    step="0.01"
                    value={supplierModal.form.creditLimit}
                    onChange={(e) => setSupplierModal((p) => ({ ...p, form: { ...p.form, creditLimit: e.target.value } }))}
                    placeholder="0 = no limit agreed"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="sup-terms">Payment Terms (days)</label>
                  <input
                    id="sup-terms"
                    type="number"
                    min="0"
                    value={supplierModal.form.paymentTerms}
                    onChange={(e) => setSupplierModal((p) => ({ ...p, form: { ...p.form, paymentTerms: e.target.value } }))}
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setSupplierModal(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Create PO modal ───────────────────────────────────────────────── */}
      {poModal && (
        <div className="modal-overlay" onClick={() => setPoModal(null)}>
          <div className="modal-content purchases-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Create Purchase Order</h2>
              <button className="modal-close" onClick={() => setPoModal(null)} aria-label="Close">&times;</button>
            </div>
            <form className="medicine-form" onSubmit={submitPo}>
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="po-supplier">Supplier *</label>
                  <select
                    id="po-supplier"
                    required
                    value={poModal.supplierId}
                    onChange={(e) => setPoModal((p) => ({ ...p, supplierId: e.target.value }))}
                  >
                    <option value="">Select a supplier…</option>
                    {suppliers.filter((s) => s.isActive).map((s) => (
                      <option key={s._id} value={s._id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="po-expected">Expected Delivery</label>
                  <input
                    id="po-expected"
                    type="date"
                    value={poModal.expectedDeliveryDate}
                    onChange={(e) => setPoModal((p) => ({ ...p, expectedDeliveryDate: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="po-status">Status</label>
                  <select
                    id="po-status"
                    value={poModal.status}
                    onChange={(e) => setPoModal((p) => ({ ...p, status: e.target.value }))}
                  >
                    <option value="sent">Sent to supplier</option>
                    <option value="draft">Draft</option>
                  </select>
                </div>
              </div>

              <div className="purchases-lines-header">
                <h3>Items</h3>
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  onClick={() => setPoModal((p) => ({ ...p, lines: [...p.lines, { ...blankPoLine }] }))}
                >
                  + Add Item
                </button>
              </div>

              {poModal.lines.map((line, idx) => (
                <div className="purchases-line" key={idx}>
                  <div className="form-row">
                    <div className="form-group purchases-line-med">
                      <label htmlFor={`line-med-${idx}`}>Medicine</label>
                      <select
                        id={`line-med-${idx}`}
                        value={line.medicineId}
                        onChange={(e) => pickLineMedicine(idx, e.target.value)}
                      >
                        <option value="">Not in inventory — type a name</option>
                        {medicines.map((m) => (
                          <option key={m._id} value={m._id}>
                            {m.name}{m.strength ? ` ${m.strength}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    {!line.medicineId && (
                      <div className="form-group">
                        <label htmlFor={`line-name-${idx}`}>Item Name *</label>
                        <input
                          id={`line-name-${idx}`}
                          type="text"
                          required
                          value={line.medicineName}
                          onChange={(e) => setLine(idx, { medicineName: e.target.value })}
                          placeholder="e.g. Panadol 500mg"
                        />
                      </div>
                    )}
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor={`line-qty-${idx}`}>Quantity Ordered *</label>
                      <input
                        id={`line-qty-${idx}`}
                        type="number"
                        min="1"
                        step="1"
                        required
                        value={line.quantityOrdered}
                        onChange={(e) => setLine(idx, { quantityOrdered: e.target.value })}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor={`line-unit-${idx}`}>
                        {line.medicineId ? 'Unit *' : 'How are you ordering this? *'}
                      </label>
                      {line.medicineId ? (
                        // Linked to inventory: that medicine's own purchasable
                        // levels (usually Box or Strip) are offered, pre-filled
                        // from packLevels — plus the escape hatch for a unit
                        // this medicine has never been ordered in before.
                        <select
                          id={`line-unit-${idx}`}
                          value={isNewUnitFor(line) ? '' : line.unit}
                          onChange={(e) => {
                            if (e.target.value === '') {
                              setLine(idx, { unit: '', factorFromBase: '', sellPrice: '' });
                              return;
                            }
                            const med = medicines.find((m) => String(m._id) === line.medicineId);
                            const level = findLevel(med, e.target.value);
                            setLine(idx, { unit: e.target.value, factorFromBase: level?.factorFromBase || 1, sellPrice: '' });
                          }}
                        >
                          {purchaseLevels(medicines.find((m) => String(m._id) === line.medicineId)).map((l) => (
                            <option key={l.unitName} value={l.unitName}>{l.unitName}</option>
                          ))}
                          <option value="">+ Add a new unit…</option>
                        </select>
                      ) : (
                        // Not yet in inventory: no catalogue data exists to
                        // check against, so the unit and its conversion
                        // factor are entered by hand.
                        <div className="purchases-unit-manual">
                          <input
                            id={`line-unit-${idx}`}
                            type="text"
                            required
                            value={line.unit}
                            onChange={(e) => setLine(idx, { unit: e.target.value })}
                            placeholder="e.g. Box"
                          />
                          <input
                            type="number"
                            min="1"
                            step="1"
                            required
                            title="How many base units make up one of this unit"
                            value={line.factorFromBase}
                            onChange={(e) => setLine(idx, { factorFromBase: e.target.value })}
                            placeholder="factor"
                          />
                        </div>
                      )}

                      {/* Only appears the FIRST time this unit is configured
                          for this medicine — an existing unit already has a
                          selling price on file and this never overwrites it.
                          Deliberately separate from Unit Cost below: that is
                          what the SUPPLIER charges; this is what the pharmacy
                          charges its own customers. */}
                      {line.medicineId && isNewUnitFor(line) && (
                        <div className="purchases-unit-manual purchases-new-unit-name">
                          <input
                            type="text"
                            required
                            value={line.unit}
                            onChange={(e) => setLine(idx, { unit: e.target.value })}
                            placeholder="e.g. Box"
                          />
                          <input
                            type="number"
                            min="1"
                            step="1"
                            required
                            title={`How many ${medicines.find((m) => String(m._id) === line.medicineId)?.baseUnit || 'base units'} = 1 ${line.unit || 'unit'}`}
                            value={line.factorFromBase}
                            onChange={(e) => setLine(idx, { factorFromBase: e.target.value })}
                            placeholder="e.g. 60"
                          />
                        </div>
                      )}
                      {line.medicineId && isNewUnitFor(line) && (
                        <div className="form-group purchases-sell-price">
                          <label htmlFor={`line-sellprice-${idx}`}>
                            Sell price per {line.unit || 'unit'} (what you charge customers) *
                          </label>
                          <input
                            id={`line-sellprice-${idx}`}
                            type="number"
                            min="0"
                            step="0.01"
                            required
                            value={line.sellPrice}
                            onChange={(e) => setLine(idx, { sellPrice: e.target.value })}
                            placeholder="0.00"
                          />
                        </div>
                      )}
                    </div>
                    <div className="form-group">
                      <label htmlFor={`line-cost-${idx}`}>Unit Cost (Rs) *</label>
                      <input
                        id={`line-cost-${idx}`}
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={line.unitCost}
                        onChange={(e) => setLine(idx, { unitCost: e.target.value })}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor={`line-disc-${idx}`}>Discount %</label>
                      <input
                        id={`line-disc-${idx}`}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={line.discountPercent}
                        onChange={(e) => setLine(idx, { discountPercent: e.target.value })}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor={`line-freight-${idx}`}>Freight (Rs)</label>
                      <input
                        id={`line-freight-${idx}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.freightCost}
                        onChange={(e) => setLine(idx, { freightCost: e.target.value })}
                      />
                    </div>
                  </div>
                  {poModal.lines.length > 1 && (
                    <button
                      type="button"
                      className="purchases-line-remove"
                      onClick={() => setPoModal((p) => ({ ...p, lines: p.lines.filter((_, i) => i !== idx) }))}
                    >
                      Remove item
                    </button>
                  )}
                </div>
              ))}

              <div className="form-group">
                <label htmlFor="po-notes">Notes</label>
                <input
                  id="po-notes"
                  type="text"
                  value={poModal.notes}
                  onChange={(e) => setPoModal((p) => ({ ...p, notes: e.target.value }))}
                />
              </div>

              <div className="purchases-total-bar">
                <span>Order Total</span>
                <strong>{money(poTotal)}</strong>
              </div>
              {/* The quoted value, not the landed cost — the supplier's final
                  discount and freight are confirmed on delivery, which is when
                  the real per-unit cost gets calculated. */}
              <p className="purchases-subtle">
                Quoted value. The true landed cost per unit is calculated when the stock is received.
              </p>

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setPoModal(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? 'Creating…' : 'Create Purchase Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── PO detail modal ───────────────────────────────────────────────── */}
      {detail && (
        <div className="modal-overlay" onClick={() => { setDetail(null); setReceiveForm(null); }}>
          <div className="modal-content purchases-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{detail.poNumber}</h2>
              <button className="modal-close" onClick={() => { setDetail(null); setReceiveForm(null); }} aria-label="Close">&times;</button>
            </div>

            <div className="purchases-detail-meta">
              <div><span className="label">Supplier</span><span className="value">{detail.supplierId?.name || '—'}</span></div>
              <div><span className="label">Status</span><span className={`purchases-pill status-${detail.status}`}>{STATUS_LABELS[detail.status] || detail.status}</span></div>
              <div><span className="label">Ordered</span><span className="value">{fmtDate(detail.orderDate)}</span></div>
              <div><span className="label">Expected</span><span className="value">{fmtDate(detail.expectedDeliveryDate)}</span></div>
              <div><span className="label">Received</span><span className="value">{fmtDate(detail.receivedDate)}</span></div>
              <div><span className="label">Total</span><span className="value">{money(detail.totalCost)}</span></div>
            </div>
            {detail.notes && <p className="purchases-subtle">{detail.notes}</p>}

            <div className="purchases-table-wrap">
              <table className="purchases-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Ordered</th>
                    <th className="num">Received</th>
                    <th className="num">Unit Cost</th>
                    <th className="num">Landed Cost</th>
                    <th>Batches</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail.items || []).map((item) => (
                    <tr key={item._id}>
                      <td>
                        <strong>{item.medicineName}</strong>
                        {!item.medicineId && <span className="purchases-pill muted">Not linked</span>}
                        {item.genericName && <div className="purchases-subtle">{item.genericName}</div>}
                      </td>
                      <td className="num">{item.quantityOrdered} {item.unit || 'Strip'}</td>
                      <td className="num">
                        {item.quantityReceived} {item.unit || 'Strip'}
                        {outstandingOf(item) > 0 && item.quantityReceived > 0 && (
                          <div className="purchases-subtle">{outstandingOf(item)} outstanding</div>
                        )}
                      </td>
                      <td className="num">
                        {money(item.unitCost)}/{item.unit || 'Strip'}
                        {item.discountPercent > 0 && <div className="purchases-subtle">-{item.discountPercent}%</div>}
                      </td>
                      {/* landedCostPerUnit is BASE units now (Batch F2) — a
                          Box line's per-Box unitCost lands here as a much
                          smaller per-base-unit figure, which is expected. */}
                      <td className="num">{item.landedCostPerUnit != null ? `${money(item.landedCostPerUnit)}/base unit` : '—'}</td>
                      <td>
                        {(item.batches || []).length === 0 ? (
                          <span className="purchases-subtle">—</span>
                        ) : (
                          item.batches.map((b) => (
                            <div key={b._id} className="purchases-batch">
                              <strong>{b.batchNumber || 'No batch no.'}</strong> · {b.quantityReceived} · exp {fmtDate(b.expiryDate)}
                            </div>
                          ))
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {canReceive && !receiveForm && (
              <div className="modal-actions">
                <button className="btn-primary" onClick={startReceiving}>
                  <i className="bi bi-box-arrow-in-down me-1"></i>Receive Stock
                </button>
              </div>
            )}

            {receiveForm && (
              <form className="medicine-form purchases-receive" onSubmit={submitReceive}>
                <h3>Goods Receipt</h3>
                <p className="purchases-subtle">
                  Enter what physically arrived. Stock, batch records and the supplier balance all update together —
                  if anything is rejected, nothing is saved.
                </p>

                {(detail.items || []).filter((i) => outstandingOf(i) > 0).map((item) => {
                  const f = receiveForm[String(item._id)];
                  if (!f) return null;
                  // A line left at 0 isn't part of this delivery, so none of
                  // its fields are required. Marking them required
                  // unconditionally silently blocked the whole form: the
                  // browser refuses to submit on an empty required field, and
                  // it gives no visible reason for a row the user had
                  // deliberately zeroed out.
                  const receivingThisLine = (Number(f.quantityReceived) || 0) > 0;
                  return (
                    <div className="purchases-line" key={item._id}>
                      <div className="purchases-receive-title">
                        <strong>{item.medicineName}</strong>
                        <span className="purchases-subtle">{outstandingOf(item)} of {item.quantityOrdered} outstanding</span>
                      </div>

                      {/* A line raised for something not yet stocked has to be
                          pointed at a real medicine before its stock can land. */}
                      {!item.medicineId && (
                        <div className="form-group">
                          <label htmlFor={`rec-link-${item._id}`}>Stock into which medicine?{receivingThisLine ? ' *' : ''}</label>
                          <select
                            id={`rec-link-${item._id}`}
                            required={receivingThisLine}
                            value={f.medicineId}
                            onChange={(e) => setReceiveField(String(item._id), { medicineId: e.target.value })}
                          >
                            <option value="">Select a medicine…</option>
                            {medicines.map((m) => (
                              <option key={m._id} value={m._id}>
                                {m.name}{m.strength ? ` ${m.strength}` : ''}
                              </option>
                            ))}
                          </select>
                          <span className="purchases-subtle">
                            This item isn&apos;t linked to your inventory yet. Add it under Medicines first if it isn&apos;t listed.
                          </span>
                        </div>
                      )}

                      <div className="form-row">
                        <div className="form-group">
                          {/* item.unit is what this line was raised in
                              (usually Box or Strip) — the server converts
                              this quantity to base units via that line's own
                              factorFromBase before it lands on the batch. */}
                          <label htmlFor={`rec-qty-${item._id}`}>{item.unit || 'Strip'}s Received</label>
                          <input
                            id={`rec-qty-${item._id}`}
                            type="number"
                            min="0"
                            max={outstandingOf(item)}
                            step="1"
                            value={f.quantityReceived}
                            onChange={(e) => setReceiveField(String(item._id), { quantityReceived: e.target.value })}
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor={`rec-batch-${item._id}`}>Batch Number{receivingThisLine ? ' *' : ''}</label>
                          <input
                            id={`rec-batch-${item._id}`}
                            type="text"
                            required={receivingThisLine}
                            value={f.batchNumber}
                            onChange={(e) => setReceiveField(String(item._id), { batchNumber: e.target.value })}
                            placeholder="From the pack"
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor={`rec-exp-${item._id}`}>Expiry Date{receivingThisLine ? ' *' : ''}</label>
                          <input
                            id={`rec-exp-${item._id}`}
                            type="date"
                            required={receivingThisLine}
                            value={f.expiryDate}
                            onChange={(e) => setReceiveField(String(item._id), { expiryDate: e.target.value })}
                          />
                        </div>
                      </div>
                      <p className="purchases-subtle">
                        Set the quantity to 0 for anything that didn&apos;t arrive in this delivery.
                      </p>
                    </div>
                  );
                })}

                <div className="modal-actions">
                  <button type="button" className="btn-secondary" onClick={() => setReceiveForm(null)}>Cancel</button>
                  <button type="submit" className="btn-primary" disabled={saving}>
                    {saving ? 'Recording…' : 'Confirm Receipt'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default Purchases;

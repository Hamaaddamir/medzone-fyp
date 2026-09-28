import { useState, useEffect, useCallback, useMemo } from 'react';
import stockAdjustmentService from '../services/stockAdjustment.service';
import medicineService from '../services/medicine.service';
import { effectivePackLevels, formatStock } from '../utils/packLevels';
import './pharmacist.css';
import './StockAdjustments.css';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const TYPE_LABELS = {
  damage: 'Damage',
  expired: 'Expired',
  returned_to_supplier: 'Returned to Supplier',
  theft: 'Theft',
  correction: 'Correction',
  other: 'Other',
};

// Which way each reason normally moves stock. Only a default for the form —
// the sign is always editable, because a correction goes either way and a
// supplier return can be a credit note coming back in.
const TYPE_DEFAULT_SIGN = {
  damage: -1,
  expired: -1,
  returned_to_supplier: -1,
  theft: -1,
  correction: 1,
  other: -1,
};

const blankForm = {
  medicineId: '',
  type: 'damage',
  unitName: '',
  direction: 'remove',
  quantity: '',
  reason: '',
};

function StockAdjustments() {
  const [rows, setRows] = useState([]);
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [adj, meds] = await Promise.all([
        stockAdjustmentService.list(),
        medicineService.getMedicines(),
      ]);
      setRows(adj?.data || []);
      setMedicines(meds?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load stock adjustments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const selected = useMemo(
    () => medicines.find((m) => String(m._id) === String(form?.medicineId)) || null,
    [medicines, form]
  );

  // Batch F2 — this medicine's own selling levels (Strip, Tablet, Box, ...),
  // synthesised the same way the backend does for a medicine that hasn't been
  // through the base-unit migration (Suprax).
  const levels = useMemo(() => (selected ? effectivePackLevels(selected) : []), [selected]);
  const selectedLevel = useMemo(
    () => levels.find((l) => l.unitName === form?.unitName) || null,
    [levels, form]
  );

  // Before/after in base units, shown live as the manager types — converted
  // through the chosen unit's own factor, exactly as the server will.
  const preview = useMemo(() => {
    if (!selected || !form || !selectedLevel) return null;
    const before = selected.stockInBase || 0;
    const magnitude = Math.max(0, parseInt(form.quantity, 10) || 0) * selectedLevel.factorFromBase;
    const signed = form.direction === 'remove' ? -magnitude : magnitude;
    return {
      before,
      after: before + signed,
      signed,
      // Surfaced before submitting rather than as a server rejection after.
      invalid: before + signed < 0,
    };
  }, [selected, selectedLevel, form]);

  const submit = async (e) => {
    e.preventDefault();
    if (!preview || preview.signed === 0 || preview.invalid) return;
    setSaving(true);
    setError('');
    try {
      const res = await stockAdjustmentService.create({
        medicineId: form.medicineId,
        type: form.type,
        unitName: form.unitName,
        direction: form.direction,
        unitQuantity: Math.max(0, parseInt(form.quantity, 10) || 0),
        reason: form.reason.trim(),
      });
      setNotice(res?.message || 'Stock adjusted');
      setForm(null);
      await load();
    } catch (err) {
      setError(err?.message || 'Failed to record the stock adjustment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pharmacist-container">
      <div className="page-header">
        <div>
          <h1>Stock Adjustments</h1>
          <p className="adj-subtitle">
            Write off damage, expiry and theft, or correct a miscount — every change is recorded.
          </p>
        </div>
        <button className="btn-primary" onClick={() => setForm({ ...blankForm })}>
          <i className="bi bi-plus-lg me-1"></i>New Adjustment
        </button>
      </div>

      {error && <div className="error-message">{error}</div>}
      {notice && <div className="adj-notice">{notice}</div>}

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <div className="adj-empty-icon">📋</div>
          No stock adjustments yet.
        </div>
      ) : (
        <div className="adj-table-wrap">
          <table className="adj-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Medicine</th>
                <th>Type</th>
                <th>Unit</th>
                <th className="num">Qty</th>
                <th className="num">Before → After</th>
                <th>Reason</th>
                <th>Adjusted By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const levels = r.medicineId ? effectivePackLevels(r.medicineId) : null;
                return (
                  <tr key={r._id}>
                    <td>{fmtDate(r.createdAt)}</td>
                    <td>
                      <strong>{r.medicineId?.name || 'Deleted medicine'}</strong>
                      {r.medicineId?.strength && <div className="adj-subtle">{r.medicineId.strength}</div>}
                    </td>
                    <td><span className={`adj-pill type-${r.type}`}>{TYPE_LABELS[r.type] || r.type}</span></td>
                    <td>{r.unitQuantity} {r.unitName}{r.unitQuantity === 1 ? '' : 's'}</td>
                    <td className={r.quantityAdjusted < 0 ? 'num adj-neg' : 'num adj-pos'}>
                      {r.quantityAdjusted > 0 ? `+${r.quantityAdjusted}` : r.quantityAdjusted}
                    </td>
                    <td className="num">
                      {levels ? formatStock(r.previousStockInBase, levels) : r.previousStockInBase}
                      {' → '}
                      {levels ? formatStock(r.newStockInBase, levels) : r.newStockInBase}
                      {/* Stock removed that no lot could account for — almost
                          always stock that predates purchase-order tracking. */}
                      {r.batchShortfall > 0 && (
                        <div className="adj-subtle">{r.batchShortfall} not lot-tracked</div>
                      )}
                    </td>
                    <td className="adj-reason">{r.reason || '—'}</td>
                    <td>{r.adjustedBy?.name || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── New adjustment modal ── */}
      {form && (
        <div className="modal-overlay" onClick={() => setForm(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>New Stock Adjustment</h2>
              <button className="modal-close" onClick={() => setForm(null)} aria-label="Close">&times;</button>
            </div>

            <form className="medicine-form" onSubmit={submit}>
              <div className="form-group">
                <label htmlFor="adj-med">Medicine *</label>
                <select
                  id="adj-med"
                  required
                  value={form.medicineId}
                  onChange={(e) => {
                    const medicineId = e.target.value;
                    const med = medicines.find((m) => String(m._id) === medicineId);
                    // Default to the medicine's own base+Strip default (or
                    // just base unit for a syrup/bottle-only medicine) the
                    // moment it's picked, same as the POS cart line default.
                    const medLevels = med ? effectivePackLevels(med) : [];
                    const unitName = medLevels.find((l) => l.unitName === 'Strip')?.unitName
                      || medLevels[0]?.unitName || '';
                    setForm((f) => ({ ...f, medicineId, unitName }));
                  }}
                >
                  <option value="">Select a medicine…</option>
                  {medicines.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.name}{m.strength ? ` ${m.strength}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="adj-type">Reason Type *</label>
                  <select
                    id="adj-type"
                    value={form.type}
                    onChange={(e) => {
                      const type = e.target.value;
                      setForm((f) => ({
                        ...f,
                        type,
                        direction: TYPE_DEFAULT_SIGN[type] > 0 ? 'add' : 'remove',
                      }));
                    }}
                  >
                    {Object.entries(TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>{label}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="adj-unit">Unit *</label>
                  <select
                    id="adj-unit"
                    required
                    disabled={!selected}
                    value={form.unitName}
                    onChange={(e) => setForm((f) => ({ ...f, unitName: e.target.value }))}
                  >
                    {!selected && <option value="">Select a medicine first…</option>}
                    {levels.map((l) => (
                      <option key={l.unitName} value={l.unitName}>{l.unitName}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="adj-dir">Direction *</label>
                  <select
                    id="adj-dir"
                    value={form.direction}
                    onChange={(e) => setForm((f) => ({ ...f, direction: e.target.value }))}
                  >
                    <option value="remove">Remove from stock (−)</option>
                    <option value="add">Add to stock (+)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="adj-qty">Quantity ({form.unitName || 'units'}) *</label>
                  <input
                    id="adj-qty"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={form.quantity}
                    onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                  />
                </div>
              </div>

              {/* Before/after in base units, live, shown as the clearest
                  combination of this medicine's own selling levels. */}
              {selected && preview && (
                <div className={`adj-preview${preview.invalid ? ' invalid' : ''}`}>
                  <span>{selected.name}</span>
                  <strong>
                    {formatStock(preview.before, levels)} → {preview.invalid ? '—' : formatStock(preview.after, levels)}
                  </strong>
                  {preview.invalid && (
                    <div className="adj-preview-error">
                      That would take stock below zero. Available: {formatStock(preview.before, levels)}.
                    </div>
                  )}
                  {form.direction === 'add' && (
                    <div className="adj-subtle">
                      Adds to the aggregate count only — batch tracking comes from receiving a Purchase Order.
                    </div>
                  )}
                </div>
              )}

              <div className="form-group">
                <label htmlFor="adj-reason">Reason / Note</label>
                <input
                  id="adj-reason"
                  type="text"
                  value={form.reason}
                  onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                  placeholder="e.g. Water damage in storeroom"
                />
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setForm(null)}>Cancel</button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving || !selected || !preview || preview.signed === 0 || preview.invalid}
                >
                  {saving ? 'Saving…' : 'Apply Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default StockAdjustments;

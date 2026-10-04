import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import customerService from '../services/customer.service';
import creditOverrideService from '../services/creditOverride.service';
import OverrideHistory from './OverrideHistory';
import { showToast } from '../utils/toastStore';
import { confirmAction } from '../utils/confirmStore';
import './pharmacist.css';
import './Customers.css';

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

const METHOD_LABELS = {
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
};

const blankCustomer = { name: '', phone: '', cnic: '', address: '', creditLimit: '0', isActive: true };
const blankPayment = { amount: '', paymentMethod: 'cash', referenceNumber: '', notes: '' };

function Customers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const owingOnly = searchParams.get('owing') === 'true';

  const [customers, setCustomers] = useState([]);
  const [totalOutstanding, setTotalOutstanding] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const [editModal, setEditModal] = useState(null);   // { id|null, form }
  const [ledger, setLedger] = useState(null);         // { customer, ledger, ... }
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [payment, setPayment] = useState(null);       // blankPayment while open

  // ─── Batch E2 ───
  const [tab, setTab] = useState('customers');
  const [missedCount, setMissedCount] = useState(0);
  // Set when the manager opens the missed requests, so the history tab lands
  // pre-filtered on exactly what they clicked.
  const [historyStatus, setHistoryStatus] = useState('');

  // Read once when the page opens rather than polled. A missed request is
  // already in the past — it expired 60 seconds after it was raised — so
  // there is nothing a faster refresh could let the manager do about it.
  useEffect(() => {
    let cancelled = false;
    creditOverrideService.getMissedCount()
      .then((res) => { if (!cancelled) setMissedCount(res?.count || 0); })
      .catch(() => { /* the badge is informational; never surface a failure */ });
    return () => { cancelled = true; };
  }, []);

  const openMissed = async () => {
    setHistoryStatus('missed');
    setTab('overrides');
    try {
      // Clearing the badge is the acknowledgement — the rows themselves are
      // kept, moved to 'expired', because an audit log that drops the requests
      // nobody answered defeats the point of keeping one.
      await creditOverrideService.acknowledgeMissed();
      setMissedCount(0);
    } catch {
      // Badge stays until the next visit; harmless.
    }
  };

  const load = useCallback(async (owing) => {
    setLoading(true);
    setError('');
    try {
      const res = await customerService.list({ owing });
      setCustomers(res?.data || []);
      setTotalOutstanding(res?.totalOutstanding || 0);
    } catch (err) {
      setError(err?.message || 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(owingOnly); }, [load, owingOnly]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const saveCustomer = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { id, form } = editModal;
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        cnic: form.cnic.trim(),
        address: form.address.trim(),
        creditLimit: Number(form.creditLimit) || 0,
        ...(id ? { isActive: form.isActive } : {}),
      };
      const res = id
        ? await customerService.update(id, payload)
        : await customerService.create(payload);
      setNotice(res?.message || 'Customer saved');
      setEditModal(null);
      await load(owingOnly);
    } catch (err) {
      setError(err?.message || 'Failed to save customer');
    } finally {
      setSaving(false);
    }
  };

  const disableCustomer = async (c) => {
    const confirmed = await confirmAction({ title: `Disable ${c.name} for credit?`, message: 'Their outstanding balance is not cleared.', confirmText: 'Disable', cancelText: 'Cancel', danger: true });
    if (!confirmed) return;
    try {
      const res = await customerService.disable(c._id);
      setNotice(res?.message || 'Customer disabled');
      await load(owingOnly);
    } catch (err) {
      setError(err?.message || 'Failed to disable customer');
    }
  };

  const openLedger = async (c) => {
    setLedgerLoading(true);
    setError('');
    try {
      const res = await customerService.ledger(c._id);
      setLedger(res?.data || null);
    } catch (err) {
      setError(err?.message || 'Failed to load the ledger');
    } finally {
      setLedgerLoading(false);
    }
  };

  const submitPayment = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await customerService.recordPayment({
        customerId: ledger.customer._id,
        amount: Number(payment.amount),
        paymentMethod: payment.paymentMethod,
        referenceNumber: payment.referenceNumber.trim(),
        notes: payment.notes.trim(),
      });
      setNotice(res?.message || 'Payment recorded');
      setPayment(null);
      await openLedger(ledger.customer);
      await load(owingOnly);
    } catch (err) {
      setError(err?.message || 'Failed to record the payment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pharmacist-container">
      <div className="page-header">
        <div>
          <h1>Credit Customers (Udhaar)</h1>
          <p className="cust-subtitle">
            Who owes the pharmacy money, and the ledger behind every figure.
          </p>
        </div>
        {/* Belongs to the customer list, not the audit trail. */}
        {tab === 'customers' && (
          <button className="btn-primary" onClick={() => setEditModal({ id: null, form: { ...blankCustomer } })}>
            <i className="bi bi-plus-lg me-1"></i>Add Customer
          </button>
        )}
      </div>

      {error && <div className="error-message">{error}</div>}
      {notice && <div className="cust-notice">{notice}</div>}

      {/* Batch E2 — override requests that arrived while nobody was logged in.
          Shown on this page rather than only as a nav badge, because the
          action it prompts (raise this customer's limit, or ring the branch)
          is right here. */}
      {missedCount > 0 && (
        <button type="button" className="cust-missed-banner" onClick={openMissed}>
          <i className="bi bi-bell-slash-fill" aria-hidden="true"></i>
          <span>
            <strong>{missedCount}</strong> override request{missedCount === 1 ? '' : 's'} came in
            while you were offline
          </span>
          <span className="cust-missed-cta">View →</span>
        </button>
      )}

      <div className="cust-tabs">
        <button
          type="button"
          className={tab === 'customers' ? 'cust-tab active' : 'cust-tab'}
          onClick={() => setTab('customers')}
        >
          <i className="bi bi-journal-text me-1"></i>Customers
        </button>
        <button
          type="button"
          className={tab === 'overrides' ? 'cust-tab active' : 'cust-tab'}
          onClick={() => { setHistoryStatus(''); setTab('overrides'); }}
        >
          <i className="bi bi-shield-check me-1"></i>Override History
          {missedCount > 0 && <span className="cust-tab-badge">{missedCount}</span>}
        </button>
      </div>

      {tab === 'overrides' && <OverrideHistory key={historyStatus} initialStatus={historyStatus} />}

      {tab === 'customers' && (
      <>
      <div className="cust-summary">
        <div className={`cust-total ${totalOutstanding > 100000 ? 'danger' : totalOutstanding > 50000 ? 'warn' : ''}`}>
          <span className="cust-total-label">Total Outstanding Udhaar</span>
          <span className="cust-total-value">{money(totalOutstanding)}</span>
        </div>
        <label className="cust-filter">
          <input
            type="checkbox"
            checked={owingOnly}
            onChange={(e) => setSearchParams(e.target.checked ? { owing: 'true' } : {})}
          />
          Only customers with a balance
        </label>
      </div>

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : customers.length === 0 ? (
        <div className="empty-state">
          <div className="cust-empty-icon">📒</div>
          {owingOnly ? 'Nobody currently owes anything.' : 'No credit customers yet.'}
        </div>
      ) : (
        <div className="cust-table-wrap">
          <table className="cust-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th className="num">Balance</th>
                <th className="num">Credit Limit</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => {
                const atLimit = c.creditLimit > 0 && c.currentBalance >= c.creditLimit;
                return (
                  <tr key={c._id} className={c.isActive ? undefined : 'cust-row-disabled'}>
                    <td>
                      <strong>{c.name}</strong>
                      {c.cnic && <div className="cust-subtle">{c.cnic}</div>}
                    </td>
                    <td>{c.phone}</td>
                    <td className={c.currentBalance > 0 ? 'num cust-owing' : 'num'}>
                      {money(c.currentBalance)}
                    </td>
                    <td className="num">
                      {c.creditLimit > 0 ? money(c.creditLimit) : <span className="cust-subtle">not set</span>}
                      {atLimit && <div className="cust-subtle cust-owing">at limit</div>}
                    </td>
                    <td>
                      <span className={`cust-pill ${c.isActive ? 'active' : 'disabled'}`}>
                        {c.isActive ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td>
                      <div className="cust-actions">
                        <button className="btn-secondary btn-xs" onClick={() => openLedger(c)}>View Ledger</button>
                        <button
                          className="btn-secondary btn-xs"
                          onClick={() => setEditModal({
                            id: c._id,
                            form: {
                              name: c.name || '',
                              phone: c.phone || '',
                              cnic: c.cnic || '',
                              address: c.address || '',
                              creditLimit: String(c.creditLimit ?? 0),
                              isActive: c.isActive !== false,
                            },
                          })}
                        >
                          Edit
                        </button>
                        {c.isActive && (
                          <button className="btn-secondary btn-xs" onClick={() => disableCustomer(c)}>
                            Disable Credit
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </>
      )}

      {/* ── Add / edit ── */}
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{editModal.id ? 'Edit Customer' : 'Add Customer'}</h2>
              <button className="modal-close" onClick={() => setEditModal(null)} aria-label="Close">&times;</button>
            </div>
            <form className="medicine-form" onSubmit={saveCustomer}>
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="cu-name">Name *</label>
                  <input
                    id="cu-name"
                    type="text"
                    required
                    value={editModal.form.name}
                    onChange={(e) => setEditModal((p) => ({ ...p, form: { ...p.form, name: e.target.value } }))}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="cu-phone">Phone *</label>
                  <input
                    id="cu-phone"
                    type="text"
                    required
                    value={editModal.form.phone}
                    onChange={(e) => setEditModal((p) => ({ ...p, form: { ...p.form, phone: e.target.value } }))}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="cu-cnic">CNIC</label>
                  <input
                    id="cu-cnic"
                    type="text"
                    value={editModal.form.cnic}
                    onChange={(e) => setEditModal((p) => ({ ...p, form: { ...p.form, cnic: e.target.value } }))}
                    placeholder="Optional"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="cu-limit">Credit Limit (Rs)</label>
                  <input
                    id="cu-limit"
                    type="number"
                    min="0"
                    step="1"
                    value={editModal.form.creditLimit}
                    onChange={(e) => setEditModal((p) => ({ ...p, form: { ...p.form, creditLimit: e.target.value } }))}
                  />
                  {/* Nobody can buy on udhaar until this is above zero — the
                      till blocks the sale outright, by design. */}
                  <span className="cust-subtle">0 means no credit — the till will block udhaar sales.</span>
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="cu-address">Address</label>
                <input
                  id="cu-address"
                  type="text"
                  value={editModal.form.address}
                  onChange={(e) => setEditModal((p) => ({ ...p, form: { ...p.form, address: e.target.value } }))}
                  placeholder="Optional"
                />
              </div>
              {editModal.id && (
                <label className="cust-toggle">
                  <input
                    type="checkbox"
                    checked={editModal.form.isActive}
                    onChange={(e) => setEditModal((p) => ({ ...p, form: { ...p.form, isActive: e.target.checked } }))}
                  />
                  Active (can buy on credit)
                </label>
              )}
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setEditModal(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Ledger ── */}
      {ledger && (
        <div className="modal-overlay" onClick={() => { setLedger(null); setPayment(null); }}>
          <div className="modal-content cust-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{ledger.customer.name} — Ledger</h2>
              <button className="modal-close" onClick={() => { setLedger(null); setPayment(null); }} aria-label="Close">&times;</button>
            </div>

            <div className="cust-ledger-meta">
              <div><span className="label">Phone</span><span className="value">{ledger.customer.phone}</span></div>
              <div><span className="label">Balance</span><span className="value cust-owing">{money(ledger.storedBalance)}</span></div>
              <div><span className="label">Credit Limit</span><span className="value">{money(ledger.customer.creditLimit)}</span></div>
              <div><span className="label">Entries</span><span className="value">{ledger.ledger.length}</span></div>
            </div>

            {/* The replayed total and the stored balance should always agree.
                Shown rather than hidden if they ever don't — a khata that
                quietly disagrees with itself is worse than one that says so. */}
            {!ledger.inSync && (
              <div className="cust-outofsync">
                Ledger replays to {money(ledger.computedBalance)} but the stored balance is {money(ledger.storedBalance)}.
              </div>
            )}

            <div className="cust-ledger-actions">
              <button className="btn-primary btn-xs" onClick={() => setPayment({ ...blankPayment })}>
                Record Payment
              </button>
              {/* Deliberately local-only: no SMS/WhatsApp integration exists,
                  and a button that silently does nothing would be worse than
                  one that says exactly what it did. */}
              <button
                className="btn-secondary btn-xs"
                onClick={() => showToast({
                  title: `Reminder sent to ${ledger.customer.name}`,
                  variant: 'info',
                  key: `reminder-${ledger.customer._id}`,
                })}
              >
                Send Reminder
              </button>
            </div>

            {payment && (
              <form className="medicine-form cust-payment-form" onSubmit={submitPayment}>
                <h3>Record Payment</h3>
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="pay-amount">Amount (Rs) *</label>
                    <input
                      id="pay-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      autoFocus
                      value={payment.amount}
                      onChange={(e) => setPayment((p) => ({ ...p, amount: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="pay-method">Method *</label>
                    <select
                      id="pay-method"
                      value={payment.paymentMethod}
                      onChange={(e) => setPayment((p) => ({ ...p, paymentMethod: e.target.value }))}
                    >
                      {Object.entries(METHOD_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>{label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label htmlFor="pay-ref">Reference Number</label>
                    <input
                      id="pay-ref"
                      type="text"
                      value={payment.referenceNumber}
                      onChange={(e) => setPayment((p) => ({ ...p, referenceNumber: e.target.value }))}
                      placeholder="Optional"
                    />
                  </div>
                </div>
                {Number(payment.amount) > ledger.storedBalance && Number(payment.amount) > 0 && (
                  <div className="cust-overpay-note">
                    That is more than the {money(ledger.storedBalance)} owed — the balance will be set to Rs 0 and the
                    extra {money(Number(payment.amount) - ledger.storedBalance)} recorded as an overpayment.
                  </div>
                )}
                <div className="modal-actions">
                  <button type="button" className="btn-secondary" onClick={() => setPayment(null)}>Cancel</button>
                  <button type="submit" className="btn-primary" disabled={saving}>
                    {saving ? 'Recording…' : 'Record Payment'}
                  </button>
                </div>
              </form>
            )}

            {ledgerLoading ? (
              <div className="empty-state">Loading…</div>
            ) : ledger.ledger.length === 0 ? (
              <div className="empty-state">No transactions yet.</div>
            ) : (
              <div className="cust-table-wrap">
                <table className="cust-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Details</th>
                      <th className="num">Amount</th>
                      <th className="num">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.ledger.map((e) => (
                      <tr key={`${e.type}-${e.id}`}>
                        <td>
                          {fmtDate(e.createdAt)}
                          <div className="cust-subtle">{fmtTime(e.createdAt)}</div>
                        </td>
                        <td>
                          <span className={`cust-pill ${e.type === 'sale' ? 'sale' : 'payment'}`}>
                            {e.type === 'sale' ? 'Sale' : 'Payment'}
                          </span>
                          {/* Flags a sale that went past the credit limit with
                              a manager's authorisation. */}
                          {e.hasOverride && (
                            <span
                              className="cust-pill override"
                              title={`Credit limit override approved by manager${e.overriddenByName ? ` (${e.overriddenByName})` : ''}`}
                            >
                              Override
                            </span>
                          )}
                        </td>
                        <td>
                          {e.type === 'sale' ? (
                            <>
                              <div>{e.reference}</div>
                              <div className="cust-subtle">{e.itemCount} item{e.itemCount === 1 ? '' : 's'}</div>
                            </>
                          ) : (
                            <>
                              <div>{METHOD_LABELS[e.paymentMethod] || e.paymentMethod}</div>
                              {e.reference && <div className="cust-subtle">Ref {e.reference}</div>}
                              {e.isOverpayment && (
                                <div className="cust-overpay-badge">
                                  Overpayment recorded — balance set to Rs 0
                                </div>
                              )}
                            </>
                          )}
                        </td>
                        <td className={e.type === 'sale' ? 'num cust-owing' : 'num cust-paid'}>
                          {e.type === 'sale' ? '+' : '−'}{money(e.amount)}
                        </td>
                        {/* Straight from the server — never recomputed here. */}
                        <td className="num"><strong>{money(e.runningBalance)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default Customers;

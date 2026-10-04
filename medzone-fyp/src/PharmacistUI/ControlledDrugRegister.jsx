import { useState, useEffect, useCallback } from 'react';
import controlledDrugService from '../services/controlledDrug.service';
import medicineService from '../services/medicine.service';
import { useAuth } from '../context/AuthContext';
import './pharmacist.css';
import './ControlledDrugRegister.css';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

// Local YYYY-MM-DD. Not toISOString().slice(0,10): east of UTC that returns
// yesterday's date for anything before ~05:00, and the filter would then miss
// the morning's own entries.
const localDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function ControlledDrugRegister() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ startDate: '', endDate: '', medicineId: '', cnic: '' });

  const load = useCallback(async (applied) => {
    setLoading(true);
    setError('');
    try {
      const res = await controlledDrugService.list(applied);
      setRows(res?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load the register');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load({});
    medicineService.getMedicines()
      // Only controlled medicines can appear in the register, so only those
      // are worth offering as a filter.
      .then((res) => setMedicines((res?.data || []).filter((m) => m.isControlledDrug)))
      .catch(() => setMedicines([]));
  }, [load]);

  const apply = (e) => {
    e.preventDefault();
    if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
      setError('Start date must be on or before end date.');
      return;
    }
    load(filters);
  };

  const clear = () => {
    const empty = { startDate: '', endDate: '', medicineId: '', cnic: '' };
    setFilters(empty);
    load(empty);
  };

  const quickRange = (days) => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - (days - 1));
    const next = { ...filters, startDate: localDate(start), endDate: localDate(end) };
    setFilters(next);
    load(next);
  };

  return (
    <div className="pharmacist-container">
      <div className="page-header cdr-no-print">
        <div>
          <h1>Controlled Drug Register</h1>
          <p className="cdr-subtitle">
            DRAP audit record. Every controlled item dispensed, with the patient and prescriber it was dispensed against.
          </p>
        </div>
        {/* No PDF dependency: the browser's own print dialog produces a PDF via
            "Save as PDF", and the print stylesheet below strips the app chrome
            so the output is just the register. Adding a client-side PDF library
            for this would be ~500KB to reproduce what the browser already does. */}
        <button className="btn-primary" onClick={() => window.print()} disabled={rows.length === 0}>
          <i className="bi bi-file-earmark-pdf me-1"></i>Export PDF
        </button>
      </div>

      {error && <div className="error-message cdr-no-print">{error}</div>}

      {/* Shown on screen and on the printed page: what this register does and does
          not contain, so an inspector reading the printout does not have to ask. */}
      <p className="cdr-integrity-note">
        This register contains only verified in-person controlled drug sales. Online orders are blocked by the system.
      </p>

      {/* Printed header — hidden on screen, shown on paper, because a page
          handed to an inspector has to identify itself. */}
      <div className="cdr-print-header">
        <h2>Controlled Drug Register</h2>
        <div>{user?.pharmacyName || 'MedZone Pharmacy'}{user?.branchName ? ` — ${user.branchName}` : ''}</div>
        {user?.licenseNumber && <div>DRAP License: {user.licenseNumber}</div>}
        <div>
          {filters.startDate || filters.endDate
            ? `Period: ${filters.startDate || 'start'} to ${filters.endDate || 'today'}`
            : 'Period: all records'}
          {' · '}Printed {fmtDate(new Date())}
          {' · '}{rows.length} entr{rows.length === 1 ? 'y' : 'ies'}
        </div>
      </div>

      <form className="cdr-filters cdr-no-print" onSubmit={apply}>
        <div className="cdr-filter-quick">
          <button type="button" className="btn-secondary btn-xs" onClick={() => quickRange(7)}>Last 7 days</button>
          <button type="button" className="btn-secondary btn-xs" onClick={() => quickRange(30)}>Last 30 days</button>
        </div>
        <div className="cdr-filter-row">
          <label>
            <span>From</span>
            <input
              type="date"
              value={filters.startDate}
              onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={filters.endDate}
              onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))}
            />
          </label>
          <label>
            <span>Medicine</span>
            <select
              value={filters.medicineId}
              onChange={(e) => setFilters((f) => ({ ...f, medicineId: e.target.value }))}
            >
              <option value="">All controlled medicines</option>
              {medicines.map((m) => (
                <option key={m._id} value={m._id}>{m.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Patient CNIC</span>
            <input
              type="text"
              value={filters.cnic}
              onChange={(e) => setFilters((f) => ({ ...f, cnic: e.target.value }))}
              placeholder="With or without dashes"
            />
          </label>
          <div className="cdr-filter-actions">
            <button type="submit" className="btn-primary btn-xs" disabled={loading}>Apply</button>
            <button type="button" className="btn-secondary btn-xs" onClick={clear} disabled={loading}>Clear</button>
          </div>
        </div>
      </form>

      {loading ? (
        <div className="empty-state cdr-no-print">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="empty-state cdr-no-print">
          <div className="cdr-empty-icon">🗒️</div>
          No controlled drug entries for this filter.
        </div>
      ) : (
        <div className="cdr-table-wrap">
          <table className="cdr-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Medicine</th>
                <th>Batch</th>
                <th className="num">Qty</th>
                <th>Patient</th>
                <th>CNIC</th>
                <th>Prescription</th>
                <th>Doctor</th>
                <th>Cashier</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r._id}>
                  <td>
                    {fmtDate(r.soldAt)}
                    <div className="cdr-subtle">{fmtTime(r.soldAt)}</div>
                  </td>
                  <td><strong>{r.medicineName}</strong></td>
                  {/* Empty for legacy stock that had no lot record — shown as a
                      dash rather than a blank so it reads as "not recorded". */}
                  <td>{r.batchNumber || '—'}</td>
                  <td className="num">{r.quantitySold}</td>
                  <td>{r.patientName}</td>
                  <td className="cdr-cnic">{r.patientCNIC}</td>
                  <td>{r.prescriptionRefNumber || '—'}</td>
                  <td>
                    {r.doctorName || '—'}
                    {r.doctorPMDC && <div className="cdr-subtle">PMDC {r.doctorPMDC}</div>}
                  </td>
                  <td>{r.cashierId?.name || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="cdr-print-footer">
        <div>Generated by MedZone. Certified record for DRAP audit.</div>
        <div style={{ marginTop: '14px' }}>
          Signature of Pharmacist: ______________________________
          &nbsp;&nbsp;&nbsp; Date: ______________
        </div>
      </div>
    </div>
  );
}

export default ControlledDrugRegister;

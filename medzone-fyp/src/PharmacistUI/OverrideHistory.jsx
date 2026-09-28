import { useState, useEffect, useCallback } from 'react';
import creditOverrideService from '../services/creditOverride.service';

/**
 * Batch E2 — the audit trail for credit limit overrides.
 *
 * Every attempt is here, not just the approvals. Three denied attempts against
 * one customer in one afternoon is the pattern a manager needs to see, and it
 * only exists because the failures are recorded too.
 *
 * `initialStatus` lets the missed-requests badge deep-link straight to the
 * requests that never reached anyone.
 */

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtWhen = (d) => {
  if (!d) return '—';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

// How long the manager took to answer. Blank for anything nobody answered —
// "0s" against a request that expired would read as an instant decision.
const resolutionTime = (log) => {
  if (!['approved', 'denied'].includes(log.status)) return '—';
  if (!log.createdAt || !log.resolvedAt) return '—';
  const ms = new Date(log.resolvedAt).getTime() - new Date(log.createdAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

const STATUS_LABELS = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  expired: 'Expired',
  locked: 'Locked',
  missed: 'Missed',
};

const STATUSES = ['', 'approved', 'denied', 'expired', 'locked', 'missed', 'pending'];

function OverrideHistory({ initialStatus = '' }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await creditOverrideService.getLogs({
        ...(status ? { status } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      setLogs(res?.data || []);
    } catch (err) {
      setError(err?.message || 'Could not load the override history.');
    } finally {
      setLoading(false);
    }
  }, [status, from, to]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="ovh-wrap">
      <div className="ovh-filters">
        <label>
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSES.map((s) => (
              <option key={s || 'all'} value={s}>{s ? STATUS_LABELS[s] : 'All'}</option>
            ))}
          </select>
        </label>
        <label>
          <span>From</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span>To</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        {(status || from || to) && (
          <button
            type="button"
            className="ovh-clear"
            onClick={() => { setStatus(''); setFrom(''); setTo(''); }}
          >
            Clear
          </button>
        )}
      </div>

      {error && <div className="error-message">{error}</div>}

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : logs.length === 0 ? (
        <div className="empty-state">
          <div className="cust-empty-icon">🔐</div>
          No override requests match this filter.
        </div>
      ) : (
        <div className="cust-table-wrap">
          <table className="cust-table ovh-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Cashier</th>
                <th>Customer</th>
                <th className="num">Over Limit By</th>
                <th>Status</th>
                <th>Resolved By</th>
                <th className="num">Time</th>
                <th>Method</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log._id}>
                  <td className="ovh-when">{fmtWhen(log.createdAt)}</td>
                  <td>{log.cashierId?.name || '—'}</td>
                  <td>{log.customerId?.name || '—'}</td>
                  <td className="num">{money(log.amountOverLimit)}</td>
                  <td>
                    <span className={`ovh-badge ovh-${log.status || 'pending'}`}>
                      {STATUS_LABELS[log.status] || 'Pending'}
                    </span>
                  </td>
                  {/* Only an approval has an approver. A denial or a timeout
                      naming a manager would imply they made a decision they
                      may never have seen. */}
                  <td>{log.status === 'approved' ? (log.managerId?.name || '—') : '—'}</td>
                  <td className="num">{resolutionTime(log)}</td>
                  <td>
                    <span className={`ovh-method ovh-method-${log.method === 'socketio_remote' ? 'remote' : 'inperson'}`}>
                      {log.method === 'socketio_remote' ? 'Remote' : 'In-Person'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default OverrideHistory;

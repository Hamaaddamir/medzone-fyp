import { useState, useEffect, useCallback } from 'react';
import creditOverrideService from '../services/creditOverride.service';

/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  IN-PERSON OVERRIDE — the manager walks to the till and types their      ║
 * ║  password. Built in Batch E1, KEPT by Batch E2 as the fallback.          ║
 * ║                                                                          ║
 * ║  E2 made remote approval the default, but did not delete this, because   ║
 * ║  the remote path has one failure mode the pharmacy cannot absorb: if     ║
 * ║  the manager is not logged in on any device, there is nobody to ask.     ║
 * ║  A customer at the counter must not be turned away because a phone is    ║
 * ║  flat, so CreditOverrideFlow offers this component whenever the server   ║
 * ║  answers MANAGER_OFFLINE.                                                ║
 * ║                                                                          ║
 * ║  Same props as CreditOverrideFlow, so the two are interchangeable:       ║
 * ║    { customer, overLimitBy, onApproved(requestId), onCancel }            ║
 * ║                                                                          ║
 * ║  Note the manager EMAIL field. This request rides on the cashier's       ║
 * ║  session — the manager has not logged in — so the server cannot infer    ║
 * ║  who is approving and must be told, then check that account is a         ║
 * ║  pharmacist, active, and the manager of this branch.                     ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 */
function CreditOverrideInPerson({ customer, overLimitBy, onApproved, onCancel }) {
  const [requestId, setRequestId] = useState(null);
  const [managerEmail, setManagerEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [remaining, setRemaining] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Seconds left on a lockout. Non-null means the form is locked.
  const [lockedFor, setLockedFor] = useState(null);

  // One request id per override attempt, minted server-side. Opened as soon as
  // the flow appears so the id exists before the manager starts typing.
  useEffect(() => {
    let cancelled = false;
    creditOverrideService.openRequest()
      .then((res) => { if (!cancelled) setRequestId(res?.requestId || null); })
      .catch(() => { if (!cancelled) setError('Could not start an approval request. Try again.'); });
    return () => { cancelled = true; };
  }, []);

  // Lockout countdown, so the cashier can see when the till frees up rather
  // than retrying blindly.
  useEffect(() => {
    if (lockedFor === null) return undefined;
    if (lockedFor <= 0) {
      setLockedFor(null);
      setError('');
      setRemaining(null);
      return undefined;
    }
    const t = setTimeout(() => setLockedFor((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [lockedFor]);

  const submit = useCallback(async (e) => {
    e.preventDefault();
    if (!requestId || submitting || lockedFor !== null) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await creditOverrideService.validatePassword({
        requestId,
        // The manager identifies themselves: this request rides on the
        // CASHIER's session, so the server cannot infer who is approving.
        managerEmail,
        password,
        customerId: customer._id,
        amountOverLimit: overLimitBy,
      });
      if (res?.approved) {
        setPassword('');
        onApproved(requestId);
      } else {
        setError('Approval was not granted.');
      }
    } catch (err) {
      setPassword('');
      setError(err?.message || 'Could not validate the password.');
      if (typeof err?.remainingAttempts === 'number') setRemaining(err.remainingAttempts);
      if (err?.code === 'LOCKED_OUT') {
        setLockedFor(err.retryAfterSeconds || 900);
      }
    } finally {
      setSubmitting(false);
    }
  }, [requestId, managerEmail, password, submitting, lockedFor, customer, overLimitBy, onApproved]);

  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="pos-modal-overlay" onClick={onCancel}>
      <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Manager Approval Required</h3>
        <p className="pos-modal-sub">
          Credit limit exceeded by <strong>Rs {Number(overLimitBy).toFixed(2)}</strong>. {customer?.name} owes
          Rs {Number(customer?.currentBalance || 0).toFixed(2)} against a limit of
          Rs {Number(customer?.creditLimit || 0).toFixed(2)}.
        </p>

        {error && <div className="pos-modal-error">{error}</div>}

        {lockedFor !== null ? (
          <>
            <div className="pos-lockout">
              🔒 Locked after 3 failed attempts. Try again in <strong>{mmss(lockedFor)}</strong>.
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Close</button>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="pos-field">
              <label htmlFor="co-email">Manager Email</label>
              <input
                id="co-email"
                type="email"
                required
                autoFocus
                autoComplete="off"
                value={managerEmail}
                onChange={(e) => setManagerEmail(e.target.value)}
                placeholder="manager@pharmacy.com"
              />
            </div>
            <div className="pos-field">
              <label htmlFor="co-password">Manager Password</label>
              <input
                id="co-password"
                type="password"
                required
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Ask a manager to enter it"
              />
              {remaining !== null && remaining > 0 && (
                <span className="pos-field-hint">
                  {remaining} attempt{remaining === 1 ? '' : 's'} remaining before a 15-minute lockout.
                </span>
              )}
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Cancel</button>
              <button type="submit" className="btn-green" disabled={submitting || !requestId}>
                {submitting ? 'Checking…' : 'Approve & Continue'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default CreditOverrideInPerson;

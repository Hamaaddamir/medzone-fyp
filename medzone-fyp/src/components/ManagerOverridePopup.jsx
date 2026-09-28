import { useState, useEffect, useCallback, useRef } from 'react';
import { useSocket } from '../context/SocketContext';
import creditOverrideService from '../services/creditOverride.service';
import './ManagerOverridePopup.css';

/**
 * Batch E2 — the manager's side of a credit override request.
 *
 * A global overlay: it appears wherever the manager happens to be in the app,
 * because a cashier and a customer are waiting at a counter and there is no
 * page the manager could be on that should swallow that.
 *
 * Mounted once in PharmacistLayout. Deliberately NOT wired into SocketContext,
 * which is shared with customer and rider sessions — this is pharmacist-only,
 * and adding six pieces of override state to a context every role subscribes to
 * would re-render the whole app on events almost nobody can act on.
 *
 * AUTO-DENY at 45 seconds, inside the server's 60-second window. The gap is
 * deliberate: it leaves the cashier's screen time to show "denied" rather than
 * flipping straight to "timed out", so they learn a decision was made instead
 * of assuming nobody looked.
 */

const AUTO_DENY_SECONDS = 45;

function ManagerOverridePopup() {
  const { socket } = useSocket();

  // One request at a time. A second arriving while one is open is queued, not
  // dropped: two tills can hit the limit in the same minute, and losing the
  // second request silently is the one outcome that would send a cashier back
  // to guessing.
  const [queue, setQueue] = useState([]);
  const current = queue[0] || null;

  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_DENY_SECONDS);
  const [showItems, setShowItems] = useState(false);

  const currentIdRef = useRef(null);
  useEffect(() => { currentIdRef.current = current?.requestId || null; }, [current]);

  const rs = (n) => `Rs ${Number(n || 0).toFixed(2)}`;

  const dismiss = useCallback((requestId) => {
    setQueue((q) => q.filter((r) => r.requestId !== requestId));
    setPassword('');
    setError('');
    setShowItems(false);
    setSecondsLeft(AUTO_DENY_SECONDS);
  }, []);

  // ─── Incoming requests, and requests resolved elsewhere ───────────────────
  useEffect(() => {
    if (!socket) return undefined;

    const onRequest = (payload) => {
      if (!payload?.requestId) return;
      setQueue((q) => (q.some((r) => r.requestId === payload.requestId) ? q : [...q, payload]));
    };

    // Another of this manager's tabs approved or denied it. Close here rather
    // than let this tab's auto-deny fire against a request that is already
    // settled — which would have turned an approval into a denial 45 seconds
    // later, after the sale had gone through.
    const onResolved = (payload) => {
      if (!payload?.requestId) return;
      setQueue((q) => q.filter((r) => r.requestId !== payload.requestId));
    };

    socket.on('override_request', onRequest);
    socket.on('override_resolved', onResolved);
    return () => {
      socket.off('override_request', onRequest);
      socket.off('override_resolved', onResolved);
    };
  }, [socket]);

  // Reset the timer whenever a different request reaches the front of the queue.
  useEffect(() => {
    setSecondsLeft(AUTO_DENY_SECONDS);
    setPassword('');
    setError('');
    setShowItems(false);
  }, [current?.requestId]);

  const deny = useCallback(async (requestId, reason) => {
    if (!requestId) return;
    setBusy(true);
    try {
      await creditOverrideService.deny({ requestId, reason });
    } catch {
      // Already resolved or expired server-side — either way it is closed.
    } finally {
      setBusy(false);
      dismiss(requestId);
    }
  }, [dismiss]);

  // ─── Countdown to auto-deny ───────────────────────────────────────────────
  // Silence is not consent. A request the manager never looked at must close as
  // a refusal, not hang until the cashier's timer runs out with no record of a
  // decision.
  useEffect(() => {
    if (!current) return undefined;
    // Fired from inside the timer rather than the effect body — deny() sets
    // state synchronously, and doing that while the effect runs cascades a
    // re-render.
    const t = setTimeout(() => {
      if (secondsLeft <= 1) deny(current.requestId, 'no_response');
      else setSecondsLeft((s) => s - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [current, secondsLeft, deny]);

  const approve = useCallback(async (e) => {
    e.preventDefault();
    const requestId = currentIdRef.current;
    if (!requestId || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await creditOverrideService.approve({ requestId, password });
      if (res?.approved) {
        dismiss(requestId);
      } else {
        setError('Approval was not granted.');
      }
    } catch (err) {
      // The password box is cleared on every failure so a wrong value is never
      // resubmitted by a stray Enter.
      setPassword('');
      setError(err?.message || 'Could not approve the request.');
      // Locked, expired or already resolved: there is nothing left to do here,
      // so close rather than leave a dead form on screen.
      if (['LOCKED_OUT', 'REQUEST_EXPIRED', 'ALREADY_RESOLVED'].includes(err?.code)) {
        setTimeout(() => dismiss(requestId), 2500);
      }
    } finally {
      setBusy(false);
    }
  }, [password, busy, dismiss]);

  if (!current) return null;

  const itemCount = (current.items || []).length;

  return (
    <div className="mop-overlay" role="dialog" aria-modal="true" aria-labelledby="mop-title">
      <div className="mop-card">
        <div className="mop-header">
          <i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>
          <h3 id="mop-title">Credit Limit Override Request</h3>
          {queue.length > 1 && (
            <span className="mop-queue">+{queue.length - 1} waiting</span>
          )}
        </div>

        <dl className="mop-facts">
          <div><dt>Cashier</dt><dd>{current.cashierName || '—'}</dd></div>
          <div><dt>Customer</dt><dd>{current.customerName || '—'}</dd></div>
          <div>
            <dt>Current Balance</dt>
            <dd>{rs(current.currentBalance)} <span className="mop-muted">/ {rs(current.creditLimit)} limit</span></dd>
          </div>
          <div><dt>This Sale</dt><dd>{rs(current.orderTotal)}</dd></div>
          <div className="mop-over">
            <dt>Over Limit By</dt>
            <dd>{rs(current.overLimitBy)}</dd>
          </div>
        </dl>

        {itemCount > 0 && (
          <div className="mop-items">
            <button
              type="button"
              className="mop-items-toggle"
              onClick={() => setShowItems((v) => !v)}
              aria-expanded={showItems}
            >
              <i className={`bi bi-chevron-${showItems ? 'down' : 'right'}`} aria-hidden="true"></i>
              {itemCount} item{itemCount === 1 ? '' : 's'}
            </button>
            {showItems && (
              <ul className="mop-items-list">
                {current.items.map((item, idx) => (
                  <li key={`${item.name}-${idx}`}>
                    <span className="mop-item-name">{item.name}</span>
                    <span className="mop-item-qty">
                      {(item.units || [])
                        .filter((u) => u.quantity > 0)
                        .map((u) => `${u.quantity} ${u.unitName}${u.quantity === 1 ? '' : 's'}`)
                        .join(' + ')}
                    </span>
                    <span className="mop-item-total">{rs(item.lineTotal)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className={`mop-timer ${secondsLeft <= 10 ? 'urgent' : ''}`}>
          Auto-deny in <strong>{secondsLeft}s</strong>
        </div>

        {error && <div className="mop-error">{error}</div>}

        <form onSubmit={approve}>
          <label htmlFor="mop-password">Enter your password to approve</label>
          <input
            id="mop-password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Your password"
            disabled={busy}
          />
          <div className="mop-actions">
            <button
              type="button"
              className="mop-deny"
              onClick={() => deny(current.requestId, 'denied')}
              disabled={busy}
            >
              Deny
            </button>
            <button type="submit" className="mop-approve" disabled={busy || !password}>
              {busy ? 'Checking…' : 'Approve'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default ManagerOverridePopup;

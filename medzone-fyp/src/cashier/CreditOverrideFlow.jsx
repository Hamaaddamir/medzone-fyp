import { useState, useEffect, useCallback, useRef } from 'react';
import { useSocket } from '../context/SocketContext';
import creditOverrideService from '../services/creditOverride.service';
import { getCartState } from './cartStore';
import CreditOverrideInPerson from './CreditOverrideInPerson';
import './CreditOverrideFlow.css';

/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  BATCH E2 — remote manager approval over Socket.io.                     ║
 * ║                                                                          ║
 * ║  The manager approves on their OWN device. Their password is never       ║
 * ║  typed on a shared till in front of a queue, and they never have to      ║
 * ║  walk to the counter — which is the point: the E1 flow quietly taught    ║
 * ║  managers to hand their password to a cashier rather than keep           ║
 * ║  interrupting their day.                                                 ║
 * ║                                                                          ║
 * ║  The CONTRACT with the POS is unchanged from E1, deliberately:           ║
 * ║    props  — { customer, overLimitBy, onApproved(requestId), onCancel }   ║
 * ║    effect — call onApproved(requestId) exactly once, when a manager has  ║
 * ║             genuinely approved. PosScreen hands that id to the sale,     ║
 * ║             which re-verifies it server-side; the till itself never      ║
 * ║             decides anything.                                            ║
 * ║  Nothing outside this file changed when E1 became E2.                    ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 *
 * States: idle → requesting → waiting → approved | denied | expired | locked
 *                                     | manager_offline
 */

const REQUEST_SECONDS = 60;

function CreditOverrideFlow({ customer, overLimitBy, onApproved, onCancel }) {
  const { socket } = useSocket();

  const [state, setState] = useState('idle');
  const [requestId, setRequestId] = useState(null);
  const [error, setError] = useState('');
  const [managerName, setManagerName] = useState('');
  const [denyReason, setDenyReason] = useState('');
  const [attemptsLeft, setAttemptsLeft] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(REQUEST_SECONDS);
  const [lockSecondsLeft, setLockSecondsLeft] = useState(0);
  // Set when the server says nobody is reachable and the cashier chooses to
  // fetch the manager instead. Renders E1's component in place of this one.
  const [inPerson, setInPerson] = useState(false);

  // onApproved must fire exactly once. Without this guard a socket event that
  // arrived twice — a reconnect replaying, or the auto-proceed timer racing a
  // re-render — would submit the sale twice against one approval.
  const approvedOnce = useRef(false);
  // Read inside socket handlers and timers, which are registered once and must
  // not be torn down and rebuilt every time the id changes.
  const requestIdRef = useRef(null);
  useEffect(() => { requestIdRef.current = requestId; }, [requestId]);

  const rs = (n) => `Rs ${Number(n || 0).toFixed(2)}`;

  // ─── Raise the request ────────────────────────────────────────────────────
  const sendRequest = useCallback(async () => {
    setState('requesting');
    setError('');
    setDenyReason('');
    setAttemptsLeft(null);
    approvedOnce.current = false;

    try {
      // The cart is read from the store rather than taken as a prop, so the
      // component's interface stays byte-identical to E1's. The server
      // re-prices these lines itself — what is sent here identifies the
      // medicines, it does not set the amount the manager is shown.
      const cart = getCartState();
      const res = await creditOverrideService.requestRemote({
        customerId: customer._id,
        discountPercent: cart.discountPercent || 0,
        // Batch F3 — every unit row on the line, not just Strip/Loose, so a
        // Box (or any other pack level) still counts toward the total the
        // manager is shown. Zero-quantity rows are harmless; the server
        // filters them the same way the sale endpoint does.
        items: (cart.items || []).map((i) => ({
          medicineId: i.medicineId,
          units: i.units,
        })),
      });

      if (res?.code === 'MANAGER_OFFLINE' || res?.error === 'MANAGER_OFFLINE') {
        setState('manager_offline');
        return;
      }

      setRequestId(res.requestId);
      setSecondsLeft(res.expiresIn || REQUEST_SECONDS);
      setState('waiting');
    } catch (err) {
      setError(err?.message || 'Could not reach the manager.');
      setState('idle');
    }
  }, [customer]);

  // ─── Socket events ────────────────────────────────────────────────────────
  // Every handler checks the event's requestId against the one in flight. A
  // cashier who cancels and retries has two ids alive for a moment, and a late
  // answer to the abandoned one must not resolve the current sale.
  useEffect(() => {
    if (!socket) return undefined;

    const mine = (payload) => payload?.requestId && payload.requestId === requestIdRef.current;

    const onApprovedEvent = (payload) => {
      if (!mine(payload)) return;
      setManagerName(payload.managerName || 'your manager');
      setState('approved');
    };

    const onDeniedEvent = (payload) => {
      if (!mine(payload)) return;
      // A wrong password is not a refusal — the manager is still standing
      // there with the popup open and may yet get it right. Showing "Request
      // denied" here would send the cashier away from a sale that is still
      // very much live.
      if (payload.reason === 'wrong_password') {
        setAttemptsLeft(
          typeof payload.attemptsRemaining === 'number' ? payload.attemptsRemaining : null
        );
        return;
      }
      setDenyReason(payload.reason || '');
      setState('denied');
    };

    const onLockedEvent = (payload) => {
      if (!mine(payload)) return;
      const until = payload.lockedUntil ? new Date(payload.lockedUntil).getTime() : 0;
      setLockSecondsLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
      setState('locked');
    };

    socket.on('override_approved', onApprovedEvent);
    socket.on('override_denied', onDeniedEvent);
    socket.on('override_locked', onLockedEvent);
    return () => {
      socket.off('override_approved', onApprovedEvent);
      socket.off('override_denied', onDeniedEvent);
      socket.off('override_locked', onLockedEvent);
    };
  }, [socket]);

  // ─── The 60-second countdown ──────────────────────────────────────────────
  // UX only. The backend's expiresAt is what actually decides whether an
  // approval is still valid — a client timer stops in a backgrounded tab, and
  // must never be what authorises debt.
  useEffect(() => {
    if (state !== 'waiting') return undefined;
    // The transition happens inside the timer callback, not in the effect
    // body: a synchronous setState here re-renders before the effect has
    // finished, which React flags as a cascading render.
    const t = setTimeout(() => {
      if (secondsLeft <= 1) setState('expired');
      else setSecondsLeft((s) => s - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [state, secondsLeft]);

  // Lockout countdown, so the cashier can see when to stop waiting rather than
  // retrying blindly.
  useEffect(() => {
    if (state !== 'locked' || lockSecondsLeft <= 0) return undefined;
    const t = setTimeout(() => setLockSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [state, lockSecondsLeft]);

  // ─── Approved: straight through to the sale ───────────────────────────────
  // A two-second pause so the cashier reads who approved it before the screen
  // changes under them — long enough to register, short enough not to be a
  // queue.
  useEffect(() => {
    if (state !== 'approved' || approvedOnce.current) return undefined;
    const id = requestIdRef.current;
    const t = setTimeout(() => {
      if (approvedOnce.current || !id) return;
      approvedOnce.current = true;
      onApproved(id);
    }, 2000);
    return () => clearTimeout(t);
  }, [state, onApproved]);

  // ─── Cancelling ───────────────────────────────────────────────────────────
  // Tells the server, so the manager's popup closes instead of leaving them
  // approving a sale the till has already walked away from.
  const releaseRequest = useCallback(() => {
    const id = requestIdRef.current;
    if (!id) return;
    creditOverrideService
      .deny({ requestId: id, reason: 'cashier_cancelled' })
      .catch(() => { /* the 60s expiry and the background sweep both close it anyway */ });
  }, []);

  const cancelRequest = useCallback(() => {
    releaseRequest();
    setRequestId(null);
    requestIdRef.current = null;
    setState('idle');
    setSecondsLeft(REQUEST_SECONDS);
    setAttemptsLeft(null);
  }, [releaseRequest]);

  const closeAll = useCallback(() => {
    if (state === 'waiting') releaseRequest();
    onCancel();
  }, [state, releaseRequest, onCancel]);

  const tryAgain = useCallback(() => {
    // A new request means a NEW requestId with a fresh 3-attempt allowance —
    // one fumbled password must not freeze the next customer's sale.
    setRequestId(null);
    requestIdRef.current = null;
    setSecondsLeft(REQUEST_SECONDS);
    setAttemptsLeft(null);
    setState('idle');
  }, []);

  // The manager could not be reached and the cashier chose to fetch them.
  if (inPerson) {
    return (
      <CreditOverrideInPerson
        customer={customer}
        overLimitBy={overLimitBy}
        onApproved={onApproved}
        onCancel={onCancel}
      />
    );
  }

  const header = (
    <>
      <h3>Manager Approval Required</h3>
      <p className="pos-modal-sub">
        Credit limit exceeded by <strong>{rs(overLimitBy)}</strong>. {customer?.name} owes{' '}
        {rs(customer?.currentBalance)} against a limit of {rs(customer?.creditLimit)}.
      </p>
    </>
  );

  return (
    <div className="pos-modal-overlay" onClick={closeAll}>
      <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
        {header}
        {error && <div className="pos-modal-error">{error}</div>}

        {state === 'idle' && (
          <>
            <p className="cof-hint">
              Your manager will get this on their phone or computer. They approve with
              their own password — you never need to see it.
            </p>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Cancel</button>
              <button type="button" className="btn-green" onClick={sendRequest}>
                Request Approval
              </button>
            </div>
          </>
        )}

        {state === 'requesting' && (
          <div className="cof-state">
            <div className="cof-spinner" aria-hidden="true" />
            <p>Sending request to manager…</p>
          </div>
        )}

        {state === 'waiting' && (
          <>
            <div className="cof-state">
              <div className="cof-pulse" aria-hidden="true" />
              <p className="cof-waiting-title">Waiting for manager approval</p>
              <p className="cof-countdown">
                Request expires in <strong>{secondsLeft}s</strong>
              </p>
              {attemptsLeft !== null && (
                <p className="cof-attempts">
                  Manager typed the wrong password — {attemptsLeft} attempt
                  {attemptsLeft === 1 ? '' : 's'} left.
                </p>
              )}
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={cancelRequest}>
                Cancel Request
              </button>
            </div>
          </>
        )}

        {state === 'approved' && (
          <div className="cof-state cof-approved">
            <div className="cof-tick" aria-hidden="true">✓</div>
            <p className="cof-waiting-title">Approved by {managerName}</p>
            <p className="cof-hint">Completing the sale…</p>
          </div>
        )}

        {state === 'denied' && (
          <>
            <div className="cof-state cof-denied">
              <div className="cof-cross" aria-hidden="true">✕</div>
              <p className="cof-waiting-title">Request denied</p>
              {denyReason && denyReason !== 'denied' && denyReason !== 'cashier_cancelled' && (
                <p className="cof-hint">{denyReason}</p>
              )}
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Close</button>
              <button type="button" className="btn-green" onClick={tryAgain}>Try Again</button>
            </div>
          </>
        )}

        {state === 'expired' && (
          <>
            <div className="cof-state">
              <div className="cof-cross cof-muted" aria-hidden="true">⏱</div>
              <p className="cof-waiting-title">Request timed out</p>
              <p className="cof-hint">The manager did not respond.</p>
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Close</button>
              <button type="button" className="btn-green" onClick={tryAgain}>Try Again</button>
            </div>
          </>
        )}

        {state === 'locked' && (
          <>
            <div className="pos-lockout">
              🔒 Too many failed password attempts.
              {lockSecondsLeft > 0 && (
                <>
                  {' '}Try again in{' '}
                  <strong>
                    {Math.floor(lockSecondsLeft / 60)}:
                    {String(lockSecondsLeft % 60).padStart(2, '0')}
                  </strong>.
                </>
              )}
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Close</button>
              <button
                type="button"
                className="btn-green"
                onClick={tryAgain}
                disabled={lockSecondsLeft > 0}
              >
                Try Again
              </button>
            </div>
          </>
        )}

        {state === 'manager_offline' && (
          <>
            <div className="cof-state cof-offline">
              <div className="cof-cross cof-muted" aria-hidden="true">📴</div>
              <p className="cof-waiting-title">Manager is not logged in on any device</p>
              <p className="cof-hint">
                Ask them to log in, or have them come to the counter and approve here.
              </p>
            </div>
            <div className="pos-modal-actions">
              <button type="button" className="btn-outline" onClick={onCancel}>Cancel</button>
              <button type="button" className="btn-green" onClick={() => setInPerson(true)}>
                Use In-Person Override
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default CreditOverrideFlow;

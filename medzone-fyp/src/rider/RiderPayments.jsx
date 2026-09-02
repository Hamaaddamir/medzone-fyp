import { useCallback, useEffect, useState } from 'react';
import riderService from '../services/rider.service';
import './rider.css';

const money = (v) => `Rs ${(Number(v) || 0).toLocaleString()}`;

/** "42m" / "1h 12m" / "overdue by 8m" — never a raw negative number. */
const formatCountdown = (minutes) => {
    if (minutes === null || minutes === undefined) return '—';
    const abs = Math.abs(minutes);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    const text = h > 0 ? `${h}h ${m}m` : `${m}m`;
    return minutes < 0 ? `overdue by ${text}` : text;
};

export default function RiderPayments() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const [showDeposit, setShowDeposit] = useState(false);
    const [showPayout, setShowPayout] = useState(false);
    const [busy, setBusy] = useState(false);
    const [formError, setFormError] = useState('');
    const [notice, setNotice] = useState('');

    const [deposit, setDeposit] = useState({ amount: '', payment_method: 'jazzcash', transaction_reference: '' });
    const [payout, setPayout] = useState({ bankAccount: '', jazzCash: '', easyPaisa: '' });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await riderService.getPayments();
            setData(res.data);
            setPayout(res.data?.payoutAccount || { bankAccount: '', jazzCash: '', easyPaisa: '' });
            setDeposit((d) => ({ ...d, amount: String(res.data?.today?.codOwed || '') }));
            setError('');
        } catch (err) {
            setError(err.message || 'Could not load your payments');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    // The deadline is a live countdown, so re-fetch rather than let the number
    // go stale while the rider stares at it.
    useEffect(() => {
        const timer = setInterval(load, 60000);
        return () => clearInterval(timer);
    }, [load]);

    const submitDeposit = async () => {
        setFormError('');
        const amount = Number(deposit.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            setFormError('Enter the amount you deposited');
            return;
        }
        if (!deposit.transaction_reference.trim()) {
            setFormError('Enter the transaction reference so the admin can verify it');
            return;
        }
        setBusy(true);
        try {
            await riderService.createDeposit({
                amount,
                payment_method: deposit.payment_method,
                transaction_reference: deposit.transaction_reference.trim(),
            });
            setShowDeposit(false);
            setNotice('Deposit recorded. An admin will confirm it shortly.');
            await load();
        } catch (err) {
            setFormError(err.message || 'Could not record the deposit');
        } finally {
            setBusy(false);
        }
    };

    const submitPayout = async () => {
        setFormError('');
        setBusy(true);
        try {
            await riderService.updatePayoutAccount(payout);
            setShowPayout(false);
            setNotice('Payout account updated.');
            await load();
        } catch (err) {
            setFormError(err.message || 'Could not update your payout account');
        } finally {
            setBusy(false);
        }
    };

    if (loading && !data) return <div className="rdr-card"><span className="rdr-muted">Loading…</span></div>;
    if (error && !data) return <div className="rdr-card"><span className="rdr-error">{error}</span></div>;
    if (!data) return null;

    const { today, currentWeek, pastSettlements, deposits, payoutAccount, adminAccounts } = data;

    return (
        <>
            {notice && (
                <div className="rdr-card" style={{ borderLeft: '4px solid #10b981' }}>
                    <span style={{ color: '#065f46', fontSize: 13.5, fontWeight: 600 }}>{notice}</span>
                </div>
            )}

            {/* ── This week, at a glance ── */}
            <div className="rdr-card" style={{ textAlign: 'center', padding: '10px 12px' }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>
                    Deposited: {money(currentWeek.depositedThisWeek)} · Earned: {money(currentWeek.riderEarnings)} ·{' '}
                    <span className={`rdr-badge ${currentWeek.status === 'paid' ? 'rdr-badge-paid' : 'rdr-badge-cod'}`}>
                        {currentWeek.status === 'paid' ? 'Settled ✅' : 'Pending'}
                    </span>
                </span>
            </div>

            {/* ── Today's cash ── */}
            <div className="rdr-money-grid">
                <div className={`rdr-money ${today.isOverdue ? 'overdue' : today.codOwed > 0 ? 'owed' : ''}`}>
                    <div className="rdr-money-label">COD to deposit</div>
                    <div className="rdr-money-value">{money(today.codOwed)}</div>
                    <div className="rdr-money-sub">
                        {today.depositDeadline
                            ? formatCountdown(today.minutesRemaining)
                            : today.codOwed > 0 ? 'Clock out to start the deadline' : 'Nothing owed'}
                    </div>
                </div>
                <div className="rdr-money">
                    <div className="rdr-money-label">This week&apos;s payout</div>
                    <div className="rdr-money-value">{money(currentWeek.riderEarnings)}</div>
                    <div className="rdr-money-sub">Paid on {currentWeek.nextSettlementDate}</div>
                </div>
            </div>

            {today.codOwed > 0 && (
                <div className="rdr-card">
                    <p className="rdr-card-title"><i className="bi bi-cash-stack"></i> Deposit today&apos;s cash</p>
                    {today.capReached && (
                        <p style={{ background: '#fef3c7', color: '#92400e', padding: '9px 11px', borderRadius: 9, fontSize: 12.5, fontWeight: 600 }}>
                            You have reached the Rs {today.codCap} cash limit. Clear this to receive
                            cash orders again — prepaid orders are unaffected.
                        </p>
                    )}
                    <div className="rdr-row">
                        <span>Deadline</span>
                        <span style={{ color: today.isOverdue ? '#dc2626' : undefined }}>
                            {today.depositDeadline ? new Date(today.depositDeadline).toLocaleTimeString() : '—'}
                        </span>
                    </div>
                    <div className="rdr-row"><span>Status</span><span>{today.depositStatus}</span></div>
                    <button className="rdr-btn rdr-btn-primary rdr-btn-block" style={{ marginTop: 10 }}
                        onClick={() => { setShowDeposit(true); setFormError(''); }}>
                        <i className="bi bi-send-check"></i> Pay to Admin
                    </button>
                </div>
            )}

            {/* ── Running week ── */}
            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-calendar-week"></i> This week ({currentWeek.settlementWeekId})</p>
                <div className="rdr-row"><span>Deliveries completed</span><span>{currentWeek.deliveries}</span></div>
                <div className="rdr-row"><span>Delivery fees (gross)</span><span>{money(currentWeek.grossFees)}</span></div>
                <div className="rdr-row"><span>MedZone commission (10%)</span><span>−{money(currentWeek.medzoneCommission)}</span></div>
                <div className="rdr-row"><span>Already settled</span><span>−{money(currentWeek.settlementPaid)}</span></div>
                <div className="rdr-row total"><span>Net payout</span><span>{money(currentWeek.riderEarnings - currentWeek.settlementPaid)}</span></div>
                <p className="rdr-muted" style={{ marginTop: 8, marginBottom: 0 }}>
                    Week runs {currentWeek.weekStart} to {currentWeek.weekEnd}. Settled on{' '}
                    <strong>{currentWeek.nextSettlementDate}</strong>.
                </p>
            </div>

            {/* ── Past settlements ── */}
            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-clock-history"></i> Past settlements</p>
                {pastSettlements.length === 0 ? (
                    <span className="rdr-muted">No past weeks yet.</span>
                ) : pastSettlements.map((w) => (
                    <div key={w.settlementWeekId} style={{ borderBottom: '1px dashed #e5e7eb', padding: '9px 0' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <strong style={{ fontSize: 13.5 }}>{w.settlementWeekId}</strong>
                            <span className={`rdr-badge ${w.status === 'paid' ? 'rdr-badge-paid' : 'rdr-badge-cod'}`}>
                                {w.status === 'paid' ? 'Paid' : 'Pending'}
                            </span>
                        </div>
                        <div className="rdr-muted" style={{ marginTop: 3 }}>
                            {w.deliveries} deliveries · earned {money(w.riderEarnings)}
                            {w.status === 'paid' ? ' · settled' : ''}
                        </div>
                    </div>
                ))}
            </div>

            {/* ── Deposit history ── */}
            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-receipt"></i> My deposits</p>
                {(!deposits || deposits.length === 0) ? (
                    <span className="rdr-muted">No deposits recorded yet.</span>
                ) : deposits.map((d) => (
                    <div key={d._id} style={{ borderBottom: '1px dashed #e5e7eb', padding: '9px 0' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <strong style={{ fontSize: 13.5 }}>{money(d.amount)}</strong>
                            <span className={`rdr-badge ${d.confirmed_by_admin ? 'rdr-badge-paid' : 'rdr-badge-cod'}`}>
                                {d.confirmed_by_admin ? 'Confirmed' : 'Pending'}
                            </span>
                        </div>
                        <div className="rdr-muted" style={{ marginTop: 3 }}>
                            {d.payment_method} · ref {d.transaction_reference || '—'} ·{' '}
                            {new Date(d.deposit_date).toLocaleDateString()}
                        </div>
                    </div>
                ))}
            </div>

            {/* ── Payout account ── */}
            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-bank"></i> My payout account</p>
                <div className="rdr-row"><span>Bank / IBAN</span><span>{payoutAccount.bankAccount || '—'}</span></div>
                <div className="rdr-row"><span>JazzCash</span><span>{payoutAccount.jazzCash || '—'}</span></div>
                <div className="rdr-row"><span>EasyPaisa</span><span>{payoutAccount.easyPaisa || '—'}</span></div>
                <button className="rdr-btn rdr-btn-outline rdr-btn-block" style={{ marginTop: 10 }}
                    onClick={() => { setShowPayout(true); setFormError(''); }}>
                    <i className="bi bi-pencil"></i> Edit payout account
                </button>
            </div>

            {/* ── Deposit modal ── */}
            {showDeposit && (
                <div className="rdr-modal-overlay" onClick={() => !busy && setShowDeposit(false)}>
                    <div className="rdr-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>Pay to Admin</h3>
                        <p className="rdr-muted">
                            Transfer the cash, then record the reference here so an admin can verify it.
                        </p>

                        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 10, padding: '11px 13px', marginBottom: 14 }}>
                            <div style={{ fontSize: 11.5, fontWeight: 800, color: '#047857', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 5 }}>
                                Send to MedZone
                            </div>
                            {adminAccounts.bank && <div className="rdr-row"><span>Bank</span><span>{adminAccounts.bank}</span></div>}
                            {adminAccounts.jazzCash && <div className="rdr-row"><span>JazzCash</span><span>{adminAccounts.jazzCash}</span></div>}
                            {adminAccounts.easyPaisa && <div className="rdr-row"><span>EasyPaisa</span><span>{adminAccounts.easyPaisa}</span></div>}
                        </div>

                        <div className="rdr-field">
                            <label>Amount deposited</label>
                            <input type="number" inputMode="numeric" value={deposit.amount}
                                onChange={(e) => setDeposit({ ...deposit, amount: e.target.value })} />
                        </div>
                        <div className="rdr-field">
                            <label>How did you send it?</label>
                            <select value={deposit.payment_method}
                                onChange={(e) => setDeposit({ ...deposit, payment_method: e.target.value })}>
                                <option value="jazzcash">JazzCash</option>
                                <option value="easypaisa">EasyPaisa</option>
                                <option value="bank">Bank transfer</option>
                            </select>
                        </div>
                        <div className="rdr-field">
                            <label>Transaction reference</label>
                            <input value={deposit.transaction_reference}
                                placeholder="e.g. TXN123456789"
                                onChange={(e) => setDeposit({ ...deposit, transaction_reference: e.target.value })} />
                        </div>

                        {formError && <span className="rdr-error">{formError}</span>}

                        <div className="rdr-btn-row">
                            <button className="rdr-btn rdr-btn-outline" disabled={busy} onClick={() => setShowDeposit(false)}>
                                Cancel
                            </button>
                            <button className="rdr-btn rdr-btn-primary" disabled={busy} onClick={submitDeposit}>
                                {busy ? 'Saving…' : 'I have paid'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Payout modal ── */}
            {showPayout && (
                <div className="rdr-modal-overlay" onClick={() => !busy && setShowPayout(false)}>
                    <div className="rdr-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>Edit payout account</h3>
                        <p className="rdr-muted">Keep at least one method so you can be paid.</p>
                        <div className="rdr-field">
                            <label>Bank account / IBAN</label>
                            <input value={payout.bankAccount}
                                onChange={(e) => setPayout({ ...payout, bankAccount: e.target.value })} />
                        </div>
                        <div className="rdr-field">
                            <label>JazzCash number</label>
                            <input value={payout.jazzCash} placeholder="03XXXXXXXXX"
                                onChange={(e) => setPayout({ ...payout, jazzCash: e.target.value })} />
                        </div>
                        <div className="rdr-field">
                            <label>EasyPaisa number</label>
                            <input value={payout.easyPaisa} placeholder="03XXXXXXXXX"
                                onChange={(e) => setPayout({ ...payout, easyPaisa: e.target.value })} />
                        </div>
                        {formError && <span className="rdr-error">{formError}</span>}
                        <div className="rdr-btn-row">
                            <button className="rdr-btn rdr-btn-outline" disabled={busy} onClick={() => setShowPayout(false)}>
                                Cancel
                            </button>
                            <button className="rdr-btn rdr-btn-primary" disabled={busy} onClick={submitPayout}>
                                {busy ? 'Saving…' : 'Save'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

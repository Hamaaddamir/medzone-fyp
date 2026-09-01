import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import riderService from '../services/rider.service';
import chatService from '../services/chat.service';
import api from '../services/api';
import './rider.css';

const FAQ = [
    {
        q: 'How do I deposit the COD cash I collected?',
        a: 'Open Payments and tap "Pay to Admin". Transfer the amount to the MedZone account shown, then enter the transaction reference. An admin verifies it against the receiving account and your balance clears.',
    },
    {
        q: 'When do I get paid?',
        a: 'Earnings run on a Saturday-to-Thursday week and are paid out the following Friday. Payments shows the current week, the payout date, and every past week with its status.',
    },
    {
        q: 'How much do I earn per delivery?',
        a: 'You keep 90% of the delivery fee; MedZone takes 10% as commission. Every order card shows the exact figure before you accept.',
    },
    {
        q: 'What if the customer refuses the order?',
        a: 'On the active delivery, tap "Customer refused — return to pharmacy". Take the order back and the manager will give you a 4-digit code. Once you enter it the order closes and you owe nothing for it.',
    },
    {
        q: 'The customer will not give me the code. What now?',
        a: 'Do not hand the order over. Ask them to open Track Order, where the code is shown, or tap Resend. Three wrong codes are recorded as a fraud flag, so never guess — report the issue below instead.',
    },
    {
        q: 'Why have I stopped getting cash orders?',
        a: 'Un-deposited cash is capped at Rs 5,000. Above that you keep receiving prepaid orders but not cash ones, until your deposit is confirmed.',
    },
    {
        q: 'What happens if I miss the deposit deadline?',
        a: 'You have 60 minutes after clocking out. Past that you are warned, then an hour later your account is deactivated, and after a day a fraud flag is recorded. Three fraud flags mean a permanent ban.',
    },
];

export default function RiderSupport() {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();

    const [orders, setOrders] = useState([]);
    const [orderId, setOrderId] = useState(searchParams.get('orderId') || '');
    const [issue, setIssue] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [sent, setSent] = useState(false);
    const [openFaq, setOpenFaq] = useState(null);
    const [chatError, setChatError] = useState('');

    // Recent deliveries populate the "which order?" dropdown.
    useEffect(() => {
        let active = true;
        riderService.getDeliveries({ scope: 'today' })
            .then((res) => active && setOrders(res.data || []))
            .catch(() => { /* the dropdown just offers "not order-specific" */ });
        return () => { active = false; };
    }, []);

    // Arriving from the active delivery's Message button: open that customer's
    // thread immediately rather than making the rider hunt for it.
    const targetUserId = searchParams.get('userId');
    useEffect(() => {
        if (!targetUserId) return;
        let active = true;
        chatService.createConversation(targetUserId)
            .then(() => active && navigate('/rider/chat', { replace: true }))
            .catch((err) => active && setChatError(
                err.message || 'That conversation is not available — the delivery may have finished.'
            ));
    }, [targetUserId, navigate]);

    const submit = async () => {
        setError('');
        if (issue.trim().length < 10) {
            setError('Please describe the issue in a little more detail (at least 10 characters).');
            return;
        }
        setBusy(true);
        try {
            await riderService.reportIssue({ orderId: orderId || '', issue: issue.trim() });
            setSent(true);
            setIssue('');
            setOrderId('');
        } catch (err) {
            setError(err.message || 'Could not send your report');
        } finally {
            setBusy(false);
        }
    };

    const contactAdmin = async () => {
        setChatError('');
        setBusy(true);
        try {
            // Find an admin to talk to. The backend allows rider↔admin threads
            // unconditionally, precisely so this button always has a destination.
            const res = await api.get('/chat/conversations');
            const existing = (res.data?.data || []).find((c) =>
                (c.participants || []).some((p) => p.role === 'admin')
            );
            if (existing) {
                navigate('/rider/chat');
                return;
            }
            setChatError('No admin conversation yet — send a report below and an admin will reply.');
        } catch (err) {
            setChatError(err.response?.data?.message || 'Could not open a chat right now.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            {chatError && (
                <div className="rdr-card" style={{ borderLeft: '4px solid #f59e0b' }}>
                    <span style={{ fontSize: 13.5, color: '#92400e' }}>{chatError}</span>
                </div>
            )}

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-headset"></i> Need a hand?</p>
                <p className="rdr-muted" style={{ marginBottom: 10 }}>
                    Report a problem with a specific delivery, or message an admin directly.
                </p>
                <button className="rdr-btn rdr-btn-outline rdr-btn-block" disabled={busy} onClick={contactAdmin}>
                    <i className="bi bi-chat-dots"></i> Contact Admin
                </button>
            </div>

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-flag"></i> Report an issue</p>

                {sent ? (
                    <div className="rdr-empty">
                        <span className="rdr-empty-icon">✅</span>
                        <div className="rdr-empty-title">Report sent</div>
                        <div className="rdr-muted">An admin will be in touch. You can send another below.</div>
                        <button className="rdr-btn rdr-btn-outline" style={{ marginTop: 12 }}
                            onClick={() => setSent(false)}>
                            Report something else
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="rdr-field">
                            <label>Which delivery?</label>
                            <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                                <option value="">Not about a specific order</option>
                                {orders.map((o) => (
                                    <option key={o._id} value={o._id}>
                                        {o.orderId} — {o.customerName}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="rdr-field">
                            <label>What went wrong?</label>
                            <textarea
                                value={issue}
                                onChange={(e) => { setIssue(e.target.value); setError(''); }}
                                placeholder="Describe what happened — the address was wrong, the customer would not give the code, the order was damaged…"
                            />
                            {error && <span className="rdr-error">{error}</span>}
                        </div>
                        <button className="rdr-btn rdr-btn-primary rdr-btn-block" disabled={busy} onClick={submit}>
                            {busy ? 'Sending…' : 'Send report'}
                        </button>
                    </>
                )}
            </div>

            <div className="rdr-card">
                <p className="rdr-card-title"><i className="bi bi-question-circle"></i> Common questions</p>
                {FAQ.map((item, i) => (
                    <div className="rdr-faq" key={item.q}>
                        <button className="rdr-faq-q" onClick={() => setOpenFaq(openFaq === i ? null : i)}>
                            {item.q}
                            <i className={`bi ${openFaq === i ? 'bi-chevron-up' : 'bi-chevron-down'}`}></i>
                        </button>
                        {openFaq === i && <div className="rdr-faq-a">{item.a}</div>}
                    </div>
                ))}
            </div>
        </>
    );
}

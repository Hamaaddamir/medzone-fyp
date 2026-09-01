import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../../services/api';
import orderService from '../../services/order.service';
import { useSocket } from '../../context/SocketContext';
import './DeliveryOtpCard.css';

/**
 * The customer's handover code, shown while their rider is at the door.
 *
 * Deliberately self-contained — props in, no page-specific assumptions — because
 * this card lives on Track Order today and moves to the Live Tracking tab in a
 * later batch. Moving it should be a change of mount point, not a rewrite.
 *
 * Renders nothing unless the backend says a code is live for this order
 * (`order.otpActive`), so it can be mounted unconditionally in a list of orders.
 *
 * @param {object} props.order  one order from GET /orders/user/my
 */
export default function DeliveryOtpCard({ order }) {
    const { otpGenerated } = useSocket();

    // Seeded from the order, then overwritten by a socket push (first issue or a
    // resend), so the card is correct on load AND live afterwards.
    const [otp, setOtp] = useState(order?.deliveryOTP || '');
    const [rider, setRider] = useState(null);
    const [copied, setCopied] = useState(false);
    const [cooldown, setCooldown] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const copyTimer = useRef(null);

    useEffect(() => {
        if (order?.deliveryOTP) setOtp(order.deliveryOTP);
    }, [order?.deliveryOTP]);

    // A push for THIS order replaces the code — including a resend, where the
    // stale one would otherwise stay on screen and keep being read out.
    useEffect(() => {
        if (!otpGenerated || !order) return;
        if (String(otpGenerated.orderId) !== String(order._id)) return;
        if (otpGenerated.otp) setOtp(otpGenerated.otp);
        if (otpGenerated.rider) setRider(otpGenerated.rider);
    }, [otpGenerated, order]);

    useEffect(() => {
        if (cooldown <= 0) return undefined;
        const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);

    useEffect(() => () => clearTimeout(copyTimer.current), []);

    if (!order?.otpActive || !otp) return null;

    // Prefer the populated rider on the order; fall back to whatever the socket
    // push carried.
    const riderName = order.riderId?.name || rider?.name || 'Your rider';
    const riderPhone = order.riderId?.phone || rider?.phone || '';
    const riderPhoto = order.riderId?.documents?.riderPhoto || rider?.photo || null;

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(otp);
            setCopied(true);
            clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied(false), 2000);
        } catch {
            // Clipboard is unavailable over plain HTTP and in some in-app
            // browsers. The digits are already on screen, so this is cosmetic.
            setError('Could not copy — just read the code out to your rider.');
        }
    };

    const resend = async () => {
        setBusy(true);
        setError('');
        try {
            const res = await orderService.resendDeliveryOtp(order._id);
            if (res?.data?.otp) setOtp(res.data.otp);
            setCooldown(60);
        } catch (err) {
            // The server enforces its own 60s cooldown; mirror whatever it says
            // rather than guessing.
            if (err?.retryAfterSeconds) setCooldown(err.retryAfterSeconds);
            setError(err?.message || 'Could not send a new code');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="otpc-card">
            <div className="otpc-head">
                {riderPhoto ? (
                    <img className="otpc-avatar" src={mediaUrl(riderPhoto)} alt={riderName} />
                ) : (
                    <div className="otpc-avatar otpc-avatar-fallback">
                        {riderName.trim().charAt(0).toUpperCase()}
                    </div>
                )}
                <div className="otpc-head-text">
                    <div className="otpc-title">🔔 {riderName} has arrived!</div>
                    <div className="otpc-sub">Order {order.orderId}</div>
                </div>
            </div>

            <div className="otpc-code" aria-label={`Your delivery code is ${otp.split('').join(' ')}`}>
                {otp.split('').map((digit, i) => (
                    <span className="otpc-digit" key={`${i}-${digit}`}>{digit}</span>
                ))}
            </div>

            <p className="otpc-hint">Share this OTP with your rider to confirm delivery</p>

            <div className="otpc-actions">
                <button type="button" className="otpc-btn otpc-btn-primary" onClick={copy}>
                    {copied ? '✅ Copied' : '📋 Show to Rider'}
                </button>
                <button
                    type="button"
                    className="otpc-btn otpc-btn-ghost"
                    onClick={resend}
                    disabled={busy || cooldown > 0}
                >
                    {cooldown > 0 ? `🔄 Resend in ${cooldown}s` : busy ? '🔄 Sending…' : '🔄 Resend'}
                </button>
            </div>

            {riderPhone && (
                <a className="otpc-call" href={`tel:${riderPhone}`}>
                    <i className="bi bi-telephone-fill"></i> Call {riderName} — {riderPhone}
                </a>
            )}

            {error && <p className="otpc-error">{error}</p>}
        </div>
    );
}

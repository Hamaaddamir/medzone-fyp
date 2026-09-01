import { useState } from 'react';
import { mediaUrl } from '../../services/api';
import orderService from '../../services/order.service';
import StarRating from '../StarRating';
import './RiderReviewPrompt.css';

const MAX_COMMENT = 500;

/**
 * "How was your delivery?" — shown once, after a delivery completes.
 *
 * Deliberately built to the same contract as DeliveryOtpCard: props in, no
 * page-specific assumptions, and `return null` unless the SERVER says it should
 * appear. That is what makes it safe to mount unconditionally inside a list of
 * orders, and what will make moving it to the Live Tracking tab in a later batch a
 * change of mount point rather than a rewrite.
 *
 * The gate is `orderStatus === 'Delivered' && riderId && !riderReviewed`.
 * `riderReviewed` comes from GET /orders/user/my, so a submitted review makes the
 * popup disappear permanently — the frontend never has to remember anything.
 *
 * Skipping is local-only and deliberately not persisted server-side: a customer
 * who dismisses the popup and reloads gets one more chance to rate, which is
 * gentler than burning their only opportunity on a stray tap. There is no pressure
 * either way — Skip is a real, equal option, not a hidden link.
 *
 * @param {object}   props.order  one order from GET /orders/user/my
 * @param {function} props.onDone called after a successful submit, so the page can
 *                                refetch and pick up the new riderReviewed flag
 */
export default function RiderReviewPrompt({ order, onDone }) {
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [skipped, setSkipped] = useState(false);
    const [thanks, setThanks] = useState(false);

    const eligible =
        order?.orderStatus === 'Delivered' && !!order?.riderId && !order?.riderReviewed;

    if (!eligible || skipped) return null;

    const riderName = order.riderId?.name || 'your rider';
    const riderPhoto = order.riderId?.documents?.riderPhoto || null;

    const submit = async () => {
        if (!rating) {
            setError('Please pick a rating first.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            await orderService.submitRiderReview(order._id, { rating, comment: comment.trim() });
            setThanks(true);
            // Let the thank-you land before the parent refetches the order and the
            // card unmounts itself.
            setTimeout(() => onDone?.(), 1400);
        } catch (err) {
            setError(err?.message || 'Could not submit your review.');
            setBusy(false);
        }
    };

    return (
        <div className="rvw-overlay">
            <div className="rvw-card" role="dialog" aria-label="Rate your delivery">
                {thanks ? (
                    <>
                        <div className="rvw-icon">🎉</div>
                        <h3 className="rvw-title">Thank you for your feedback!</h3>
                        <p className="rvw-sub">It helps us keep good riders on the road.</p>
                    </>
                ) : (
                    <>
                        {riderPhoto ? (
                            <img className="rvw-avatar" src={mediaUrl(riderPhoto)} alt={riderName} />
                        ) : (
                            <div className="rvw-icon">🛵</div>
                        )}

                        <h3 className="rvw-title">
                            How was your delivery experience with {riderName}?
                        </h3>
                        <p className="rvw-sub">Order #{order.orderId}</p>

                        <div className="rvw-stars">
                            <StarRating
                                value={rating}
                                interactive
                                size="large"
                                onSelect={(n) => { setRating(n); setError(''); }}
                            />
                        </div>

                        <textarea
                            className="rvw-comment"
                            value={comment}
                            maxLength={MAX_COMMENT}
                            onChange={(e) => setComment(e.target.value)}
                            placeholder="Anything you'd like to add? (optional)"
                            aria-label="Comment"
                            rows={3}
                        />
                        <div className="rvw-count">
                            {comment.length} / {MAX_COMMENT}
                        </div>

                        {error && <p className="rvw-error">{error}</p>}

                        <div className="rvw-actions">
                            <button
                                type="button"
                                className="rvw-btn rvw-btn-primary"
                                onClick={submit}
                                disabled={busy}
                            >
                                {busy ? 'Submitting…' : 'Submit Review'}
                            </button>
                            <button
                                type="button"
                                className="rvw-btn rvw-btn-ghost"
                                onClick={() => setSkipped(true)}
                                disabled={busy}
                            >
                                Skip
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

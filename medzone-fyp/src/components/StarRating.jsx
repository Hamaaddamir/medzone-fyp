import './StarRating.css';

/**
 * Five stars, read-only or clickable.
 *
 * Promoted out of pages/medzone/PharmacyDetail.jsx, which is where it started and
 * where it is still used. Batch 3 needs stars in five more places — the customer's
 * review popup, the rider's profile, the admin modal, the admin review table and
 * the manager's rider dropdown — and there were already two hand-rolled
 * `'★'.repeat(n)` helpers going their own way in the rider pages. One component
 * instead of seven variants.
 *
 * The `.review-stars` / `.star-icon` class names come with it unchanged, so
 * PharmacyDetail's existing styling in user-pharmacies.css keeps applying and the
 * page looks exactly as it did. StarRating.css only adds what pages that do NOT
 * load that sheet need.
 *
 * The rating colour convention lives in utils/rating.js rather than here: a helper
 * exported beside a component breaks Vite fast refresh.
 *
 * @param {number}   props.value        stars filled, 0–5
 * @param {boolean}  props.interactive  clickable, for input
 * @param {function} props.onSelect     called with 1–5 when a star is clicked
 * @param {string}   props.size         '' | 'large'
 */
export default function StarRating({
  value = 0,
  interactive = false,
  onSelect = () => {},
  size = '',
}) {
  const filled = Math.round(Number(value) || 0);

  return (
    <span className="review-stars" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((num) => (
        <span
          key={num}
          className={[
            'star-icon',
            num <= filled ? 'filled' : 'empty',
            interactive ? 'interactive' : '',
            size,
          ].filter(Boolean).join(' ')}
          onClick={interactive ? () => onSelect(num) : undefined}
          onKeyDown={
            interactive
              ? (e) => {
                // A clickable span is not focusable by default and gets no
                // keyboard activation for free, so both are wired explicitly.
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(num);
                }
              }
              : undefined
          }
          tabIndex={interactive ? 0 : undefined}
          role={interactive ? 'button' : undefined}
          aria-label={interactive ? `Rate ${num} star${num > 1 ? 's' : ''}` : undefined}
        >
          ★
        </span>
      ))}
    </span>
  );
}

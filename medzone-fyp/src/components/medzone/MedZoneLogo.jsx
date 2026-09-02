import './MedZoneLogo.css';

/**
 * The MedZone brand lockup: a location pin carrying a medical cross, next to the
 * serif wordmark and (optionally) the tagline.
 *
 * The mark is an inline SVG so it stays crisp at any size and can be recoloured
 * by CSS; the wordmark is real text, so it is selectable, searchable and scales
 * with the user's font settings rather than being baked into an image.
 *
 * @param {'light'|'brand'} props.tone   'light' for green/dark backgrounds
 *                                       (white pin, white type — the header),
 *                                       'brand' for white backgrounds.
 * @param {boolean} props.showTagline    render "Your Health, Delivered"
 * @param {string}  props.size           'sm' | 'md' | 'lg'
 */
export default function MedZoneLogo({ tone = 'light', showTagline = false, size = 'md', className = '' }) {
    return (
        <span className={`mz-logo mz-logo-${tone} mz-logo-${size} ${className}`.trim()}>
            <svg
                className="mz-logo-mark"
                viewBox="0 0 500 560"
                role="img"
                aria-label="MedZone"
                focusable="false"
            >
                {/* Pin: a teardrop whose tip marks the pharmacy's location. */}
                <path
                    className="mz-logo-pin"
                    d="M250 18C121 18 18 121 18 250c0 155 232 292 232 292s232-137 232-292C482 121 379 18 250 18z"
                />
                {/* Cross: two rounded bars, centred in the pin's head. */}
                <rect className="mz-logo-cross" x="128" y="208" width="244" height="92" rx="26" />
                <rect className="mz-logo-cross" x="204" y="132" width="92" height="244" rx="26" />
            </svg>

            <span className="mz-logo-text">
                <span className="mz-logo-word">MedZone</span>
                {showTagline && <span className="mz-logo-tagline">Your Health, Delivered</span>}
            </span>
        </span>
    );
}

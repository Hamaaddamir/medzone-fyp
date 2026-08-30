import { useState } from 'react';
import { mediaUrl } from '../services/api';

/**
 * Medicine thumbnail with a graceful fallback.
 *
 * Handles two distinct failure modes that the previous inline `{med.image ? …}`
 * checks conflated:
 *   1. no image recorded at all — an empty `image` field
 *   2. an image path that no longer resolves — the row still points at a file
 *      that has since been removed from disk, which rendered as the browser's
 *      broken-image icon
 *
 * Both land on the same placeholder. Each caller passes its own placeholder
 * class so the component drops into the existing card designs unchanged.
 */
export default function MedicineImage({
  src,
  alt = '',
  className,
  style,
  placeholderClassName = 'med-placeholder-icon',
  placeholder = '💊',
}) {
  const [failed, setFailed] = useState(false);
  const [renderedSrc, setRenderedSrc] = useState(src);

  // A card can be recycled for a different medicine as a list re-renders, so a
  // previous failure must not stick to the next image. This is React's
  // "adjust state during render" pattern, which avoids the extra render pass an
  // effect would add here.
  if (src !== renderedSrc) {
    setRenderedSrc(src);
    setFailed(false);
  }

  if (!src || failed) {
    return (
      <span className={placeholderClassName} style={style} role="img" aria-label={alt || 'No image available'}>
        {placeholder}
      </span>
    );
  }

  return (
    <img
      src={mediaUrl(src)}
      alt={alt}
      className={className}
      style={style}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

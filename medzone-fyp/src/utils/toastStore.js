// Module-level toast queue, mirroring the cashier stores' useSyncExternalStore
// pattern. Kept outside React so non-component code — the socket context, an API
// error handler — can raise a toast without prop-drilling or a provider.

const MAX_VISIBLE = 3;
const DEFAULT_DURATION_MS = 2000;

let toasts = [];
let nextId = 1;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getToasts() {
  return toasts;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dismissToast(id) {
  const next = toasts.filter((t) => t.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
}

/**
 * Raise a toast.
 *
 * @param {object}  toast
 * @param {string}  toast.title    bold first line
 * @param {string} [toast.message] one-line detail
 * @param {'success'|'info'|'warning'} [toast.variant='info'] drives the border colour
 * @param {string} [toast.key]     de-duplication key — a repeat while the first
 *                                 is still visible is ignored, which is what
 *                                 stops the 30s poll re-toasting the same unread
 *                                 notification every cycle.
 */
export function showToast({ title, message = '', variant = 'info', key, duration = DEFAULT_DURATION_MS }) {
  if (!title) return null;
  if (key && toasts.some((t) => t.key === key)) return null;

  const id = nextId++;
  // Newest first, and only ever MAX_VISIBLE on screen — an unbounded stack from
  // a burst of socket events would cover the page.
  toasts = [{ id, title, message, variant, key }, ...toasts].slice(0, MAX_VISIBLE);
  emit();

  if (duration > 0) {
    setTimeout(() => dismissToast(id), duration);
  }
  return id;
}

// Module-level confirm-dialog queue, mirroring toastStore's useSyncExternalStore
// pattern. Replaces window.confirm() app-wide with an in-app modal (rendered by
// ConfirmDialog.jsx, mounted once in App.jsx) so non-component code can also
// request a confirmation without prop-drilling or a provider.

let current = null;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getConfirm() {
  return current;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Ask the user to confirm a destructive or non-trivial action.
 * Resolves true if the user confirmed, false if they cancelled or dismissed.
 *
 * @param {object} opts
 * @param {string}  opts.title
 * @param {string} [opts.message]
 * @param {string} [opts.confirmText='Confirm']
 * @param {string} [opts.cancelText='Cancel']
 * @param {boolean} [opts.danger=false] styles the confirm button red for destructive actions
 * @returns {Promise<boolean>}
 */
export function confirmAction({ title, message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    current = {
      title,
      message,
      confirmText,
      cancelText,
      danger,
      resolve: (value) => {
        current = null;
        emit();
        resolve(value);
      },
    };
    emit();
  });
}

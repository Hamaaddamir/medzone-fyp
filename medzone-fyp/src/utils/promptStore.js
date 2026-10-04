// Module-level prompt-dialog queue, same pattern as confirmStore. Replaces the
// rare window.prompt() calls app-wide with an in-app modal (PromptDialog.jsx,
// mounted once in App.jsx) that collects a single line of text.

let current = null;
let nextId = 1;
const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getPrompt() {
  return current;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Ask the user for a single line of free text.
 * Resolves the entered string (possibly empty) if submitted, or null if
 * cancelled/dismissed — mirroring window.prompt()'s contract.
 *
 * @param {object} opts
 * @param {string}  opts.title
 * @param {string} [opts.message]
 * @param {string} [opts.placeholder]
 * @param {string} [opts.defaultValue='']
 * @param {string} [opts.confirmText='Submit']
 * @param {string} [opts.cancelText='Cancel']
 * @returns {Promise<string|null>}
 */
export function promptAction({ title, message = '', placeholder = '', defaultValue = '', confirmText = 'Submit', cancelText = 'Cancel' }) {
  return new Promise((resolve) => {
    current = {
      id: nextId++,
      title,
      message,
      placeholder,
      defaultValue,
      confirmText,
      cancelText,
      resolve: (value) => {
        current = null;
        emit();
        resolve(value);
      },
    };
    emit();
  });
}

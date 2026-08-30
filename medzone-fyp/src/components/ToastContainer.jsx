import { useSyncExternalStore } from 'react';
import { getToasts, subscribe, dismissToast } from '../utils/toastStore';
import './ToastContainer.css';

// Renders the toast queue in the top-right corner. Mounted once in App.jsx
// outside the router so a toast survives navigation.
export default function ToastContainer() {
  const toasts = useSyncExternalStore(subscribe, getToasts);

  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="region" aria-live="polite" aria-label="Notifications">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast-card toast-${toast.variant}`}
          role="status"
          onClick={() => dismissToast(toast.id)}
        >
          <div className="toast-title">{toast.title}</div>
          {toast.message && <div className="toast-message">{toast.message}</div>}
        </div>
      ))}
    </div>
  );
}

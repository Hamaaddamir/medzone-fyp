import { useSyncExternalStore } from 'react';
import { getConfirm, subscribe } from '../utils/confirmStore';

// Renders the single pending confirmAction() request, if any. Mounted once in
// App.jsx so any component (or non-component module) can request a
// confirmation without its own modal state. Reuses the .salt-confirm-overlay
// pattern already used in PharmacistUI/Medicines.jsx and MasterCatalogueModal.
export default function ConfirmDialog() {
  const confirm = useSyncExternalStore(subscribe, getConfirm);

  if (!confirm) return null;

  return (
    <div className="salt-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="global-confirm-title">
      <div className="salt-confirm">
        <h3 id="global-confirm-title">{confirm.title}</h3>
        {confirm.message && <p>{confirm.message}</p>}
        <div className="salt-confirm-actions">
          <button type="button" className="salt-confirm-cancel" onClick={() => confirm.resolve(false)}>
            {confirm.cancelText}
          </button>
          <button
            type="button"
            className={confirm.danger ? 'salt-confirm-danger' : 'salt-confirm-ok'}
            onClick={() => confirm.resolve(true)}
            autoFocus
          >
            {confirm.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

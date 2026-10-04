import { useState, useSyncExternalStore } from 'react';
import { getPrompt, subscribe } from '../utils/promptStore';

// Renders the single pending promptAction() request, if any. Mounted once in
// App.jsx. Reuses the .salt-confirm-overlay shell with a text input added.
export default function PromptDialog() {
  const prompt = useSyncExternalStore(subscribe, getPrompt);

  if (!prompt) return null;

  // Keying on prompt.id forces a remount for each new request, which is how
  // the input picks up a fresh defaultValue without a setState-in-effect.
  return <PromptDialogBody key={prompt.id} prompt={prompt} />;
}

function PromptDialogBody({ prompt }) {
  const [value, setValue] = useState(prompt.defaultValue || '');
  const submit = () => prompt.resolve(value);

  return (
    <div className="salt-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="global-prompt-title">
      <div className="salt-confirm">
        <h3 id="global-prompt-title">{prompt.title}</h3>
        {prompt.message && <p>{prompt.message}</p>}
        <input
          type="text"
          className="salt-prompt-input"
          value={value}
          placeholder={prompt.placeholder}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') prompt.resolve(null);
          }}
        />
        <div className="salt-confirm-actions">
          <button type="button" className="salt-confirm-cancel" onClick={() => prompt.resolve(null)}>
            {prompt.cancelText}
          </button>
          <button type="button" className="salt-confirm-ok" onClick={submit}>
            {prompt.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';

export function ListAddButton({ noun, disabled, onClick }: {
  noun: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return <button type="button" className="primary list-add" disabled={disabled} onClick={onClick}>
    <Plus size={16} /> Add {noun.toLowerCase()}
  </button>;
}

export function ListAddForm({ noun, open, disabled, invalid, onOpen, onCancel, onSave, children }: {
  noun: string;
  open: boolean;
  disabled: boolean;
  invalid: boolean;
  onOpen: () => void;
  onCancel: () => void;
  onSave: () => Promise<void>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  if (!open) return <ListAddButton noun={noun} disabled={disabled} onClick={onOpen} />;
  return (
    <form className="list-add-form" onSubmit={async event => {
      event.preventDefault();
      if (busy || disabled || invalid) return;
      setBusy(true);
      try { await onSave(); } finally { setBusy(false); }
    }}>
      <fieldset disabled={busy || disabled}>{children}</fieldset>
      <div className="list-form-actions">
        <button type="button" className="list-cancel" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || disabled || invalid}>Add {noun.toLowerCase()}</button>
      </div>
    </form>
  );
}

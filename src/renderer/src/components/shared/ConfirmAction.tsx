import { useId, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastContext';

interface Confirmation {
  question: string;
  details?: string;
  confirmLabel: string;
  phrase?: string;
  success?: string;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmDialog({ question, details, confirmLabel, phrase, success, onConfirm, onClose }: Confirmation & { onClose: () => void }) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const showToast = useToast();

  const confirm = async () => {
    if (busy || (phrase && text.trim() !== phrase)) return;
    setBusy(true);
    try {
      await onConfirm();
      if (success) showToast(success);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(message.includes('active preset')
        ? 'This item is used by an active preset. Update or delete the preset first.'
        : message, 'error');
    } finally {
      onClose();
    }
  };

  return (
    <ModalDialog className="backup-restore-dialog confirm-dialog" initialFocus={cancel}
      aria-labelledby={id} aria-describedby={id + '-description'} onDismiss={busy ? undefined : onClose}>
      <TriangleAlert className="confirm-icon" size={26} aria-hidden="true" />
      <div>
        <h2 id={id}>{question}</h2>
        <p id={id + '-description'}>{details && details + ' '}This can't be undone.</p>
        {phrase && <label className="confirm-phrase">
          Type {phrase} to confirm
          <input disabled={busy} value={text} onChange={event => setText(event.target.value)} />
        </label>}
        <div className="confirm-actions">
          <button type="button" ref={cancel} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="danger confirm-submit" disabled={busy || (!!phrase && text.trim() !== phrase)}
            onClick={() => void confirm()}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </div>
    </ModalDialog>
  );
}

type ConfirmButtonProps = Confirmation & Omit<ComponentPropsWithoutRef<'button'>, 'onClick'>;

export function ConfirmButton({ question, details, confirmLabel, success, phrase, onConfirm, ...button }: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" {...button} aria-haspopup="dialog" onClick={() => setOpen(true)} />
    {open && <ConfirmDialog question={question} details={details} confirmLabel={confirmLabel}
      success={success} phrase={phrase} onConfirm={onConfirm} onClose={() => setOpen(false)} />}
  </>;
}

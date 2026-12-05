import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AiTriageTarget } from '../../../../shared/types';

interface AiSendConfirmationModalProps {
  opener?: HTMLButtonElement | null;
  target: AiTriageTarget;
  firstScreenshot: { preview?: string } | null;
  refining: boolean;
  refreshed: boolean;
  checking: boolean;
  onCancel(): void;
  onSend(includeFirstScreenshot: boolean): void;
}

export function AiSendConfirmationModal({
  target, firstScreenshot, refining, refreshed, checking, onCancel, onSend, opener
}: AiSendConfirmationModalProps) {
  const [includeFirstScreenshot, setIncludeFirstScreenshot] = useState(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef(onCancel);
  const dialogId = useId();
  const willSendScreenshot = firstScreenshot !== null && includeFirstScreenshot;

  useEffect(() => { cancelRef.current = onCancel; }, [onCancel]);

  useEffect(() => {
    cancelButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('summary, input:not(:disabled), button:not(:disabled)'));
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      const focused = document.activeElement;
      if (event.shiftKey && (focused === first || !dialog.contains(focused))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (focused === last || !dialog.contains(focused))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (opener?.isConnected && !opener.disabled) opener.focus();
    };
  }, [opener]);

  return createPortal(
    <div className="support-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section
        className="support-modal ai-send-confirmation"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        aria-describedby={`${dialogId}-destination ${dialogId}-models ${dialogId}-details${refreshed ? ` ${dialogId}-refresh` : ''}`}
      >
        <h2 id={`${dialogId}-title`}>{refining ? 'Confirm AI refinement' : 'Confirm AI Triage'}</h2>
        <div className="ai-send-destination">
          <p id={`${dialogId}-destination`}><strong>Sends to: {target.provider === 'Gemini' ? 'Gemini (Google)' : target.provider}</strong></p>
          <p id={`${dialogId}-models`}>
            <strong>Model:</strong> {target.model}
            {target.fallbackModels.length > 0 && <> · <strong>Fallbacks:</strong> {target.fallbackModels.join(', ')}</>}
          </p>
          <details>
            <summary>Details</summary>
            <code>{target.endpoint}</code>
          </details>
        </div>
        <p id={`${dialogId}-details`}>
          This request sends report text and context to this destination.
          {refining && ' It also sends your correction.'}
        </p>
        {refreshed && <p id={`${dialogId}-refresh`} role="status">The request details changed. Review them before sending.</p>}
        {firstScreenshot && (
          <div className="ai-screenshot-choice">
            <label className="ai-screenshot-row">
              <input
                type="checkbox"
                checked={includeFirstScreenshot}
                disabled={checking}
                aria-describedby={`${dialogId}-timing`}
                onChange={(event) => setIncludeFirstScreenshot(event.target.checked)}
              />
              <span>Also send the first screenshot</span>
              {firstScreenshot.preview && <img src={firstScreenshot.preview} alt="" width={64} height={40} />}
            </label>
            <p id={`${dialogId}-timing`}>Text only is usually ready in a few seconds. Including the screenshot takes up to a minute but gives more specific suggestions.</p>
          </div>
        )}
        {checking && <p role="status">Checking the current request…</p>}
        <footer>
          <button type="button" ref={cancelButtonRef} onClick={onCancel}>Cancel</button>
          <button className="primary" type="button" disabled={checking} onClick={() => onSend(willSendScreenshot)}>
            {willSendScreenshot ? 'Send with screenshot' : 'Send text only'}
          </button>
        </footer>
      </section>
    </div>,
    document.body
  );
}

import { useId, useRef, useState } from 'react';
import { ModalDialog } from './ModalDialog';
import type { AiTriageTarget } from '../../../../shared/types';

interface AiSendConfirmationModalProps {
  opener?: HTMLButtonElement | null;
  target: AiTriageTarget;
  firstScreenshot: { label: string; preview?: string; imageProps?: React.ImgHTMLAttributes<HTMLImageElement> } | null;
  toastSlot?: React.ReactNode;
  refining: boolean;
  refreshed: boolean;
  checking: boolean;
  onCancel(): void;
  onSend(includeFirstScreenshot: boolean): void;
}

export function AiSendConfirmationModal({
  target, firstScreenshot, toastSlot, refining, refreshed, checking, onCancel, onSend, opener
}: AiSendConfirmationModalProps) {
  const [includeFirstScreenshot, setIncludeFirstScreenshot] = useState(false);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogId = useId();
  const willSendScreenshot = firstScreenshot !== null && includeFirstScreenshot;

  return (
      <ModalDialog
        className="support-modal ai-send-confirmation"
        initialFocus={cancelButtonRef}
        opener={opener}
        onDismiss={onCancel}
        dismissOnBackdrop
        aria-labelledby={`${dialogId}-title`}
        aria-describedby={`${dialogId}-destination ${dialogId}-models`}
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
        <p>
          This request sends report text and context to this destination.
          {refining && ' It also sends your correction.'}
        </p>
        {refreshed && <p role="status">The request details changed. Review them before sending.</p>}
        {firstScreenshot && (
          <label className="ai-screenshot-row ai-screenshot-choice">
            <span className="ai-screenshot-copy">
              <span className="ai-screenshot-title">
                <input
                  type="checkbox"
                  checked={includeFirstScreenshot}
                  disabled={checking}
                  aria-labelledby={`${dialogId}-screenshot`}
                  aria-describedby={`${dialogId}-timing`}
                  onChange={(event) => setIncludeFirstScreenshot(event.target.checked)}
                />
                <span id={`${dialogId}-screenshot`}>Also send this screenshot <span className="ai-screenshot-name">{firstScreenshot.label}</span></span>
              </span>
              <span className="ai-screenshot-hint" id={`${dialogId}-timing`}>Text only is usually ready in a few seconds. Including the screenshot takes up to a minute but gives more specific suggestions.</span>
            </span>
            {firstScreenshot.preview && <img {...firstScreenshot.imageProps} src={firstScreenshot.preview} alt={firstScreenshot.label} width={160} height={100} />}
          </label>
        )}
        {checking && <p role="status">Checking the current request…</p>}
        <footer>
          <button type="button" ref={cancelButtonRef} onClick={onCancel}>Cancel</button>
          <button className="primary" type="button" disabled={checking} onClick={() => onSend(willSendScreenshot)}>
            {willSendScreenshot ? 'Send with screenshot' : 'Send text only'}
          </button>
        </footer>
        {toastSlot}
      </ModalDialog>
  );
}

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CircleCheck } from 'lucide-react';
import { ConfirmButton } from './ConfirmAction';
import { ModalDialog } from './ModalDialog';
import { submitSupportFeedback } from '../../utils/supportFeedback';
import {
  MAX_SUPPORT_EMAIL_LENGTH,
  validSupportVersions,
  type SupportVersions
} from '../../../../shared/supportFeedback';
import {
  appendSupportText,
  copySupportReport,
  getSupportDraftController,
  requestSupportEmail,
  selectedSupportText,
  supportCategoryLabels,
  supportReportText,
  type SupportDraftMode,
  type SupportHandoffResult,
  type SupportTextSelection
} from '../../utils/supportDraft';

export type SupportModalMode = SupportDraftMode;

interface SupportModalProps {
  mode: SupportModalMode;
  open: boolean;
  opener?: HTMLElement | null;
  onClose: () => void;
  textSelections?: readonly SupportTextSelection[];
}

const noTextSelections: readonly SupportTextSelection[] = [];

function titleForMode(mode: SupportModalMode): string {
  if (mode === 'ai_output') return 'Report inappropriate AI output';
  return mode === 'feature' ? 'Request a feature' : 'Report a bug';
}

function SupportReference({ reference }: { reference: string }) {
  const [notice, setNotice] = useState('');
  async function copy() {
    try {
      await window.bugPocket.copyText(reference);
      setNotice('Reference copied.');
    } catch {
      setNotice('Could not copy. Select the reference and copy it manually.');
    }
  }
  return (
    <>
      <div className="support-reference">
        <span>Reference: {reference}</span>
        <button type="button" onClick={() => void copy()}>Copy</button>
      </div>
      <p>Quote this if you email us.</p>
      <div role="status">{notice && <p>{notice}</p>}</div>
    </>
  );
}

export function SupportModal({ mode, open, onClose, opener, textSelections = noTextSelections }: SupportModalProps) {
  const controller = getSupportDraftController(mode);
  const draft = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [versions, setVersions] = useState<SupportVersions | null>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionNotice, setSelectionNotice] = useState('');
  const [handoff, setHandoff] = useState<SupportHandoffResult | null>(null);
  const [handoffBusy, setHandoffBusy] = useState<'copy' | 'email' | null>(null);
  const handoffInFlight = useRef(false);
  const handoffVersion = useRef(0);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const reportRef = useRef<HTMLTextAreaElement | null>(null);
  const footer = useRef<HTMLElement>(null);
  const formId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const sent = draft.result?.success === true;

  useLayoutEffect(() => {
    if (!open) return;
    if (sent) heading.current?.focus();
    else messageRef.current?.focus();
  }, [open, sent]);

  useLayoutEffect(() => {
    if (open && draft.result) footer.current?.scrollIntoView({ block: 'nearest' });
  }, [open, draft.result]);

  useLayoutEffect(() => {
    if (open) controller.reopen();
  }, [open, controller]);

  const closeAndKeepDraft = (): void => {
    setSelectedIds([]);
    setSelectionNotice('');
    handoffVersion.current += 1;
    setHandoff(null);
    onClose();
  };

  useEffect(() => {
    // Reopening never overwrites an existing message/email; uninserted choices reset.
    setSelectedIds([]);
    setSelectionNotice('');
    handoffVersion.current += 1;
    setHandoff(null);
  }, [mode, open, draft.category]);

  useEffect(() => { setHandoff(null); }, [draft.message, draft.email]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setVersions(undefined);
    void window.bugPocket.getSupportVersions().then(value => {
      if (active) setVersions(validSupportVersions(value) ? value : null);
    }).catch(() => { if (active) setVersions(null); });
    return () => { active = false; };
  }, [open]);

  if (!open) return null;

  if (sent) {
    const close = () => {
      controller.discard();
      onClose();
    };
    const sendAnother = () => {
      setSelectedIds([]);
      setSelectionNotice('');
      controller.update({ message: '' });
    };
    return (
      <ModalDialog className="support-modal" opener={opener} onDismiss={close} dismissOnBackdrop
        aria-labelledby={formId + '-title'} aria-describedby={formId + '-thanks'}>
        <h2 className="support-sent" id={formId + '-title'} ref={heading} tabIndex={-1}>
          <CircleCheck size={22} aria-hidden="true" />Report sent
        </h2>
        <p id={formId + '-thanks'} role="status">
          {draft.email ? "Thanks. We'll reply to " + draft.email + "." : "Thanks for your feedback."}
        </p>
        {draft.result?.report_id && <SupportReference reference={draft.result.report_id} />}
        <footer>
          <button type="button" onClick={sendAnother}>Send another</button>
          <button type="button" className="primary" onClick={close}>Close</button>
        </footer>
      </ModalDialog>
    );
  }

  const preview = selectedSupportText(textSelections, selectedIds);
  const report = supportReportText(draft, versions ?? null);
  const failed = draft.result?.success === false || versions === null;
  const canCopy = Boolean(draft.message.trim());
  const inputDisabled = draft.isSubmitting || handoffBusy !== null;

  const handoffReport = async (action: 'copy' | 'email'): Promise<void> => {
    if (handoffInFlight.current || draft.isSubmitting) return;
    if (action === 'copy' && !canCopy) return;
    handoffInFlight.current = true;
    const version = handoffVersion.current;
    setHandoffBusy(action);
    setHandoff(null);
    try {
      const result = action === 'copy'
        ? await copySupportReport(report, window.bugPocket.copyText)
        : await requestSupportEmail(report, window.bugPocket.openSupportEmail);
      if (version !== handoffVersion.current) return;
      setHandoff(result);
      if (!result.success) {
        reportRef.current?.focus();
        reportRef.current?.select();
      }
    } finally {
      handoffInFlight.current = false;
      setHandoffBusy(null);
    }
  };

  const insertSelectedText = (): void => {
    if (!preview || inputDisabled) return;
    controller.update({ message: appendSupportText(draft.message, preview) });
    setSelectedIds([]);
    setSelectionNotice('Selected current text added. You can edit or remove it in the message.');
    messageRef.current?.focus();
  };

  const send = (): void => {
    if (handoffInFlight.current || !versions || !canCopy || draft.isSubmitting) return;
    setHandoff(null);
    void controller.submit(payload => submitSupportFeedback(window.bugPocket.sendFeedback, payload));
  };

  const discard = (): void => {
    if (controller.discard()) onClose();
  };

  return (
      <ModalDialog
        className="support-modal"
        opener={opener}
        onDismiss={closeAndKeepDraft}
        dismissOnBackdrop
        aria-labelledby={`${formId}-title`}
        aria-describedby={formId + "-consent"}
        style={{ maxHeight: '90vh', overflowY: 'auto' }}
      >
        <header>
          <h2 id={formId + '-title'}>{titleForMode(draft.category)}</h2>
          {(draft.message || draft.email) && (
            <ConfirmButton className="danger" disabled={inputDisabled} question="Discard this support draft?"
              confirmLabel="Discard draft" success="Support draft discarded" onConfirm={discard}>Discard draft</ConfirmButton>
          )}
        </header>

        <label>
          <span>Category</span>
          <select value={draft.category} disabled={inputDisabled} onChange={(event) => controller.update({ category: event.target.value as SupportModalMode })}>
            <option value="bug">{supportCategoryLabels.bug}</option>
            <option value="feature">{supportCategoryLabels.feature}</option>
            <option value="ai_output">{supportCategoryLabels.ai_output}</option>
          </select>
        </label>

        {textSelections.length > 0 && (
          <fieldset disabled={inputDisabled}>
            <legend>Choose current text to include</legend>
            <p>Nothing is selected automatically. Current text may include your edits; it is not a saved original AI response. Preview your choices before inserting them.</p>
            {textSelections.map((option) => (
              <label key={option.id}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(option.id)}
                  disabled={inputDisabled || !option.text.trim()}
                  onChange={(event) => setSelectedIds((current) => event.target.checked
                    ? [...current, option.id]
                    : current.filter((id) => id !== option.id))}
                />
                <span>{option.label}{!option.text.trim() ? ' (empty)' : ''}</span>
              </label>
            ))}
            <label>
              <span>Selected text preview</span>
              <textarea value={preview} readOnly placeholder="Choose text above to preview it here." />
            </label>
            <button type="button" disabled={!preview || inputDisabled} onClick={insertSelectedText}>Insert selected text into message</button>
            {selectionNotice && <p role="status">{selectionNotice}</p>}
          </fieldset>
        )}

        <label>
          <span>Message</span>
          <textarea
            ref={messageRef}
            value={draft.message}
            onChange={(event) => controller.update({ message: event.target.value })}
            placeholder="Describe what you want to report."
            disabled={inputDisabled}
            rows={3}
          />
        </label>

        <label>
          <span>Email <em>optional</em></span>
          <input type="email" value={draft.email} maxLength={MAX_SUPPORT_EMAIL_LENGTH} onChange={(event) => controller.update({ email: event.target.value })} placeholder="you@example.com" disabled={inputDisabled} />
        </label>
        <label>
          <span>Preview</span>
          <textarea ref={reportRef} value={report} readOnly rows={6} />
        </label>
        {versions === undefined && <p role="status">Loading versions…</p>}
        <p id={formId + '-consent'}>This sends your message to Examen QA. See the <a
          href="https://bugpocket.app/privacy#contacting-support"
          onClick={event => {
            event.preventDefault();
            void window.bugPocket.openExternalUrl(event.currentTarget.href);
          }}>privacy policy</a>.</p>
        {failed && (
          <div className="support-fallback">
            <p className="support-callout" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              {draft.result?.error ?? 'Could not load versions. Your draft has been kept.'}
            </p>
            <button type="button" disabled={inputDisabled || !canCopy} onClick={() => void handoffReport('copy')}>Copy report</button>
            <button type="button" disabled={inputDisabled || !canCopy} onClick={() => void handoffReport('email')}>Email instead</button>
          </div>
        )}
        {handoff && <p className={handoff.success ? 'support-modal-success' : 'support-modal-error'}
          role={handoff.success ? 'status' : 'alert'}>{handoff.message}</p>}
        <footer ref={footer}>
          <button type="button" onClick={closeAndKeepDraft}>Cancel</button>
          <button className="primary" type="button" disabled={inputDisabled || !canCopy || !versions}
            onClick={send}>{draft.isSubmitting ? 'Sending…' : 'Send'}</button>
        </footer>
      </ModalDialog>
  );
}

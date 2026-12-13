import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Download, Trash2, X } from 'lucide-react';
import { removalQuestion, screenshotLabel } from '../../../shared/attachmentNames';
import { friendlyError } from '../../../shared/userErrors';
import type { useAttachmentSpotlight } from '../hooks/useAttachmentSpotlight';
import { useScreenshotActions } from '../hooks/useScreenshotActions';
import { ConfirmButton } from './shared/ConfirmAction';
import { ModalDialog } from './shared/ModalDialog';
import { ToastDestination, useToast } from './shared/ToastContext';
import { ScreenshotAnnotator } from './ScreenshotAnnotator';
import { ScreenshotViewport } from './ScreenshotViewport';

interface Props {
  gallery: ReturnType<typeof useAttachmentSpotlight>;
  workspaceId: string | null;
  title: string;
  reportId: string;
  readOnly: boolean;
  onRemove(id: number, scope: 'screenshot' | 'edit'): Promise<void>;
}

export function AttachmentGallery({ gallery, workspaceId, title, reportId, readOnly, onRemove }: Props) {
  const { attachments, attachmentPreviews, selected, index, select, current, preview, history, open, closeViewer } = gallery;
  const images = useScreenshotActions();
  const showToast = useToast();
  const strip = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const count = attachments.length;

  useEffect(() => {
    const button = strip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    const row = strip.current;
    if (open || !row || !button) return;
    const left = button.offsetLeft - 4;
    const right = button.offsetLeft + button.offsetWidth + 4;
    if (left < row.scrollLeft) row.scrollLeft = left;
    if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth;
  }, [selected?.id, open]);

  // A focused Next/Previous button can become disabled, or a canvas can
  // unmount. Keep the keyboard inside the viewer after either transition.
  useLayoutEffect(() => {
    const dialog = close.current?.closest('dialog');
    if (dialog && (!dialog.contains(document.activeElement) || document.activeElement?.matches(':disabled'))) {
      close.current?.focus({ preventScroll: true });
    }
  }, [selected?.id, current?.id]);

  if (!selected) return <p className="muted">No screenshots attached.</p>;
  const name = screenshotLabel(selected);
  const target = { attachmentId: selected.id, workspaceId };
  const source = () => target;
  const dataUrl = attachmentPreviews[selected.id];

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || count < 2) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const next = index + (event.key === 'ArrowLeft' ? -1 : 1);
    event.preventDefault();
    if (!attachments[next]) return;
    select(next);
    if (strip.current?.contains(event.target as Node)) {
      strip.current.querySelectorAll('button')[next]?.focus({ preventScroll: true });
    }
  }

  async function download() {
    try { await window.bugPocket.downloadAttachment(selected.id); }
    catch (error) { showToast(friendlyError(error), 'error'); }
  }

  const controls = count > 1 && (
    <div className="screenshot-navigation">
      <button type="button" className="icon-button" aria-label="Previous screenshot" title="Previous screenshot (Left arrow)"
        disabled={index === 0} onClick={() => select(index - 1)}><ChevronLeft size={18} /></button>
      <span aria-live="polite" aria-atomic="true">{index + 1} / {count}</span>
      <button type="button" className="icon-button" aria-label="Next screenshot" title="Next screenshot (Right arrow)"
        disabled={index === count - 1} onClick={() => select(index + 1)}><ChevronRight size={18} /></button>
    </div>
  );

  return (
    <div className="screenshots">
      <figure>
        <div onKeyDown={navigate}>
          {dataUrl ? (
            <button type="button" className="screenshot-preview-button" {...images.bind(source)}
              aria-label={`Open ${name} preview`} onClick={gallery.openViewer}>
              <img src={dataUrl} alt={name} />
            </button>
          ) : (
            <div className="screenshot-placeholder">{dataUrl === undefined ? 'Preview loading...' : 'Preview unavailable.'}</div>
          )}
          {count > 1 && (
            <div className="screenshot-strip" ref={strip} role="group" aria-label="Screenshots">
              {attachments.map((attachment, i) => {
                const label = screenshotLabel(attachment);
                return (
                  <button type="button" key={attachment.id} aria-label={label}
                    aria-pressed={i === index} title={label}
                    onClick={() => select(i)}
                    {...images.bind(() => {
                      select(i);
                      return { attachmentId: attachment.id, workspaceId };
                    })}>
                    {attachmentPreviews[attachment.id] ? <img src={attachmentPreviews[attachment.id]} alt="" /> : '…'}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <figcaption>
          <span>{name}</span>
          <span className="attachment-actions">
            <button type="button" className="icon-button" title="Download screenshot" aria-label={`Download ${name}`}
              onClick={() => void download()}><Download size={15} /></button>
            {!readOnly && <ConfirmButton className="icon-button danger" title="Remove attachment" aria-label={`Remove ${name}`}
              question={removalQuestion(selected, reportId)}
              confirmLabel="Remove screenshot" success="Screenshot removed" onConfirm={() => onRemove(selected.id, 'screenshot')}>
              <Trash2 size={15} /></ConfirmButton>}
          </span>
        </figcaption>
      </figure>
      {controls}
      {open && (
        <ModalDialog className="spotlight-panel" aria-label={`${name} preview`} onDismiss={closeViewer}
          initialFocus={close} dismissOnBackdrop onKeyDown={navigate}>
          <header className="spotlight-header">
            <div>
              <h2>{title}</h2>
              <p>{name}</p>
            </div>
            {controls}
            <button ref={close} type="button" className="icon-button" aria-label="Close preview" onClick={closeViewer}><X size={18} /></button>
          </header>
          <div className="spotlight-stage">
            {!preview ? <div className="spotlight-message">Preview unavailable.</div> : readOnly ? (
              <ScreenshotViewport key={selected.id}>
                <img className="spotlight-readonly-image" tabIndex={0} {...images.bind(source)} src={preview} alt={name} />
              </ScreenshotViewport>
            ) : (
              <ScreenshotAnnotator key={current.id} reportTarget={target} activeAttachmentId={current.id}
                imageDataUrl={preview} fileName={name} versionHistory={history?.lineage}
                onDeleteEdit={id => onRemove(id, 'edit')}
                versionPreviews={history?.lineagePreviews} onSelectVersion={gallery.selectVersion} onSave={gallery.saveAnnotation} />
            )}
          </div>
          <ToastDestination />
        </ModalDialog>
      )}
    </div>
  );
}

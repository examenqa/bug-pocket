import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ConfirmButton } from './shared/ConfirmAction';
import { ScreenshotViewport } from './ScreenshotViewport';
import { useScreenshotActions } from '../hooks/useScreenshotActions';
import { UserError, friendlyError } from '../../../shared/userErrors';
import { useToast } from './shared/ToastContext';
import type { Attachment } from '../../../shared/types';

type AnnotationMode = 'arrow' | 'freehand' | 'text' | 'blur';

interface ScreenshotAnnotatorProps {
  activeAttachmentId?: number;
  reportTarget?: { attachmentId: number; workspaceId: string | null };
  imageDataUrl: string;
  fileName?: string;
  saveLabel?: string;
  showSaveButton?: boolean;
  versionHistory?: Attachment[];
  versionPreviews?: Record<number, string>;
  onDeleteEdit?: (id: number) => Promise<void>;
  onSelectVersion?: (attachment: Attachment) => void;
  onSave: (dataUrl: string) => Promise<void>;
}

export interface ScreenshotAnnotatorHandle {
  save: () => Promise<void>;
}

interface Point {
  x: number;
  y: number;
}

interface TextDraft {
  point: Point;
  text: string;
  caretVisible: boolean;
}

function annotationColor(): string {
  if (typeof window === 'undefined') return 'rgb(229, 57, 53)';
  return getComputedStyle(document.documentElement).getPropertyValue('--annotation-red').trim() || 'rgb(229, 57, 53)';
}
const strokeShadow = 'rgba(6, 27, 66, 0.18)';

export const ScreenshotAnnotator = forwardRef<ScreenshotAnnotatorHandle, ScreenshotAnnotatorProps>(function ScreenshotAnnotator(
  { activeAttachmentId, reportTarget, imageDataUrl, fileName, saveLabel = 'Save annotated copy', showSaveButton = true, versionHistory = [], versionPreviews = {}, onSelectVersion, onDeleteEdit, onSave },
  ref
) {
  const showToast = useToast();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const startPoint = useRef<Point | null>(null);
  const historyRef = useRef<string[]>([]);
  const [mode, setMode] = useState<AnnotationMode>('arrow');
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [saving, setSaving] = useState(false);

  const originalHintId = useId();
  const hasChanges = canUndo || Boolean(textDraft?.text.trim());
  const noChanges = 'No changes to save';

  const getContext = (canvas = canvasRef.current): CanvasRenderingContext2D | null => {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return null;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = annotationColor();
    ctx.fillStyle = annotationColor();
    ctx.shadowColor = strokeShadow;
    ctx.shadowBlur = 1;
    ctx.font = '700 18px system-ui, sans-serif';
    return ctx;
  };

  const pushHistory = (): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const snapshot = canvas.toDataURL('image/png');
    if (snapshot === historyRef.current.at(-1)) return;
    historyRef.current = [...historyRef.current, snapshot].slice(-30);
    setCanUndo(historyRef.current.length > 1);
  };

  const resetHistory = (): void => {
    const canvas = canvasRef.current;
    historyRef.current = canvas ? [canvas.toDataURL('image/png')] : [];
    setCanUndo(false);
  };

  const restoreHistoryImage = (dataUrl: string): void => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const image = new Image();
    image.onload = () => {
      clearCanvas(canvas);
      ctx.drawImage(image, 0, 0, canvas.width / getDpr(), canvas.height / getDpr());
    };
    image.src = dataUrl;
  };

  const undo = (): void => {
    if (saving) return;
    clearTextDraft();
    if (textDraft?.text.trim()) return;
    clearCanvas(previewCanvasRef.current);
    if (historyRef.current.length <= 1) return;
    historyRef.current = historyRef.current.slice(0, -1);
    const previous = historyRef.current[historyRef.current.length - 1];
    restoreHistoryImage(previous);
    setCanUndo(historyRef.current.length > 1);
  };

  useEffect(() => {
    clearCanvas(canvasRef.current);
    clearCanvas(previewCanvasRef.current);
    historyRef.current = [];
    setCanUndo(false);

    const resizeCanvas = (): void => {
      const image = imageRef.current;
      const canvas = canvasRef.current;
      const previewCanvas = previewCanvasRef.current;
      if (!image || !canvas || !previewCanvas) return;
      const rect = image.getBoundingClientRect();
      const width = reportTarget ? image.naturalWidth / getDpr() : Math.round(rect.width);
      const height = reportTarget ? image.naturalHeight / getDpr() : Math.round(rect.height);
      if (!width || !height) return;
      resizeDrawingCanvas(canvas, width, height, true);
      resizeDrawingCanvas(previewCanvas, width, height, false);
      if (!historyRef.current.length) resetHistory();
    };

    resizeCanvas();
    const observer = new ResizeObserver(resizeCanvas);
    if (imageRef.current) observer.observe(imageRef.current);
    window.addEventListener('resize', resizeCanvas);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resizeCanvas);
    };
  }, [imageDataUrl]);

  useEffect(() => {
    if (!textDraft) return;
    renderTextDraft(textDraft);
    const timer = window.setInterval(() => {
      setTextDraft((current) => (current ? { ...current, caretVisible: !current.caretVisible } : current));
    }, 520);
    return () => window.clearInterval(timer);
  }, [textDraft?.point.x, textDraft?.point.y, textDraft?.text]);

  useEffect(() => {
    if (textDraft) renderTextDraft(textDraft);
  }, [textDraft?.caretVisible]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || document.querySelector('.confirm-dialog:modal')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [textDraft, saving]);

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = imageRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * event.currentTarget.width / (getDpr() * rect.width),
      y: (event.clientY - rect.top) * event.currentTarget.height / (getDpr() * rect.height)
    };
  };

  const drawArrow = (from: Point, to: Point, canvas = canvasRef.current): void => {
    const ctx = getContext(canvas);
    if (!ctx) return;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < 8) return;

    const angle = Math.atan2(dy, dx);
    const headLength = Math.min(24, Math.max(15, length * 0.22));
    const headWidth = Math.min(18, Math.max(11, headLength * 0.72));
    const shaftEnd = {
      x: to.x - Math.cos(angle) * (headLength * 0.7),
      y: to.y - Math.sin(angle) * (headLength * 0.7)
    };
    const left = {
      x: to.x - Math.cos(angle) * headLength + Math.cos(angle - Math.PI / 2) * headWidth,
      y: to.y - Math.sin(angle) * headLength + Math.sin(angle - Math.PI / 2) * headWidth
    };
    const right = {
      x: to.x - Math.cos(angle) * headLength + Math.cos(angle + Math.PI / 2) * headWidth,
      y: to.y - Math.sin(angle) * headLength + Math.sin(angle + Math.PI / 2) * headWidth
    };

    ctx.save();
    ctx.lineWidth = 5;
    ctx.shadowBlur = 1;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(shaftEnd.x, shaftEnd.y);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(left.x, left.y);
    ctx.quadraticCurveTo(shaftEnd.x, shaftEnd.y, right.x, right.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawText = (text: string, point: Point, canvas = canvasRef.current): void => {
    const ctx = getContext(canvas);
    if (!ctx) return;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.fillText(text, point.x, point.y);
    ctx.restore();
  };

  const prepareFreehandContext = (): CanvasRenderingContext2D | null => {
    const ctx = getContext();
    if (!ctx) return null;
    ctx.lineWidth = 3;
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    return ctx;
  };

  const drawBlur = (from: Point, to: Point, canvas = canvasRef.current, previewOnly = false): void => {
    const image = imageRef.current;
    const ctx = getContext(canvas);
    if (!image || !canvas || !ctx) return;
    const x = Math.min(from.x, to.x);
    const y = Math.min(from.y, to.y);
    const width = Math.abs(to.x - from.x);
    const height = Math.abs(to.y - from.y);
    if (width < 6 || height < 6) return;

    ctx.save();
    ctx.shadowBlur = 0;
    if (!previewOnly) {
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.filter = 'blur(8px)';
      ctx.drawImage(image, 0, 0, canvas.width / getDpr(), canvas.height / getDpr());
      ctx.filter = 'none';
    }
    if (previewOnly) {
      ctx.strokeStyle = 'rgba(229, 57, 53, 0.72)';
      ctx.setLineDash([6, 5]);
      ctx.strokeRect(x, y, width, height);
    }
    ctx.restore();
  };

  const renderTextDraft = (draft: TextDraft): void => {
    const canvas = previewCanvasRef.current;
    const ctx = getContext(canvas);
    if (!canvas || !ctx) return;
    clearCanvas(canvas);
    if (draft.text) drawText(draft.text, draft.point, canvas);
    if (!draft.caretVisible) return;
    const width = draft.text ? ctx.measureText(draft.text).width : 0;
    const caretX = draft.point.x + width + 2;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = annotationColor();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(caretX, draft.point.y - 20);
    ctx.lineTo(caretX, draft.point.y + 5);
    ctx.stroke();
    ctx.restore();
  };

  const clearTextDraft = (): void => {
    setTextDraft(null);
    clearCanvas(previewCanvasRef.current);
  };

  const commitTextDraft = (): void => {
    if (!textDraft) return;
    const text = textDraft.text.trim();
    if (text) {
      drawText(text, textDraft.point);
      pushHistory();
    }
    clearTextDraft();
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (saving || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointFromEvent(event);
    event.currentTarget.focus({ preventScroll: true });
    if (mode === 'text') {
      commitTextDraft();
      setTextDraft({ point, text: '', caretVisible: true });
      return;
    }
    commitTextDraft();
    event.currentTarget.setPointerCapture(event.pointerId);
    startPoint.current = point;
    if (mode === 'freehand') {
      const ctx = getContext();
      ctx?.beginPath();
      ctx?.moveTo(point.x, point.y);
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!startPoint.current) return;
    const point = pointFromEvent(event);
    if (mode === 'arrow') {
      clearCanvas(previewCanvasRef.current);
      drawArrow(startPoint.current, point, previewCanvasRef.current);
      return;
    }
    if (mode === 'blur') {
      clearCanvas(previewCanvasRef.current);
      drawBlur(startPoint.current, point, previewCanvasRef.current, true);
      return;
    }
    if (mode !== 'freehand') return;
    const ctx = getContext();
    if (!ctx) return;
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!startPoint.current) return;
    const point = pointFromEvent(event);
    clearCanvas(previewCanvasRef.current);
    if (mode === 'arrow') {
      drawArrow(startPoint.current, point);
      pushHistory();
    }
    if (mode === 'blur') {
      drawBlur(startPoint.current, point);
      pushHistory();
    }
    if (mode === 'freehand') pushHistory();
    startPoint.current = null;
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>): void => {
    canvasActions.onKeyDown(event);
    if (event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undo();
      return;
    }
    if (mode !== 'text' || !textDraft) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') {
      commitTextDraft();
      return;
    }
    if (event.key === 'Escape') {
      clearTextDraft();
      return;
    }
    if (event.key === 'Backspace') {
      setTextDraft((current) => (current ? { ...current, text: current.text.slice(0, -1), caretVisible: true } : current));
      return;
    }
    if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      setTextDraft((current) => (current ? { ...current, text: `${current.text}${event.key}`, caretVisible: true } : current));
    }
  };

  // Render the original pixels and current overlay at source resolution, independent
  // of display scaling. The text caret and temporary drawing guides are UI only.
  const composite = (): string => {
    const image = imageRef.current;
    const canvas = canvasRef.current;
    if (!image?.naturalWidth || !canvas) throw new UserError('IMAGE_INVALID');
    const merged = document.createElement('canvas');
    merged.width = image.naturalWidth;
    merged.height = image.naturalHeight;
    const ctx = merged.getContext('2d');
    if (!ctx) throw new UserError('IMAGE_INVALID');
    ctx.drawImage(image, 0, 0);
    ctx.drawImage(canvas, 0, 0, merged.width, merged.height);
    if (textDraft?.text.trim()) {
      ctx.scale(merged.width * getDpr() / canvas.width, merged.height * getDpr() / canvas.height);
      drawText(textDraft.text.trim(), textDraft.point, merged);
    }
    return merged.toDataURL('image/png');
  };

  const actions = useScreenshotActions();
  const canvasActions = actions.bind(() => ({ ...reportTarget, png: composite() }));
  const saveAnnotatedImage = async (): Promise<void> => {
    const canvas = canvasRef.current;
    if (saving || !canvas || !imageRef.current?.naturalWidth || (showSaveButton && !hasChanges)) return;
    setSaving(true);
    try {
      const rendered = composite();
      // Quick Capture can attach the original without making an edit.
      if (showSaveButton && rendered === imageDataUrl) showToast(noChanges, 'info');
      else await onSave(rendered);
      clearCanvas(canvas);
      clearCanvas(previewCanvasRef.current);
      clearTextDraft();
      resetHistory();
    } catch (error) {
      showToast(friendlyError(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  useImperativeHandle(ref, () => ({
    save: saveAnnotatedImage
  }));

  const selectMode = (tool: AnnotationMode): void => {
    if (tool !== 'text') commitTextDraft();
    setMode(tool);
  };

  const drawing = (
    <div className={mode === 'text' ? 'annotator-canvas-wrap text-mode' : 'annotator-canvas-wrap'}>
      <img onContextMenu={canvasActions.onContextMenu} ref={imageRef} src={imageDataUrl} alt={fileName ?? 'Attachment preview'} onLoad={() => window.dispatchEvent(new Event('resize'))} />
      <canvas ref={canvasRef} aria-hidden="true" />
      <canvas
        ref={previewCanvasRef}
        {...canvasActions}
        aria-label={fileName ? `Annotation canvas for ${fileName}` : 'Annotation canvas'}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      />
    </div>
  );

  return (
    <div className="annotator">
      <div className="annotator-toolbar" aria-label="Annotation tools">
        {(['arrow', 'freehand', 'text', 'blur'] as AnnotationMode[]).map((tool) => (
          <button key={tool} className={mode === tool ? 'active' : ''} onClick={() => selectMode(tool)}>
            {tool === 'freehand' ? 'Freehand' : tool === 'blur' ? 'Mask' : tool[0].toUpperCase() + tool.slice(1)}
          </button>
        ))}
        <button disabled={saving || !hasChanges} onClick={undo}>
          Undo
        </button>
        {showSaveButton && (
          <span title={!hasChanges ? noChanges : undefined}>
            <button className="annotator-save primary" disabled={saving || !hasChanges} title={!hasChanges ? noChanges : undefined}
              onClick={() => void saveAnnotatedImage()}>
              {saving ? 'Saving...' : saveLabel}
            </button>
          </span>
        )}
      </div>
      {activeAttachmentId && versionHistory.length > 1 && (
        <div className="annotator-version-history" aria-label="Version History">
          <div>
            <strong>Version History</strong>
            <span>{versionHistory.length} versions</span>
          </div>
          <div className="annotator-version-strip">
            {versionHistory.map((attachment, index) => {
              const label = index === 0 ? 'Original' : `Edit ${index}`;
              const originalHint = 'Remove the whole screenshot from the gallery instead';
              return (
                <div className="annotator-version" key={attachment.id}>
                  <button
                    className={attachment.id === activeAttachmentId ? 'version-preview active' : 'version-preview'}
                    {...(reportTarget && versionPreviews[attachment.id]?.startsWith('data:image/png;')
                      ? actions.bind(() => ({ ...reportTarget, png: versionPreviews[attachment.id] }))
                      : {})}
                    aria-pressed={attachment.id === activeAttachmentId}
                    onClick={() => onSelectVersion?.(attachment)}
                    type="button"
                  >
                    {versionPreviews[attachment.id] && <img src={versionPreviews[attachment.id]} alt="" />}
                    <small>{label}</small>
                  </button>
                  {onDeleteEdit && (index === 0 ? (
                    <span title={originalHint} tabIndex={0} aria-describedby={originalHintId}>
                      <span id={originalHintId} hidden>{originalHint}</span>
                      <button type="button" className="version-delete danger" disabled aria-label="Delete Original"
                        aria-describedby={originalHintId} title={originalHint}><Trash2 size={14} /></button>
                    </span>
                  ) : (
                    <ConfirmButton className="version-delete danger" disabled={saving} title={`Delete ${label}`} aria-label={`Delete ${label}`}
                      question={`Delete ${label}?`} details="The other versions stay." hint={fileName} confirmLabel={`Delete ${label}`}
                      success={`${label} deleted`} onConfirm={() => onDeleteEdit(attachment.id)}><Trash2 size={14} /></ConfirmButton>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {reportTarget ? <ScreenshotViewport>{drawing}</ScreenshotViewport> : drawing}
    </div>
  );
});

function getDpr(): number {
  return window.devicePixelRatio || 1;
}

function resizeDrawingCanvas(canvas: HTMLCanvasElement, width: number, height: number, preserve: boolean): void {
  const dpr = getDpr();
  const nextWidth = Math.max(1, Math.round(width * dpr));
  const nextHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width === nextWidth && canvas.height === nextHeight) return;

  const previous = document.createElement('canvas');
  previous.width = canvas.width;
  previous.height = canvas.height;
  previous.getContext('2d')?.drawImage(canvas, 0, 0);

  canvas.width = nextWidth;
  canvas.height = nextHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (preserve && previous.width && previous.height) {
    ctx.drawImage(previous, 0, 0, previous.width / dpr, previous.height / dpr, 0, 0, width, height);
  }
}

function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

import React, { useEffect, useRef, useState } from 'react';

function localPoint(event: React.PointerEvent<HTMLDivElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
    y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top))
  };
}

function normalizeRect(startX: number, startY: number, endX: number, endY: number) {
  return {
    left: Math.min(startX, endX),
    top: Math.min(startY, endY),
    width: Math.abs(endX - startX),
    height: Math.abs(endY - startY)
  };
}

function pngBytesToDataUrl(pngBytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const rendererBytes = new Uint8Array(pngBytes.byteLength);
    rendererBytes.set(pngBytes);
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Screenshot bytes could not be decoded.'));
    reader.readAsDataURL(new Blob([rendererBytes.buffer], { type: 'image/png' }));
  });
}

export function SnipOverlay() {
  const [source, setSource] = useState('');
  const [rect, setRect] = useState<ReturnType<typeof normalizeRect> | null>(null);
  const [isFinishing, setIsFinishing] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const activePointer = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    let active = true;
    const applyScreenshotBytes = (pngBytes: Uint8Array | null): void => {
      if (!pngBytes?.byteLength) return;
      void pngBytesToDataUrl(pngBytes).then((dataUrl) => {
        if (active) setSource(dataUrl);
      });
    };
    void window.bugPocket.getScreenshotSource().then(applyScreenshotBytes);
    const unsubscribe = window.bugPocket.onScreenshotSource(applyScreenshotBytes);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const focusOverlay = () => overlayRef.current?.focus({ preventScroll: true });
    window.addEventListener('focus', focusOverlay);
    if (document.hasFocus()) focusOverlay();
    return () => window.removeEventListener('focus', focusOverlay);
  }, []);

  const finishFullScreen = async (): Promise<void> => {
    if (!source || isFinishing) return;
    setIsFinishing(true);
    await window.bugPocket.completeScreenshotCapture(source);
  };

  const finish = async (finalRect: ReturnType<typeof normalizeRect>): Promise<void> => {
    const image = imageRef.current;
    const bounds = overlayRef.current?.getBoundingClientRect();
    if (!image?.naturalWidth || !bounds || finalRect.width < 8 || finalRect.height < 8 || isFinishing) return;
    const scaleX = image.naturalWidth / bounds.width;
    const scaleY = image.naturalHeight / bounds.height;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(finalRect.width * scaleX);
    canvas.height = Math.round(finalRect.height * scaleY);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, finalRect.left * scaleX, finalRect.top * scaleY,
      finalRect.width * scaleX, finalRect.height * scaleY, 0, 0, canvas.width, canvas.height);
    setIsFinishing(true);
    await window.bugPocket.completeScreenshotCapture(canvas.toDataURL('image/png'));
  };

  const clearPointer = (pointerId: number) => {
    if (activePointer.current?.id !== pointerId) return;
    activePointer.current = null;
    setRect(null);
  };

  return (
    <div
      ref={overlayRef}
      className="snip-overlay"
      role="region"
      aria-label="Screenshot selection"
      aria-describedby="snip-instructions"
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || isFinishing) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        activePointer.current = { id: event.pointerId, ...localPoint(event) };
        event.currentTarget.setPointerCapture(event.pointerId);
        setRect(null);
      }}
      onPointerMove={(event) => {
        const start = activePointer.current;
        if (!start || start.id !== event.pointerId) return;
        const end = localPoint(event);
        setRect(normalizeRect(start.x, start.y, end.x, end.y));
      }}
      onPointerUp={(event) => {
        const start = activePointer.current;
        if (!start || start.id !== event.pointerId) return;
        clearPointer(event.pointerId);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        const end = localPoint(event);
        void finish(normalizeRect(start.x, start.y, end.x, end.y));
      }}
      onPointerCancel={(event) => clearPointer(event.pointerId)}
      onLostPointerCapture={(event) => clearPointer(event.pointerId)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          void window.bugPocket.cancelScreenshotCapture();
          return;
        }
        if (event.altKey && event.key.toLowerCase() === 'c') {
          event.preventDefault();
          void finishFullScreen();
        }
      }}
      tabIndex={0}
    >
      {source && <img ref={imageRef} src={source} alt="" draggable={false} />}
      {rect?.width && rect.height
        ? <div className="snip-selection" style={rect} />
        : <div className="snip-dim" />}
      <div className="snip-hint" id="snip-instructions">
        Drag to capture area.
        <span><kbd>Alt+C</kbd> captures full screen.</span>
        <span><kbd>Esc</kbd> cancels.</span>
      </div>
    </div>
  );
}

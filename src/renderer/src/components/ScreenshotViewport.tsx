import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';

// Zoom changes layout only. Both the image and its canvas overlays share this
// box, while the annotation bitmap and exported image keep their full size.
export function ScreenshotViewport({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, fit: 1 });
  const [zoom, setZoom] = useState<number | null>(null);
  const scale = zoom ?? size.fit;
  const min = Math.min(0.25, size.fit);
  const max = 4;

  useLayoutEffect(() => {
    const frame = viewport.current!;
    const image = frame.querySelector('img')!;
    function measure() {
      const { naturalWidth: width, naturalHeight: height } = image;
      if (!width || !height) return;
      const fit = Math.min(1, frame.clientWidth / width, frame.clientHeight / height);
      setSize({ width, height, fit });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    image.addEventListener('load', measure);
    measure();
    return () => {
      observer.disconnect();
      image.removeEventListener('load', measure);
    };
  }, []);

  return (
    <div className="screenshot-viewport">
      <div className="image-scroll" ref={viewport}>
        <div className="image-size" style={{ width: size.width * scale, height: size.height * scale }}>
          {children}
        </div>
      </div>
      <div className="image-zoom" role="group" aria-label="Screenshot zoom">
        <button type="button" aria-label="Zoom out" disabled={scale <= min}
          onClick={() => setZoom(Math.max(min, scale / 1.25))}><ZoomOut size={17} /></button>
        <output aria-label="Zoom level">{Math.round(scale * 100)}%</output>
        <button type="button" aria-label="Zoom in" disabled={scale >= max}
          onClick={() => setZoom(Math.min(max, scale * 1.25))}><ZoomIn size={17} /></button>
        <button type="button" title="View at actual size" aria-pressed={zoom === 1} onClick={() => setZoom(1)}>Actual size</button>
        <button type="button" title="Fit to window" aria-pressed={zoom === null} onClick={() => setZoom(null)}>Fit</button>
      </div>
    </div>
  );
}

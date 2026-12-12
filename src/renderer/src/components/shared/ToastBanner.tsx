import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { ToastVariant } from '../../../../shared/types';

interface ToastBannerProps {
  message: string;
  id: number;
  variant: ToastVariant;
  onClose: (id: number) => void;
}

interface ParsedToastMessage {
  userMessage: string;
  rawDetails: string | null;
}

function parseToastMessage(message: string, variant: ToastVariant): ParsedToastMessage {
  if (variant !== 'error') return { userMessage: message, rawDetails: null };

  const normalizedMessage = message.replace(/^Error:\s*/i, '').trim();
  try {
    const parsed = JSON.parse(normalizedMessage) as { userMessage?: unknown; rawDetails?: unknown };
    return {
      userMessage: typeof parsed.userMessage === 'string' && parsed.userMessage.trim() ? parsed.userMessage : message,
      rawDetails: typeof parsed.rawDetails === 'string' && parsed.rawDetails.trim() ? parsed.rawDetails : null
    };
  } catch {
    return { userMessage: message, rawDetails: null };
  }
}

export function ToastBanner({ id, message, variant, onClose }: ToastBannerProps) {
  const parsedMessage = parseToastMessage(message, variant);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const words = parsedMessage.userMessage.match(/\S+/g)?.length ?? 0;
  const remaining = useRef(Math.min(10000, 5000 + Math.round(words * 1000 / 15)));

  // Every notification has its own keyed lifetime. Pause only for the time
  // spent interacting, even if pointer and keyboard focus overlap.
  useEffect(() => {
    if (variant === 'error' || variant === 'warning' || hovered || focused) return;
    const started = performance.now();
    const timer = window.setTimeout(() => onClose(id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - started));
    };
  }, [id, variant, hovered, focused, onClose]);

  return (
    <div
      className={`toast ${variant}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <button className="toast-close" type="button" aria-label="Dismiss notification" onClick={() => onClose(id)}>
        <X size={16} />
      </button>
      <span className="toast-message">{parsedMessage.userMessage}</span>
      {parsedMessage.rawDetails && (
        <details className="toast-details">
          <summary>Technical Details</summary>
          <pre>{parsedMessage.rawDetails}</pre>
        </details>
      )}
    </div>
  );
}
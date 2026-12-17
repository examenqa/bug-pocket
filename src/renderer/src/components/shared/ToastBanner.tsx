import { safeNotice } from '../../../../shared/userErrors';
import React, { useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import type { ToastVariant } from '../../../../shared/types';

const toastIcons = { success: CircleCheck, info: Info, warning: TriangleAlert, error: CircleX };

export interface ToastAction {
  label: string;
  run(): void;
  signal: AbortSignal;
}

interface ToastBannerProps {
  hidden?: boolean;
  action?: ToastAction;
  message: string;
  id: number;
  variant: ToastVariant;
  onClose: (id: number) => void;
}

export function ToastBanner({ id, hidden, message, variant, action, onClose }: ToastBannerProps) {
  const Icon = toastIcons[variant];
  const text = safeNotice(message);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const words = text.match(/\S+/g)?.length ?? 0;
  const remaining = useRef(Math.min(10000, 5000 + Math.round(words * 1000 / 15)));

  useEffect(() => {
    if (!action) return;
    const close = () => onClose(id);
    if (action.signal.aborted) close();
    else action.signal.addEventListener('abort', close);
    return () => action.signal.removeEventListener('abort', close);
  }, [id, action, onClose]);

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
      style={{ order: -id, display: hidden ? 'none' : undefined }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <Icon className="toast-icon" size={20} aria-hidden="true" />
      <button className="toast-close" type="button" aria-label="Dismiss notification" onClick={() => onClose(id)}>
        <X size={16} />
      </button>
      <span className="toast-message">{text}</span>
      {action && <button type="button" className="toast-action" onClick={() => {
        if (!action.signal.aborted) action.run();
        onClose(id);
      }}>{action.label}</button>}

    </div>
  );
}

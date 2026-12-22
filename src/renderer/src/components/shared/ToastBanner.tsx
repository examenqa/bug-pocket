import { safeNotice } from '../../../../shared/userErrors';
import React, { useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import type { ToastVariant } from '../../../../shared/types';

const durations = { success: 4000, info: 5000, warning: 7000, error: 10000 };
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
  // Action notifications retain the full previous reading-time allowance.
  const duration = action ? 10000 : durations[variant];
  const remaining = useRef(duration);
  const paused = hovered || focused;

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
    if (paused) return;
    const started = performance.now();
    const timer = window.setTimeout(() => onClose(id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - started));
    };
  }, [id, paused, onClose]);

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
      <span className="toast-countdown" aria-hidden="true" style={{
        animationDuration: duration + 'ms',
        animationPlayState: paused ? 'paused' : 'running'
      }} />
    </div>
  );
}

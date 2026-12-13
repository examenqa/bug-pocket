import { createPortal } from 'react-dom';
import { friendlyError } from '../../../../shared/userErrors';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ToastVariant } from '../../../../shared/types';
import { ToastBanner, type ToastAction } from './ToastBanner';

interface ToastContextValue {
  mount: (slot: HTMLDivElement) => () => void;
  showToast: (message: string, variant?: ToastVariant, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

// A modal dialog is in the top layer. Move the existing stack with it so that
// announcements and actions remain accessible without restarting toast timers.
export function ToastDestination() {
  const mount = useContext(ToastContext)?.mount;
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (slot.current) return mount?.(slot.current);
  }, [mount]);
  return <div style={{ display: 'contents' }} ref={slot} />;
}

export function ToastProvider({ children, suppressToast = false }: { children: React.ReactNode; suppressToast?: boolean }) {
  const [toasts, setToasts] = useState<Array<{ id: number; message: string; variant: ToastVariant; action?: ToastAction }>>([]);
  const nextId = useRef(0);
  const [stack] = useState(() => document.createElement('div'));
  const [hiddenThrough, setHiddenThrough] = useState(0);
  const mount = useCallback((slot: HTMLDivElement) => {
    // Keep pre-existing actions (such as Undo triage) out of the modal's tab order.
    const parent = stack.parentNode;
    setHiddenThrough(nextId.current);
    slot.appendChild(stack);
    return () => {
      parent?.appendChild(stack);
      setHiddenThrough(0);
    };
  }, [stack]);
  const home = useCallback((node: HTMLDivElement | null) => { node?.appendChild(stack); }, [stack]);
  const closeToast = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);
  const showToast = useCallback((message: string, variant: ToastVariant = 'success', action?: ToastAction): void => {
    if (suppressToast) return;
    const toast = { id: ++nextId.current, message, variant, action };
    setToasts(current => [...current, toast]);
  }, [suppressToast]);

  useEffect(() => window.bugPocket.onToast((message, variant) => {
    showToast(variant === 'error' ? friendlyError(message) : message, variant);
  }), [showToast]);

  const banner = (toast: typeof toasts[number]) => <ToastBanner key={toast.id} hidden={toast.id <= hiddenThrough} {...toast} onClose={closeToast} />;
  return (
    <ToastContext.Provider value={{ showToast, mount }}>
      {!suppressToast && <div style={{ display: 'contents' }} ref={home} />}
      {children}
      {!suppressToast && createPortal(
        <div className="toast-stack">
          <div role="alert" aria-live="assertive" aria-atomic="false">{toasts.filter(t => t.variant === 'error').map(banner)}</div>
          <div role="status" aria-live="polite" aria-atomic="false">{toasts.filter(t => t.variant !== 'error').map(banner)}</div>
        </div>, stack
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue['showToast'] {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider.');
  return context.showToast;
}

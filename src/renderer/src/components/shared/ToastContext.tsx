import { friendlyError } from '../../../../shared/userErrors';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ToastVariant } from '../../../../shared/types';
import { ToastBanner, type ToastAction } from './ToastBanner';

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children, suppressToast = false }: { children: React.ReactNode; suppressToast?: boolean }) {
  const [toasts, setToasts] = useState<Array<{ id: number; message: string; variant: ToastVariant; action?: ToastAction }>>([]);
  const nextId = useRef(0);
  const closeToast = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);
  const showToast = useCallback((message: string, variant: ToastVariant = 'success', action?: ToastAction): void => {
    if (suppressToast) return;
    const toast = { id: ++nextId.current, message, variant, action };
    setToasts(current => [...current, toast]);
  }, [suppressToast]);

  useEffect(() => window.bugPocket.onToast((message, variant) => {
    showToast(variant === 'error' ? friendlyError(message) : message, variant);
  }), [showToast]);

  const banner = (toast: typeof toasts[number]) => <ToastBanner key={toast.id} {...toast} onClose={closeToast} />;
  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {!suppressToast && (
        <div className="toast-stack">
          <div role="alert" aria-live="assertive" aria-atomic="false">{toasts.filter(t => t.variant === 'error').map(banner)}</div>
          <div role="status" aria-live="polite" aria-atomic="false">{toasts.filter(t => t.variant !== 'error').map(banner)}</div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue['showToast'] {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider.');
  return context.showToast;
}

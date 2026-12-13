import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';

type ModalDialogProps = Pick<ComponentPropsWithoutRef<'dialog'>,
  'children' | 'onKeyDown' | 'className' | 'style' | 'aria-label' | 'aria-labelledby' | 'aria-describedby'> & {
  role?: 'dialog' | 'alertdialog';
  opener?: HTMLElement | null;
  initialFocus?: RefObject<HTMLElement>;
  onDismiss?: () => void;
  dismissOnBackdrop?: boolean;
};

const dialogs: HTMLDialogElement[] = [];
const madeInert = new Set<HTMLElement>();
let observer: MutationObserver | undefined;

// Each dialog is portalled directly to body. Own only the inert flags we added.
function isolateTopDialog(): void {
  const top = dialogs.at(-1);
  for (const element of madeInert) {
    if (!top || (element === top && !document.body.inert) || !element.isConnected) {
      element.inert = false;
      madeInert.delete(element);
    }
  }
  if (!top) {
    observer?.disconnect();
    observer = undefined;
    return;
  }
  // Native dialogs escape inherited inertness. Respect the app's draft-flush pause too.
  if (!observer) {
    observer = new MutationObserver(isolateTopDialog);
    observer.observe(document.body, { childList: true, attributes: true, attributeFilter: ['inert'] });
  }
  for (const sibling of document.body.children) {
    if (sibling instanceof HTMLElement && (sibling !== top || document.body.inert) && !sibling.inert && !sibling.matches('script, style, link')) {
      sibling.inert = true;
      madeInert.add(sibling);
    }
  }
}

function containTab(event: KeyboardEvent<HTMLDialogElement>): void {
  const dialog = event.currentTarget;
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
    'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]'
  )).filter(control => control.tabIndex >= 0 && !control.matches(':disabled') && !control.closest('[inert]') &&
    control.getClientRects().length > 0 && getComputedStyle(control).visibility === 'visible');
  const first = controls[0] ?? dialog;
  const last = controls.at(-1) ?? dialog;
  const active = document.activeElement;
  if (active === dialog || !dialog.contains(active) || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function ModalDialog({ initialFocus, opener, role = 'dialog', onDismiss, dismissOnBackdrop, children, onKeyDown, ...props }: ModalDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    dialogs.push(dialog);
    isolateTopDialog();
    dialog.showModal();
    initialFocus?.current?.focus();
    return () => {
      const wasTop = dialogs.at(-1) === dialog;
      dialogs.splice(dialogs.indexOf(dialog), 1);
      isolateTopDialog();
      dialog.close();
      if (wasTop && previous) {
        if (previous.isConnected) previous.focus();
        // React may still be enabling the opener in this commit after async confirmation.
        queueMicrotask(() => {
          if (previous.isConnected && document.activeElement === document.body) previous.focus();
        });
      }
    };
  }, [initialFocus, opener]);

  return createPortal(
    <dialog {...props} ref={ref} role={role} aria-modal="true"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); onDismiss?.(); }}
      onKeyDown={event => {
        if (dialogs.at(-1) !== event.currentTarget) return;
        if (event.key === 'Escape') event.stopPropagation();
        if (event.key === 'Tab') containTab(event);
        onKeyDown?.(event);
      }}
      onMouseDown={event => {
        if (!dismissOnBackdrop || event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) onDismiss?.();
      }}>
      {children}
    </dialog>,
    document.body
  );
}

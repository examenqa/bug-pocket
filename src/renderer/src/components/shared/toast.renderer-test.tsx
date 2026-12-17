import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installFakeClock } from '../../utils/fakeClock.renderer-test';
import { ToastProvider } from './ToastContext';
import type { ToastVariant } from '../../../../shared/types';

export async function verifyToasts() {
  const original = window.bugPocket;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const clock = installFakeClock();
  let notify!: (message: string, variant?: ToastVariant) => void;
  window.bugPocket = { ...original, onToast: handler => { notify = handler; return () => {}; } };
  const toast = (kind: ToastVariant) => host.querySelector<HTMLElement>('.toast.' + kind);
  function expect(kind: ToastVariant, visible = true) {
    const element = toast(kind);
    if (!!element !== visible) throw new Error('Unexpected visibility for ' + kind + ' at ' + performance.now());
    const priority = kind === 'error' ? 'assertive' : 'polite';
    if (element && !element.closest('[aria-live="' + priority + '"]')) throw new Error('Wrong live region for ' + kind);
  }
  try {
    await act(async () => root.render(<ToastProvider><div /></ToastProvider>));
    await act(async () => {
      notify('Saved');
      notify('word '.repeat(15), 'info');
      notify('Check settings', 'warning');
      notify('Enter a module name.', 'error');
    });
    await act(async () => {
      const banners = [...host.querySelectorAll('.toast')];
      if (banners.length !== 4 || banners.some(b => !b.querySelector('.toast-icon')) ||
          new Set(banners.map(b => getComputedStyle(b).backgroundColor)).size !== 4) {
        throw new Error('All four notifications need an icon and distinct surfaces');
      }
      const boxes = (['success', 'info', 'warning', 'error'] as const).map(kind => toast(kind)!.getBoundingClientRect());
      const last = boxes[boxes.length - 1];
      const stack = host.querySelector<HTMLElement>('.toast-stack')!;
      const bounds = stack.getBoundingClientRect();
      if (Math.abs(bounds.bottom - innerHeight) > 1 || innerWidth - bounds.right > 16 ||
          bounds.bottom - last.bottom > 32 || bounds.left + stack.clientWidth - last.right > 32 ||
          boxes.some((box, i) => i > 0 && box.top <= boxes[i - 1].bottom)) {
        throw new Error('Expected a bottom-right stack with the newest toast last. ' + JSON.stringify({ bounds, boxes }));
      }
      notify("Error invoking remote method 'settings:deleteModule': Error: An application must keep at least one module.", 'error');
      notify('Unexpected failure in settings:deleteModule', 'warning');
      notify('bugs:update', 'info');
      notify('private database path', 'error');
      notify('get-ai-config');
      notify('sync-status', 'warning');
      notify(JSON.stringify({ userMessage: 'backup:restore', rawDetails: 'private' }), 'error');
    });
    const stack = host.querySelector<HTMLElement>('.toast-stack')!;
    if (stack.getBoundingClientRect().top < innerHeight / 2 - 1 || getComputedStyle(stack).overflowY !== 'auto') {
      throw new Error('Long notification queues must scroll clear of header actions');
    }
    if (host.textContent?.includes('Error invoking remote method') ||
        /settings:deleteModule|bugs:update|get-ai-config|sync-status|backup:restore|private/.test(host.textContent ?? '') ||
        !host.textContent?.includes('Add another before deleting this one.')) throw new Error('Unsafe notification text');
    for (const button of host.querySelectorAll<HTMLButtonElement>('.toast-close')) {
      if (button.parentElement?.textContent?.match(/^(Something went wrong|An application needs)/)) await act(async () => button.click());
    }
    await clock.advance(5000);
    expect('success');
    expect('info');
    await clock.advance(999);
    expect('success', false);
    expect('info');
    await clock.advance(1);
    expect('info', false);
    await act(async () => notify('word '.repeat(100), 'success'));
    await clock.advance(9999);
    expect('success');
    await clock.advance(1);
    expect('success', false);
    await act(async () => notify('message '.repeat(15), 'info'));
    const info = toast('info')!;
    const close = info.querySelector('button')!;
    await clock.advance(2400);
    await act(async () => { info.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await clock.advance(12000);
    expect('info');
    await act(async () => close.focus());
    await act(async () => { info.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); });
    await clock.advance(12000);
    expect('info');
    await act(async () => close.blur());
    await clock.advance(3599);
    expect('info');
    await clock.advance(1);
    expect('info', false);
    await clock.advance(60000);
    for (const kind of ['warning', 'error'] as const) {
      expect(kind);
      await act(async () => toast(kind)!.querySelector('button')!.click());
      expect(kind, false);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    clock.restore();
    window.bugPocket = original;
  }
}

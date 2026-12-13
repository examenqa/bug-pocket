import { useRef, type KeyboardEvent, type MouseEvent } from 'react';
import type { ScreenshotAction, ScreenshotTarget } from '../../../shared/types';
import { friendlyError } from '../../../shared/userErrors';
import { useToast } from '../components/shared/ToastContext';

type ImageSource = () => ScreenshotTarget;

export function useScreenshotActions() {
  const showToast = useToast();
  const pending = useRef(false);
  async function run(source: ImageSource, action: ScreenshotAction) {
    if (pending.current) return;
    pending.current = true;
    try {
      const result = await window.bugPocket.screenshotAction(action, source());
      if (result) showToast(result === 'copied' ? 'Image copied' : 'Screenshot downloaded.');
    } catch (error) {
      showToast(friendlyError(error), 'error');
    } finally {
      pending.current = false;
    }
  }

  function bind(source: ImageSource) {
    return {
      'aria-keyshortcuts': 'Control+C Shift+F10',
      onContextMenu(event: MouseEvent<HTMLElement>) {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
        void run(source, { x: Math.round(event.clientX), y: Math.round(event.clientY) });
      },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.repeat || event.altKey) return;
        const copy = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c';
        const menu = event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
        if (!copy && !menu) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        void run(source, copy ? 'copy' : {
          x: Math.round((Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2),
          y: Math.round((Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2)
        });
      }
    };
  }
  return { bind, copy: (source: ImageSource) => run(source, 'copy') };
}

import { act } from 'react';

// Keep wall-clock time out of Electron renderer tests.
export function installFakeClock() {
  const nativeSet = window.setTimeout;
  const nativeClear = window.clearTimeout;
  const nativeNow = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = 0;
  let nextId = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  window.setTimeout = ((handler: TimerHandler, delay = 0, ...args: unknown[]) => {
    if (typeof handler !== 'function') throw new Error('Expected a callback');
    const id = ++nextId;
    pending.set(id, { at: now + delay, run: () => handler(...args) });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => { pending.delete(id); }) as typeof window.clearTimeout;
  return {
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const first = [...pending].sort(([, a], [, b]) => a.at - b.at)[0];
        if (!first || first[1].at > end) break;
        pending.delete(first[0]);
        now = first[1].at;
        await act(async () => first[1].run());
      }
      now = end;
    },
    restore() {
      window.setTimeout = nativeSet;
      window.clearTimeout = nativeClear;
      if (nativeNow) Object.defineProperty(performance, 'now', nativeNow);
      else Reflect.deleteProperty(performance, 'now');
    }
  };
}

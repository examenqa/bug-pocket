import type { ShortcutAction } from './types';

export const shortcutDefaults = {
  quick_capture: { label: 'Open Quick Capture', accelerator: 'CommandOrControl+Alt+P', change: 'Change Quick Capture shortcut' },
  main_panel: { label: 'Open dashboard', accelerator: 'CommandOrControl+Alt+M', change: 'Change dashboard shortcut' },
  global_screenshot: { label: 'Take screenshot', accelerator: 'CommandOrControl+Alt+S', change: 'Change screenshot shortcut' }
} satisfies Record<ShortcutAction, { label: string; accelerator: string; change: string }>;

export type ShortcutChange = { action: ShortcutAction; accelerator: string; is_enabled: number };

export const defaultShortcuts = (Object.keys(shortcutDefaults) as ShortcutAction[]).map((action, sort_order) => ({
  action, label: shortcutDefaults[action].label, accelerator: shortcutDefaults[action].accelerator, is_enabled: 1, sort_order
}));

// Older profiles can use different Electron spellings and modifier order.
function shortcutKey(value: string): string {
  return value.toLowerCase().split('+').map(key =>
    ['ctrl', 'control', 'cmdorctrl', 'commandorcontrol'].includes(key.trim()) ? 'ctrl' : key.trim()
  ).sort().join('+');
}

export function conflictsWithShortcut(shortcuts: ShortcutChange[], candidate: ShortcutChange): boolean {
  return !!candidate.is_enabled && shortcuts.some(item => item.action !== candidate.action &&
    !!item.is_enabled && shortcutKey(item.accelerator) === shortcutKey(candidate.accelerator));
}

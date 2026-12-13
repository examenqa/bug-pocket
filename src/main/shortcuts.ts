import { conflictsWithShortcut, type ShortcutChange } from '../shared/shortcuts';
import type { ShortcutAction } from '../shared/types';
import { messages, UserError } from '../shared/userErrors';

type Errors = Partial<Record<ShortcutAction, string>>;
type Registrar = { unregisterAll(): void; register(accelerator: string, handler: () => void): boolean };

export function installShortcuts(
  registry: Registrar, handlers: Record<ShortcutAction, () => void>, shortcuts: ShortcutChange[]
): Errors {
  registry.unregisterAll();
  const errors: Errors = {};
  const assigned: ShortcutChange[] = [];
  for (const item of shortcuts) {
    if (!item.is_enabled || !item.accelerator.trim()) continue;
    if (conflictsWithShortcut(assigned, item)) {
      errors[item.action] = messages.SHORTCUT_DUPLICATE;
    } else if (!registry.register(item.accelerator.trim(), handlers[item.action])) {
      errors[item.action] = messages.SHORTCUT_TAKEN;
    }
    assigned.push(item);
  }
  return errors;
}

// Reserve the whole proposed set before committing any change. A reset can swap
// two actions, so it cannot be implemented as independent shortcut edits.
export function changeShortcuts(
  current: ShortcutChange[], changes: ShortcutChange[], install: (items: ShortcutChange[]) => Errors, save: () => void
): void {
  const next = current.map(item => changes.find(change => change.action === item.action) ?? item);
  try {
    if (changes.some(change => conflictsWithShortcut(next, change))) throw new UserError('SHORTCUT_DUPLICATE');
    const errors = install(next);
    if (changes.some(change => errors[change.action])) throw new UserError('SHORTCUT_TAKEN');
    save();
  } catch (error) {
    install(current);
    throw error;
  }
}

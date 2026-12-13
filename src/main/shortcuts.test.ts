import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultShortcuts, type ShortcutChange } from '../shared/shortcuts';
import { changeShortcuts, installShortcuts } from './shortcuts';

test('failed global shortcut changes retain the old settings and restore the live bindings', () => {
  const registered = new Set<string>();
  const registry = {
    unregisterAll() { registered.clear(); },
    register(key: string) {
      if (key === 'Alt+F8') return false;
      registered.add(key);
      return true;
    }
  };
  const noop = () => {};
  const install = (items: ShortcutChange[]) => installShortcuts(registry,
    { quick_capture: noop, main_panel: noop, global_screenshot: noop }, items);
  const previous = defaultShortcuts.map(item => item.accelerator);
  let writes = 0;
  const attempt = (accelerator: string) => changeShortcuts(defaultShortcuts,
    [{ ...defaultShortcuts[0], accelerator }], install, () => { writes++; });
  assert.throws(() => attempt('Alt+Ctrl+M'), { code: 'SHORTCUT_DUPLICATE' });
  assert.deepEqual([...registered], previous);
  assert.throws(() => attempt('Alt+F8'), { code: 'SHORTCUT_TAKEN' });
  assert.deepEqual([...registered], previous);
  assert.equal(writes, 0);
  assert.throws(() => changeShortcuts(defaultShortcuts, [{ ...defaultShortcuts[0], accelerator: 'Alt+K' }],
    install, () => { throw new Error('save failed'); }), /save failed/);
  assert.deepEqual([...registered], previous);
  attempt('Alt+K');
  assert.equal(writes, 1);
  assert.deepEqual([...registered], ['Alt+K', ...previous.slice(1)]);
});

test('a reset can swap two assignments and saves all three defaults at once', () => {
  const swapped = defaultShortcuts.map((item, index) => ({
    ...item, accelerator: defaultShortcuts[[1, 0, 2][index]].accelerator
  }));
  const writes: string[] = [];
  changeShortcuts(swapped, defaultShortcuts, settings => {
    assert.deepEqual(settings, defaultShortcuts);
    return {};
  }, () => writes.push('reset'));
  assert.deepEqual(writes, ['reset']);
});

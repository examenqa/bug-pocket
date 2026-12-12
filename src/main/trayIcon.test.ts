import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { NativeTheme, PowerMonitor } from 'electron';
import { trayIconForRegistryOutput, watchTaskbarTheme, type TrayIcon } from './trayIcon';

test('only the taskbar DWORD 1 selects the light-taskbar icon', () => {
  const output = (value: string) =>
    'HKEY_CURRENT_USER\\Software\\...\\Personalize\r\n    AppsUseLightTheme    REG_DWORD    0x1\r\n' +
    '    SystemUsesLightTheme    REG_DWORD    ' + value + '\r\n';
  for (const value of ['0x1', '0x00000001', '1']) {
    assert.equal(trayIconForRegistryOutput(output(value)), 'tray-light.ico');
  }
  for (const value of ['0x0', '0', '0x10', '0x1garbage', '2', '']) {
    assert.equal(trayIconForRegistryOutput(output(value)), 'tray-dark.ico');
  }
  for (const missing of ['', 'AppsUseLightTheme REG_DWORD 0x1', 'SystemUsesLightTheme REG_SZ 1']) {
    assert.equal(trayIconForRegistryOutput(missing), 'tray-dark.ico');
  }
});

test('theme updates and resume refresh the icon, ignoring late results and shutdown', async () => {
  const theme = new EventEmitter() as NativeTheme;
  const power = new EventEmitter() as PowerMonitor;
  const changes: TrayIcon[] = [];
  const requests: Array<(icon: TrayIcon) => void> = [];
  const stop = watchTaskbarTheme(theme, power, icon => changes.push(icon),
    () => new Promise(resolve => requests.push(resolve)));
  theme.emit('updated');
  power.emit('resume');
  requests[1]('tray-light.ico');
  requests[0]('tray-dark.ico');
  await Promise.resolve();
  assert.deepEqual(changes, ['tray-light.ico']);
  theme.emit('updated');
  stop();
  requests[2]('tray-dark.ico');
  power.emit('resume');
  await Promise.resolve();
  assert.equal(requests.length, 3);
  assert.deepEqual(changes, ['tray-light.ico']);
});

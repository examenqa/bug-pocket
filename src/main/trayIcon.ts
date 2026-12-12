import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { NativeTheme, PowerMonitor } from 'electron';

const query = promisify(execFile);
const personalize = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
export type TrayIcon = 'tray-light.ico' | 'tray-dark.ico';

// Windows can use different colours for the taskbar and apps, including in high contrast.
export function trayIconForRegistryOutput(output: string): TrayIcon {
  const value = /^\s*SystemUsesLightTheme\s+REG_DWORD\s+(0x[\da-f]+|\d+)\s*$/im.exec(output)?.[1];
  return Number(value) === 1 ? 'tray-light.ico' : 'tray-dark.ico';
}

export async function readTrayIcon(): Promise<TrayIcon> {
  if (process.platform !== 'win32') return 'tray-dark.ico';
  try {
    const reg = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    const { stdout } = await query(reg, ['query', personalize, '/v', 'SystemUsesLightTheme'],
      { windowsHide: true, timeout: 1500 });
    return trayIconForRegistryOutput(stdout);
  } catch {
    return 'tray-dark.ico';
  }
}

export function watchTaskbarTheme(
  theme: NativeTheme, power: PowerMonitor, apply: (icon: TrayIcon) => void, read = readTrayIcon
): () => void {
  let generation = 0;
  const refresh = async () => {
    const current = ++generation;
    const icon = await read();
    if (current === generation) apply(icon);
  };
  theme.on('updated', refresh);
  power.on('resume', refresh);
  return () => {
    ++generation;
    theme.off('updated', refresh);
    power.off('resume', refresh);
  };
}

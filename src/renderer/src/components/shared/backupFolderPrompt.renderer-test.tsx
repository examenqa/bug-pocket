import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { SettingsData } from '../../../../shared/types';
import { App } from '../../App';
import { backupReminder } from './BackupFolderPrompt';

export async function testBackupFolderPrompt(): Promise<void> {
  const defaultPath = 'C:/Users/test/Documents/Bug Pocket Backups';
  let selected: string | null = null;
  let saved: string | null = null;
  let skipped = false;
  const unsubscribe = () => () => {};
  window.bugPocket = {
    getSettings: async () => ({
      autoBackupDirectoryPath: saved, defaultAutoBackupDirectoryPath: defaultPath,
      backupFolderPromptPending: !saved && !skipped
    } as SettingsData),
    chooseBackupDirectory: async () => selected,
    updateAutoBackupDirectoryPath: async (path: string) => { saved = path; },
    skipBackupFolderPrompt: async () => { skipped = true; },
    hasFfmpegSource: async () => false,
    onShortcutsChanged: unsubscribe, onSettingsChanged: unsubscribe, onToast: unsubscribe,
    onNavigate: unsubscribe, onDetailsFlushRequest: unsubscribe, onDetailsResume: unsubscribe
  } as unknown as typeof window.bugPocket;
  window.history.replaceState(null, '', '#/settings/storage');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  async function launch(): Promise<void> {
    await act(async () => root.render(null));
    await act(async () => root.render(<App />));
  }
  function check(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
  }
  async function click(label: string): Promise<void> {
    const button = Array.from((prompt() ?? container).querySelectorAll('button')).find(item => item.textContent?.trim() === label);
    check(button, 'Missing button ' + label);
    await act(async () => button.click());
  }
  const prompt = () => document.querySelector<HTMLDialogElement>('dialog:modal');
  try {
    await launch();
    check(prompt()?.textContent?.includes(defaultPath), 'Fresh profile offers the Documents folder');
    check(prompt()?.textContent?.includes(backupReminder), 'First-run prompt explains Store data loss');
    check(container.inert, 'Background is inert during first-run backup choice');
    check(prompt()?.contains(document.activeElement), 'Keyboard focus starts inside the modal');
    await click('Change');
    check(prompt()?.textContent?.includes(defaultPath), 'Cancelling folder selection retains the proposal');
    await click('Accept');
    check(saved === defaultPath && !prompt() && !container.inert, 'Accept saves the default and dismisses the prompt');
    await launch();
    check(!prompt(), 'Configured profile opens without prompting');
    check(container.querySelector('.data-management-row:has(.backup-location-row)')?.textContent?.includes(backupReminder), 'Storage repeats the uninstall warning');
    await click('Help & Support');
    check(document.querySelector('[role="menu"]')?.textContent?.includes(backupReminder), 'Help repeats the uninstall warning');

    saved = null;
    selected = 'D:/Backups';
    await launch();
    await click('Change');
    check(prompt()?.textContent?.includes(selected) && saved === null, 'Changing the folder previews it until accepted');
    await click('Accept');
    check(saved === selected && !prompt(), 'Accept saves the selected folder');

    saved = null;
    await launch();
    await click('Skip');
    await launch();
    check(skipped && saved === null && !prompt(), 'Skip keeps backups disabled and survives reopening');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

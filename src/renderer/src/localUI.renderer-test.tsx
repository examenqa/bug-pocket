import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installFakeClock } from './utils/fakeClock.renderer-test';
import { getActiveFilterChips } from './utils/filters';
import { restorePendingKey, restoreSettingsSegmentKey, restoreSuccessKey } from './utils/settingsKeys';
import type { SettingsData } from '../../shared/types';

// Scan rendered copy (including portalled dialogs), not CSS classes or data model keys.
function checkLocalUI(expected: string) {
  if (!document.querySelector(expected)) throw new Error(location.hash + ' did not render ' + expected);
  const strings: string[] = [];
  const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) strings.push(nodes.currentNode.textContent ?? '');
  for (const element of document.body.querySelectorAll('*')) {
    for (const attribute of ['title', 'aria-label', 'aria-description', 'data-tooltip', 'placeholder', 'alt']) {
      const value = element.getAttribute(attribute);
      if (value) strings.push(value);
    }
  }
  strings.push(document.body.innerText);
  const forbidden = /\b(cloud|sync(?:ed|ing|hronization)?|supabase|teams?|workspaces?|local[ -](?:mode|only)|join team|create account|log in)\b/i;
  const found = strings.find(text => forbidden.test(text));
  if (found) throw new Error(location.hash + ' exposed retired UI: ' + found.trim());
}

export async function verifyLocalUI() {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const originalBridge = window.bugPocket;
  const originalURL = location.href;
  const deleted: number[] = [];
  let requestClose = () => {};
  let discarded = 0;
  let copied = '';
  const writes: string[] = [];
  let failSave = false;
  let finishSave!: () => void;
  // A saved profile can still contain identifiers and non-local statuses after EXA-151.
  const settings = {
    currentWorkspaceId: 'saved', currentWorkspaceCanWrite: false, cloudSyncActive: false,
    applications: [{ id: 1, name: 'Shop', is_synced: 1 }], issuePlatforms: [{ id: 1, value: 'Jira' }],
    shortcuts: [], modules: [], entryTypes: [], statuses: [], scenarioStatuses: [], severities: [],
    environments: [], devices: [], browsers: [], userRoles: [], presets: [{ id: 42, name: 'Ex' }], reportTemplates: []
  } as unknown as SettingsData;
  const bug = {
    id: 1, title: 'Checkout', note: 'Verify totals', entry_type: 'Bug', status: 'Draft', severity: 'High',
    created_at: '2026-11-20', updated_at: '2026-11-20', issue_id: '', issue_url: '', steps_to_reproduce: '',
    sync_status: 'Sync Pending', attachment_count: 1,
    attachments: [{ id: 7, file_name: '7b666233'.repeat(8) + '.png', source_type: 'snip', created_at: '2026-12-02T23:55:00', sync_status: 'Synced' }]
  };
  const subscribe = () => () => {};
  let finishImport!: () => void;
  const noop = async () => {};
  window.bugPocket = {
    updateApplication: noop, updateApplicationContext: noop, deleteApplication: noop,
    updateModule: noop, updateModuleContext: noop, deleteModule: noop, mergeReference: noop,
    updateEnvironment: noop, deleteEnvironment: noop, updateDevice: noop, deleteDevice: noop,
    updateBrowser: noop, deleteBrowser: noop, updateUserRole: noop, deleteUserRole: noop,
    updateConfigOption: noop, deleteConfigOption: noop, createPreset: noop, updatePreset: noop,
    deletePreset: async (id: number) => { deleted.push(id); }, updateJiraWorkspaceUrl: noop,
    setDetailsDirty: noop, onDetailsFlushRequest: subscribe, onDetailsResume: subscribe,
    onToast: subscribe, onNavigate: subscribe, onSettingsChanged: subscribe,
    onShortcutsChanged: subscribe, onBugsChanged: subscribe, onAppShutdownStarted: subscribe,
    onQuickCaptureCloseRequested: (handler: () => void) => { requestClose = handler; return () => {}; },
    hideQuickCapture: async () => { discarded++; },
    onOpenQuickCapture: subscribe, onScreenshotCaptured: subscribe, onQuickScreenshotReviewReady: subscribe,
    getCaptureContext: async () => null, getPendingQuickScreenshot: async () => '',
    hasFfmpegSource: async () => false, getSettings: async () => settings,
    getAiConfig: async () => ({ hasApiKey: false, configuredProviders: {} }),
    copyText: async (text: string) => { copied = text; },
    updateBug: async (_id: number, input: { note: string }) => {
      if (failSave) throw new Error('Save failed');
      writes.push(input.note);
      if (input.note === 'Already writing') await new Promise<void>(resolve => { finishSave = resolve; });
      return { ...bug, ...input };
    },
    getBug: async () => bug, listBugs: async () => [bug], getAttachmentPreview: async () => document.createElement('canvas').toDataURL(),
    getAttachmentLineage: async () => bug.attachments,
    getBugStatusCounts: async () => ({ total: 1, draft: 1, reported: 0, discarded: 0 }),
    exportBackup: async () => ({ success: true }),
    importBackup: () => new Promise(resolve => { finishImport = () => resolve({ success: true }); })
  } as unknown as typeof originalBridge;

  async function open(route: string, expected: string) {
    history.replaceState(null, '', '#' + route);
    await act(async () => root.render(<App key={route} />));
    checkLocalUI(expected);
  }
  async function click(selector: string, expected: string) {
    const button = document.querySelector<HTMLButtonElement>(selector);
    if (!button || button.disabled) throw new Error('Missing or disabled ' + selector);
    await act(async () => button.click());
    checkLocalUI(expected);
  }

  async function verifyReportHeader() {
    const clock = installFakeClock();
    const back = '.back-to-dashboard';
    const prompt = '.leave-report-dialog';
    const edit = async (text: string) => {
      const field = host.querySelector<HTMLTextAreaElement>('.detail-narrative-panel textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return field;
    };
    const altLeft = async () => {
      const key = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, cancelable: true });
      await act(async () => { window.dispatchEvent(key); });
      if (!key.defaultPrevented) throw new Error('Alt+Left must prevent browser navigation');
    };
    try {
      await open('/bugs/1', back);
      const button = host.querySelector<HTMLButtonElement>(back)!;
      const id = host.querySelector<HTMLButtonElement>('.detail-issue-key')!;
      if (button.offsetHeight < 32 || !button.title.includes('Alt+Left') || id.title !== 'Copy ID' ||
          button.offsetTop !== id.offsetTop || button.offsetLeft >= id.offsetLeft) throw new Error('Report navigation layout or tooltip');
      await click('.detail-issue-key', '.detail-issue-key [role="status"]');
      if (copied !== 'BUG-1' || !id.textContent?.includes('Copied')) throw new Error('Copy ID must copy only the visible ID and confirm');
      await clock.advance(1600);
      if (id.textContent?.includes('Copied')) throw new Error('Copied confirmation must clear');
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
      checkLocalUI(back);
      const field = await edit('Keep this draft');
      await click(back, prompt);
      if (document.activeElement?.textContent !== 'Cancel') throw new Error('Focus Cancel before leaving');
      await clock.advance(5000);
      await click(prompt + ' button:first-child', back);
      if (writes.length || field.value !== 'Keep this draft') throw new Error('Cancel must preserve the unsaved draft');
      await altLeft();
      await clock.advance(3000);
      await click(prompt + ' .danger', '.dashboard-view');
      if (writes.length || document.body.dataset.detailsDirty === 'true') throw new Error('Discard must skip the route flush');
      await click('.entry-title', back);
      await edit('Save this draft');
      await altLeft();
      failSave = true;
      await click(prompt + ' .primary', '.toast.error');
      if (host.querySelector<HTMLTextAreaElement>('.detail-narrative-panel textarea')?.value !== 'Save this draft') throw new Error('Save failure lost edits');
      failSave = false;
      await click(back, prompt);
      await click(prompt + ' .primary', '.dashboard-view');
      if (writes.join() !== 'Save this draft') throw new Error('Save must flush the latest edit once');
      await click('.entry-title', back);
      await edit('Already writing');
      await clock.advance(1500);
      await edit('New edits');
      await click(back, prompt + ' .danger:disabled');
      await act(async () => finishSave());
      await click(prompt + ' .danger:enabled', '.dashboard-view');
      if (writes.join() !== 'Save this draft,Already writing') throw new Error('Discard must preserve an earlier save but skip later edits');
      await click('.entry-title', back);
      await altLeft();
      checkLocalUI('.dashboard-view');
    } finally {
      clock.restore();
    }
  }

  try {
    await open('/dashboard', 'button[aria-label="Open report BUG-1: Checkout. Severity High"]');
    if (document.querySelectorAll('.state-stack svg').length !== 1) throw new Error('Expected only the severity icon');
    await click('.filter-toggle', '.filter-panel-shell.open');
    if (getActiveFilterChips({ syncStatus: 'Sync Pending' }, settings).length) throw new Error('Unexpected sync chip');
    await click('.support-nav', '#help-backup-note');
    await open('/bugs/1', '.screenshots figcaption');
    const name = 'Screenshot 1 · Snip · 2 Dec, 11:55 PM';
    if (host.querySelector('figcaption span')?.textContent !== name ||
        host.querySelector('.screenshot-preview-button img')?.getAttribute('alt') !== name) throw new Error('Expected readable screenshot name');
    await click('.screenshot-preview-button', '.spotlight-readonly-image');
    if (document.body.innerHTML.includes('7b666233') ||
        !document.querySelector('.spotlight-header p')?.textContent?.includes(name)) throw new Error('Preview exposed an internal attachment filename');
    await click('[aria-label="Close preview"]', '.screenshots figcaption');
    await open('/capture', '.quick-read-only-notice');
    await open('/settings/general?card=applications', '.settings-option-body');
    settings.currentWorkspaceCanWrite = true;
    await verifyReportHeader();
    await open('/capture', '.quick-window textarea');
    const note = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Unfinished');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => requestClose());
    await click('.confirm-actions button', '.quick-window textarea');
    if (discarded || note.value !== 'Unfinished') throw new Error('Cancel must preserve the capture draft');
    await open('/settings?card=applications', '.option-row button[title="Edit option"]:enabled');
    for (const route of ['sync', 'workspace', 'sync?card=cloud-sync', 'general?card=sync']) {
      await open('/settings/' + route, '#settings-system-heading');
    }
    await open('/settings/presets', '#settings-presets-heading');
    await click('[title="Delete preset"]', 'dialog[role="dialog"]');
    const dialog = document.querySelector<HTMLDialogElement>('.confirm-dialog')!;
    if (!host.inert || dialog.querySelector('h2')?.textContent !== "Delete preset 'Ex'?" ||
        document.activeElement?.textContent !== 'Cancel') throw new Error('Expected named, Cancel-first preset confirmation');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    if (!document.activeElement?.matches('.confirm-submit')) throw new Error('Tab must stay inside the confirmation');
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    if (host.inert || deleted.length || dialog.open) throw new Error('Esc must cancel without mutation');
    await click('[title="Delete preset"]', '.confirm-dialog');
    await click('.confirm-submit', '.toast-message');
    if (deleted.join() !== '42' || host.querySelector('.toast-message')?.textContent !== 'Preset deleted') throw new Error('Expected one deletion and feedback');
    await open('/settings/ai', '.ai-processing-panel');
    await open('/settings/output', '.jira-workspace-panel');
    await click('.jira-workspace-panel button', '.settings-save-note');
    await open('/settings/storage', '.data-management-panel');
    if (document.querySelectorAll('.factory-reset-row').length !== 1) throw new Error('Expected only Factory Reset');
    await click('.factory-reset-button', 'dialog[role="dialog"] .confirm-submit:disabled');
    if (document.activeElement?.textContent !== 'Cancel' || !document.querySelector('.confirm-phrase input')) throw new Error('Factory reset must retain CLEAR and focus Cancel');
    await click('.confirm-actions button:first-child', '.backup-export-button');
    await click('.backup-export-button', '.toast-message');
    await click('.backup-import-button', '.confirm-dialog');
    await click('.confirm-submit', 'dialog[aria-label="Restoring backup"]');
    await act(async () => finishImport());
    checkLocalUI('.toast-message');
    await open('/settings/storage?card=backup', '.settings-restore-success');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.bugPocket = originalBridge;
    history.replaceState(null, '', originalURL);
    for (const key of [restorePendingKey, restoreSettingsSegmentKey, restoreSuccessKey]) sessionStorage.removeItem(key);
  }
}

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installFakeClock } from './utils/fakeClock.renderer-test';
import { getActiveFilterChips } from './utils/filters';
import { restorePendingKey, restoreSettingsSegmentKey, restoreSuccessKey } from './utils/settingsKeys';
import type { ScreenshotAction, SettingsData } from '../../shared/types';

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
  const forbidden = /\b(quick (?:capture )?panel|main app panel|cloud|sync(?:ed|ing|hronization)?|supabase|teams?|workspaces?|local[ -](?:mode|only)|join team|create account|log in)\b/i;
  const diagnostic = /Error invoking remote method|\b[\w-]+:[a-z][\w-]*\b|\b(?:(?:get|save)-ai-config|sync-status)\b/i;
  const found = strings.find(text => forbidden.test(text) || diagnostic.test(text));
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
  let reviewReady = () => {};
  let reviewImage = '';
  let reviewsDiscarded = 0;
  const shortcutUpdates: string[] = [];
  const jiraUpdates: string[] = [];
  const annotations: number[] = [];
  const downloads: number[] = [];
  const images: { action: ScreenshotAction; target: { attachmentId: number; workspaceId: string; png?: string } }[] = [];
  let copied = '';
  const writes: string[] = [];
  let failSave = false;
  let finishSave!: () => void;
  // A saved profile can still contain identifiers and non-local statuses after EXA-151.
  const settings = {
    currentWorkspaceId: 'saved', currentWorkspaceCanWrite: false, cloudSyncActive: false,
    applications: [{ id: 1, name: 'Shop', is_synced: 1 }], issuePlatforms: [{ id: 1, value: 'Jira' }],
    shortcuts: [{ action: 'quick_capture', accelerator: 'Alt+P', is_enabled: 1, label: 'Quick Capture' }],
    modules: [
      { id: 11, application_id: 1, name: 'General' },
      { id: 12, application_id: null, name: 'Unassigned' }
    ], entryTypes: [], statuses: [], scenarioStatuses: [], severities: [],
    environments: [], devices: [], browsers: [], userRoles: [], presets: [{ id: 42, name: 'Ex' }],
    reportTemplates: [{ id: 1, name: 'Full Bug Report', template_text: 'Custom template' }],
    jiraWorkspaceUrl: 'https://example.atlassian.net'
  } as unknown as SettingsData;
  const captions = ['Snip · 2 Dec 2020, 11:55 PM', 'Full screen · 2 Dec 2020, 11:56 PM', 'Snip · 2 Dec 2020, 11:57 PM'];
  const bug = {
    id: 1, title: 'Checkout', note: 'Verify totals', entry_type: 'Bug', status: 'Draft', severity: 'High',
    created_at: '2026-11-20', updated_at: '2026-11-20', issue_id: '', issue_url: '', steps_to_reproduce: '', expected_result: '', actual_result: '',
    sync_status: 'Sync Pending', attachment_count: 1,
    attachments: [{ id: 7, original_id: 7, version_count: 1, file_name: '7b666233'.repeat(8) + '.png', source_type: 'snip', created_at: '2020-12-02T23:55:00', sync_status: 'Synced' }]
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
    deletePreset: async (id: number) => { deleted.push(id); },
    updateJiraWorkspaceUrl: async (url: string) => { jiraUpdates.push(url); },
    resetShortcuts: async () => { shortcutUpdates.push('reset'); },
    setDetailsDirty: noop, onDetailsFlushRequest: subscribe, onDetailsResume: subscribe,
    onToast: subscribe, onNavigate: subscribe, onSettingsChanged: subscribe,
    onShortcutsChanged: subscribe, onBugsChanged: subscribe, onAppShutdownStarted: subscribe,
    onQuickCaptureCloseRequested: (handler: () => void) => { requestClose = handler; return () => {}; },
    hideQuickCapture: async () => { discarded++; },
    onOpenQuickCapture: subscribe, onScreenshotCaptured: subscribe,
    onQuickScreenshotReviewReady: (handler: () => void) => { reviewReady = handler; return () => {}; },
    getCaptureContext: async () => ({ draftId: 'sample' }),
    getPendingCaptures: async () => [{ id: 5 }, { id: 6 }],
    getPendingQuickScreenshot: async () => reviewImage,
    expandQuickCaptureForReview: noop, restoreQuickCaptureCompact: noop,
    discardPendingQuickScreenshot: async () => { reviewsDiscarded++; reviewImage = ''; },
    getSupportVersions: async () => ({ app_version: '1.1.1', windows_version: '10.0.26100' }),
    hasFfmpegSource: async () => false, getSettings: async () => settings,
    getAiConfig: async () => ({ customSystemPrompt: 'Custom prompt', hasApiKey: false, configuredProviders: {} }),
    copyText: async (text: string) => { copied = text; },
    updateBug: async (_id: number, input: { note: string }) => {
      if (failSave) throw new Error('Save failed');
      writes.push(input.note);
      if (input.note === 'Already writing') await new Promise<void>(resolve => { finishSave = resolve; });
      return { ...bug, ...input };
    },
    getBug: async () => bug, listBugs: async () => [bug], getAttachmentPreview: async (id: number) => {
      const canvas = document.createElement('canvas');
      // Portrait, landscape and a small image that must keep its natural size.
      [canvas.width, canvas.height] = id === 7 ? [240, 960] : id === 10 ? [960, 240] : [64, 40];
      return canvas.toDataURL();
    },
    saveAnnotatedAttachment: async (id: number) => {
      annotations.push(id);
      return { id: id + 1 };
    },
    downloadAttachment: async (id: number) => { downloads.push(id); },
    deleteAttachment: async (id: number, scope: string) => {
      bug.attachments = scope === 'edit'
        ? bug.attachments.map(item => item.id === id ? { ...item, id: id - 1, version_count: item.version_count - 1 } : item)
        : bug.attachments.filter(item => item.id !== id);
    },
    getAttachmentLineage: async (id: number) => {
      const item = bug.attachments.find(row => row.id === id)!;
      return Array.from({ length: item.version_count }, (_, i) => ({ ...item, id: item.original_id + i }));
    },
    screenshotAction: async (action: ScreenshotAction, target: typeof images[number]['target']) => {
      images.push({ action, target });
      return action === 'copy' ? 'copied' : null;
    },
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

  async function imageShortcut(selector: string, key: string, id: number) {
    const element = document.querySelector<HTMLElement>(selector)!;
    const event = key === 'mouse'
      ? new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 124, clientY: 53 })
      : new KeyboardEvent('keydown', { key, ctrlKey: key === 'c', shiftKey: key === 'F10', bubbles: true, cancelable: true });
    const before = images.length;
    await act(async () => { element.focus(); element.dispatchEvent(event); });
    const last = images.at(-1);
    if (!event.defaultPrevented || images.length !== before + 1 || last?.target.attachmentId !== id ||
        last.target.workspaceId !== 'saved') throw new Error('Screenshot target or default action for ' + key);
    if (key === 'c' ? last.action !== 'copy' : typeof last.action !== 'object') throw new Error('Screenshot shortcut ' + key);
    if (key === 'mouse' && (typeof last.action !== 'object' || last.action.x !== 124 || last.action.y !== 53)) throw new Error('Menu position');
  }

  async function verifySupportRoute(action: string, expected: string, other: string) {
    const launch = async () => {
      if (expected !== 'ai_output') await click('.support-nav', '#help-backup-note');
      const opener = Array.from(document.querySelectorAll<HTMLButtonElement>('.support-popover button, .report-actions-section > button'))
        .find(button => button.textContent === action);
      if (!opener) throw new Error('Missing support route ' + action);
      await act(async () => opener.click());
      const category = document.querySelector<HTMLSelectElement>('.support-modal select');
      if (category?.value !== expected) throw new Error('Wrong support category for ' + action);
      return category;
    };
    const select = await launch();
    await act(async () => {
      select.value = other;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (select.value !== other) throw new Error('Cannot change support category');
    await click('.support-modal footer button', '.support-nav');
    await launch();
    await click('.support-modal footer button', '.support-nav');
  }

  async function verifyScreenshotGallery() {
    const single = bug.attachments;
    const preview = '.screenshot-preview-button';
    const thumb = (n: number) => `.screenshot-strip [aria-label="${captions[n - 1]}"]`;
    const arrow = async (selector: string, key: string) => {
      const element = document.querySelector<HTMLElement>(selector)!;
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      await act(async () => { element.focus(); element.dispatchEvent(event); });
      if (!event.defaultPrevented) throw new Error('Missed ' + key + ' on ' + selector);
    };
    const measureGallery = async () => {
      const stage = host.querySelector<HTMLButtonElement>(preview)!;
      const image = stage.querySelector('img')!;
      await image.decode();
      await new Promise(requestAnimationFrame);
      const frame = stage.getBoundingClientRect();
      const box = image.getBoundingClientRect();
      const scale = Math.min(1, stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight);
      if (Math.abs(frame.height - Math.min(240, frame.width * 10 / 16)) > 1 ||
          Math.abs(box.width - image.naturalWidth * scale) > 1 || Math.abs(box.height - image.naturalHeight * scale) > 1 ||
          Math.abs(box.left + box.right - frame.left - frame.right) > 1 || Math.abs(box.top + box.bottom - frame.top - frame.bottom) > 1) {
        throw new Error('Screenshot must fit the centred 16:10 stage at no more than its natural size');
      }
      const boxes = [preview, '.screenshot-strip', 'figcaption', '.attachment-actions',
        '.screenshot-navigation', '[aria-label="Previous screenshot"]', '[aria-label="Next screenshot"]'].map(selector => {
        const { x, y, width, height } = host.querySelector(selector)!.getBoundingClientRect();
        return [x, y, width, height];
      });
      return JSON.stringify({ boxes, scrollTop: host.querySelector('.content')!.scrollTop });
    };
    const selected = (n: number) => {
      if (host.querySelectorAll(preview).length !== 1 ||
          host.querySelector(thumb(n))?.getAttribute('aria-pressed') !== 'true' ||
          host.querySelector('.screenshots > .screenshot-navigation span')?.textContent !== n + ' / 3' ||
          host.querySelector('figcaption span')?.textContent !== captions[n - 1] ||
          host.querySelector(thumb(n))?.getAttribute('title') !== captions[n - 1] ||
          host.querySelector(preview + ' img')?.getAttribute('src') !== host.querySelector(thumb(n) + ' img')?.getAttribute('src')) {
        throw new Error('Gallery out of step for screenshot ' + n);
      }
    };
    try {
      bug.attachments = [single[0], { ...single[0], id: 10, original_id: 8, version_count: 3, source_type: 'full_screen', created_at: '2020-12-02T23:56:00' },
        { ...single[0], id: 12, original_id: 12, created_at: '2020-12-02T23:57:00' }];
      await open('/dashboard', '.dashboard-view');
      await open('/bugs/1', thumb(1));
      const gallery = host.querySelector<HTMLElement>('.screenshots')!;
      // Exercise both the panel's natural 16:10 ratio and the height cap.
      for (const maxWidth of ['320px', '']) {
        gallery.style.maxWidth = maxWidth;
        gallery.scrollIntoView({ block: 'center' });
        selected(1);
        const portrait = await measureGallery();
        await arrow(preview, 'ArrowRight');
        selected(2);
        if (await measureGallery() !== portrait) throw new Error('Landscape screenshot moved the gallery or report scroll');
        await arrow(thumb(2), 'ArrowRight');
        selected(3);
        if (await measureGallery() !== portrait) throw new Error('Small screenshot moved the gallery or report scroll');
        if (maxWidth) await click(thumb(1), preview);
      }
      if (document.activeElement !== host.querySelector(thumb(3))) throw new Error('Thumbnail keyboard focus');
      await click('[aria-label="Previous screenshot"]', thumb(2));
      selected(2);
      await imageShortcut(preview, 'mouse', 10);
      await click('[title="Download screenshot"]', thumb(2));
      if (downloads.join() !== '10') throw new Error('Downloaded wrong screenshot');
      const copy = Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Copy image')!;
      await act(async () => copy.click());
      if (images.at(-1)?.target.attachmentId !== 10 || images.at(-1)?.action !== 'copy') throw new Error('Copy button ignored selection');
      await act(async () => { host.querySelector<HTMLElement>(preview)!.focus(); });
      await click(preview + ' img', '.spotlight-panel:modal .annotator-version-history');
      const dialog = document.querySelector<HTMLDialogElement>('.spotlight-panel')!;
      if (!host.inert || !dialog.contains(document.activeElement) || dialog.getAttribute('aria-modal') !== 'true') throw new Error('Viewer isolation');
      await arrow('[aria-label="Close preview"]', 'ArrowLeft');
      if (dialog.querySelector('p')?.textContent !== captions[0]) throw new Error('Viewer navigation');
      await click('.spotlight-panel [aria-label="Next screenshot"]', '.image-size img');
      const next = dialog.querySelector<HTMLButtonElement>('[aria-label="Next screenshot"]')!;
      await act(async () => { next.focus(); next.click(); });
      if (!next.disabled || !dialog.contains(document.activeElement)) throw new Error('Lost keyboard focus on last screenshot');
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
      if (dialog.querySelector('p')?.textContent !== captions[1]) throw new Error('Arrow key after last screenshot');
      const img = dialog.querySelector<HTMLImageElement>('.image-size img')!;
      await act(async () => { await img.decode(); });
      await click('[title="View at actual size"]', '.image-size');
      const width = img.getBoundingClientRect().width;
      await click('[aria-label="Zoom in"]', '.image-size');
      if (width !== img.naturalWidth || img.getBoundingClientRect().width <= width) throw new Error('Viewer zoom');
      await imageShortcut('.spotlight-panel canvas[tabindex]', 'c', 10);
      if (!images.at(-1)?.target.png?.startsWith('data:image/png;base64,')) throw new Error('Missing annotation composite');
      const originalDelete = dialog.querySelector<HTMLButtonElement>('[aria-label="Delete Original"]')!;
      if (!originalDelete.disabled || originalDelete.title !== 'Remove the whole screenshot from the gallery instead') throw new Error('Original must be protected');
      const hint = originalDelete.getAttribute('aria-describedby');
      if (!hint || document.getElementById(hint)?.textContent !== originalDelete.title ||
          originalDelete.parentElement?.tabIndex !== 0 || getComputedStyle(originalDelete).pointerEvents !== 'none') {
        throw new Error('Original delete explanation is unreachable');
      }
      const save = dialog.querySelector<HTMLButtonElement>('.annotator-save')!;
      const undo = Array.from(dialog.querySelectorAll('button')).find(item => item.textContent === 'Undo')!;
      const checkSave = (enabled: boolean) => {
        if (save.disabled === enabled || undo.disabled === enabled || save.title !== (enabled ? '' : 'No changes to save')) {
          throw new Error('Save and Undo must follow unsaved changes');
        }
      };
      const canvas = dialog.querySelector<HTMLCanvasElement>('canvas[tabindex]')!;
      async function typeAnnotation(x: number) {
        const rect = canvas.getBoundingClientRect();
        await act(async () => { canvas.dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true, clientX: rect.left + x, clientY: rect.top + 36
        })); });
        await act(async () => { canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', bubbles: true })); });
      }
      checkSave(false);
      await act(async () => Array.from(dialog.querySelectorAll('button')).find(item => item.textContent === 'Text')!.click());
      // A pending annotation completely outside the image renders the original PNG.
      await typeAnnotation(-100);
      checkSave(true);
      await act(async () => save.click());
      if (annotations.length || !dialog.innerText.includes('No changes to save')) throw new Error('Identical PNG was saved');
      checkSave(false);
      await typeAnnotation(24);
      checkSave(true);
      await act(async () => save.click());
      if (annotations.join() !== '10') throw new Error('Expected one saved annotation');
      checkSave(false);
      await typeAnnotation(48);
      await act(async () => { canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      checkSave(true);
      await act(async () => undo.click());
      checkSave(false);
      await click('[aria-label="Delete Edit 2"]', '.confirm-dialog:modal');
      if (document.activeElement?.textContent !== 'Cancel' || document.querySelector('.confirm-dialog h2')?.textContent !== 'Delete Edit 2?' ||
          document.querySelector('.confirm-hint')?.textContent !== captions[1] ||
          !document.querySelector('.confirm-dialog p')?.textContent?.includes('The other versions stay.')) throw new Error('Wrong edit prompt');
      await click('.confirm-submit', '.version-preview.active');
      if (dialog.querySelector('.version-preview.active')?.textContent !== 'Edit 1') throw new Error('Viewer did not switch to surviving edit');
      // Escape fires cancel on the native modal.
      await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
      if (host.inert || dialog.isConnected || document.activeElement !== host.querySelector(preview)) throw new Error('Viewer focus restoration');
      selected(2);
      await click('[title="Remove attachment"]', '.confirm-dialog');
      if (document.activeElement?.textContent !== 'Cancel' ||
          document.querySelector('.confirm-dialog h2')?.textContent !== `Remove “${captions[1]}” and its 1 earlier version from BUG-1?`) throw new Error('Wrong remove prompt');
      await click('.confirm-submit', `${thumb(3)}[aria-pressed="true"]`);
      if (bug.attachments.map(item => item.id).join() !== '7,12') throw new Error('Removed wrong screenshot');
      await click('[title="Remove attachment"]', '.confirm-dialog');
      if (document.querySelector('.confirm-dialog h2')?.textContent !== `Remove “${captions[2]}” from BUG-1?`) throw new Error('Single version prompt');
      await click('.confirm-submit', preview);
      if (host.querySelector('.screenshot-strip, .screenshot-navigation')) throw new Error('Navigation left on single image');
    } finally {
      bug.attachments = single;
    }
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
    await click('.state-tab:nth-child(2)', '.clear-filters');
    const toggle = host.querySelector('.filter-toggle')!.getBoundingClientRect();
    const clear = host.querySelector('.clear-filters')!.getBoundingClientRect();
    if (clear.top !== toggle.top || clear.height !== toggle.height) throw new Error('Clear filters must align with Filters');
    await click('.clear-filters', '.state-tab:first-child.active');
    if (host.querySelector('.clear-filters')) throw new Error('Clear filters must clear the selection');
    await click('.filter-toggle', '.filter-panel-shell.open');
    if (getActiveFilterChips({ syncStatus: 'Sync Pending' }, settings).length) throw new Error('Unexpected sync chip');
    await verifySupportRoute('Report a Bug', 'bug', 'feature');
    await verifySupportRoute('Request a Feature', 'feature', 'ai_output');
    await open('/bugs/1', '.screenshots figcaption');
    await verifySupportRoute('Report inappropriate AI output', 'ai_output', 'bug');
    await document.fonts.ready;
    const form = host.querySelector('.detail-narrative-panel')!;
    const field = form.querySelector('textarea[placeholder]')!;
    await document.fonts.load('400 14px "Plus Jakarta Sans"');
    if (![...document.fonts].some(font => font.family.includes('Plus Jakarta Sans') && font.status === 'loaded')) {
      throw new Error('Bundled Plus Jakarta Sans did not load');
    }
    for (const [selector, weight] of Object.entries({
      '.report-heading h1': '600', '.detail-narrative-panel label': '500', '.detail-narrative-panel textarea': '400',
      '.detail-narrative-panel select': '400', '.detail-narrative-panel input': '400', '.report-preview': '400'
    })) {
      const element = host.querySelector(selector);
      if (!element || getComputedStyle(element).fontWeight !== weight) throw new Error('Unexpected type weight for ' + selector);
    }
    const placeholder = getComputedStyle(field, '::placeholder');
    if (placeholder.color !== 'rgb(100, 116, 139)' || placeholder.fontWeight !== '400') {
      throw new Error('Unexpected placeholder style ' + placeholder.color + ' ' + placeholder.fontWeight);
    }
    const name = captions[0];
    if (host.querySelector('figcaption span')?.textContent !== name ||
        host.querySelector('.screenshot-preview-button img')?.getAttribute('alt') !== name) throw new Error('Expected readable screenshot name');
    for (const key of ['mouse', 'F10', 'ContextMenu']) await imageShortcut('.screenshot-preview-button', key, 7);
    if (host.querySelector('.toast')) throw new Error('Dismissed image menu showed a toast');
    await click('.screenshot-preview-button', '.spotlight-readonly-image');
    if (document.querySelector('.screenshot-strip, .screenshot-navigation')) throw new Error('Unexpected single screenshot navigation');
    await imageShortcut('.spotlight-readonly-image', 'c', 7);
    if (!document.querySelector('.spotlight-panel .toast')?.textContent?.includes('Image copied')) throw new Error('Missing copy toast in viewer');
    if (document.body.innerHTML.includes('7b666233') ||
        !document.querySelector('.spotlight-header p')?.textContent?.includes(name)) throw new Error('Preview exposed an internal attachment filename');
    await click('[aria-label="Close preview"]', '.screenshots figcaption');
    if (!host.querySelector('.toast')?.textContent?.includes('Image copied')) throw new Error('Lost toast when closing viewer');
    await imageShortcut('.screenshot-preview-button', 'c', 7);
    await open('/capture', '.quick-read-only-notice');
    await open('/settings/general?card=applications', '.settings-option-body');
    settings.currentWorkspaceCanWrite = true;
    await verifyReportHeader();
    await verifyScreenshotGallery();
    await open('/capture', '.quick-window textarea');
    const note = host.querySelector('textarea')!;
    const slots = [...host.querySelectorAll('.quick-preset-slot')];
    for (const slot of slots) {
      const style = getComputedStyle(slot);
      if (slot.matches('.unassigned') && (style.borderStyle !== 'dashed' || slot.matches(':disabled'))) {
        throw new Error('Unassigned presets must look configurable');
      }
      if (slot.matches('[aria-pressed="false"]') && style.backgroundColor !== 'rgb(217, 230, 247)') {
        throw new Error('Assigned presets must use the blue secondary variant');
      }
    }
    if (slots.length !== 3 || slots.some(slot => slot.getBoundingClientRect().height > 40) ||
        note.getBoundingClientRect().bottom > host.querySelector('.quick-actions')!.getBoundingClientRect().top) {
      throw new Error('Quick Capture presets must stay compact and leave the note clear of actions');
    }
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Unfinished');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => requestClose());
    await click('.confirm-actions button', '.quick-window textarea');
    if (discarded || note.value !== 'Unfinished') throw new Error('Cancel must preserve the capture draft');
    await click('.remove-attachment-btn', '.confirm-dialog');
    await click('.confirm-actions button', '.quick-attachment-status');
    const escape = async (target: HTMLElement, repeat = false) => {
      await act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, repeat }));
      });
      if (document.querySelector('dialog:modal')) throw new Error('Quick Capture Esc must never prompt');
    };
    for (const action of ['Esc', 'Discard']) {
      reviewImage = document.createElement('canvas').toDataURL();
      await act(async () => reviewReady());
      const button = host.querySelector<HTMLButtonElement>('.quick-review-discard')!;
      if (action === 'Esc') await escape(button);
      else await click('.quick-review-discard', '.quick-window textarea');
      if (document.activeElement !== host.querySelector('textarea')) throw new Error('Return focus to the note after review');
      await escape(document.body, true);
      if (discarded || host.querySelector('textarea')?.value !== 'Unfinished' || !host.querySelector('.quick-attachment-status')) {
        throw new Error('Review ' + action + ' must keep the draft and previous attachments');
      }
    }
    if (!host.querySelector('.toast.info') || host.querySelector('.toast-action')) throw new Error('Discard needs info feedback without Undo');
    const footerTop = host.querySelector('.quick-attachment-status')!.getBoundingClientRect().top;
    if ([...host.querySelectorAll('.toast.info')].some(toast => toast.getBoundingClientRect().bottom > footerTop)) {
      throw new Error('Discard feedback must leave Quick Capture attachments and actions accessible');
    }
    if (reviewsDiscarded !== 2) throw new Error('Expected one discard per review');
    await escape(host.querySelector('textarea')!);
    if (discarded !== 1 || host.querySelector('textarea')?.value || host.querySelector('.quick-attachment-status')) {
      throw new Error('Draft Esc must immediately discard the note and pending screenshots once');
    }
    const nextNote = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(nextNote, 'Another draft');
      nextNote.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('button.quick-cancel-hint', '.quick-window textarea');
    if (Number(discarded) !== 2 || nextNote.value || document.querySelector('dialog:modal')) {
      throw new Error('Clicking Cancel must discard immediately just like Esc');
    }
    settings.applications.push({ ...settings.applications[0], id: 2, name: 'Billing' });
    settings.modules.push({ ...settings.modules[0], id: 14, application_id: 2 });
    await open('/settings?card=modules', '.module-option-row .danger');
    const moduleButtons = host.querySelectorAll<HTMLButtonElement>('.module-option-row .danger');
    if (!moduleButtons[0]?.disabled || moduleButtons[0].title !== 'An application needs at least one module. Add another before deleting this one.' ||
        !moduleButtons[1]?.disabled || moduleButtons[2]?.disabled) throw new Error('Only the last assigned module must be protected and explain why');
    const disabledStyle = getComputedStyle(moduleButtons[0]);
    if (disabledStyle.cursor !== 'not-allowed' || disabledStyle.boxShadow !== 'none' ||
        disabledStyle.backgroundImage !== 'none' || disabledStyle.backgroundColor !== 'rgb(229, 231, 235)') {
      throw new Error('Disabled actions must use the flat grey variant');
    }
    await act(async () => moduleButtons[0].click());
    if (document.querySelector('dialog:modal')) throw new Error('Disabled delete opened a dialog');
    settings.modules.push({ ...settings.modules[0], id: 13, name: 'Orders' });
    await open('/settings/general?card=modules', '.module-option-row .danger:enabled');
    const groups = host.querySelectorAll('.module-group');
    if (groups[0].querySelector('.danger:disabled') || !groups[1].querySelector('.danger:disabled')) {
      throw new Error('Adding a second module must unlock deletion only for that application');
    }
    window.bugPocket.deleteModule = async () => {
      throw new Error("Error invoking remote method 'settings:deleteModule': Error: An application must keep at least one module.");
    };
    await click('.module-option-row .danger', '.confirm-dialog');
    await click('.confirm-submit', '.toast.error');
    if (host.querySelector('.toast.error')?.textContent !== moduleButtons[0].title) throw new Error('Stale delete must show the same guidance');
    await click('.toast.error .toast-close', '.module-option-row');
    window.bugPocket.deleteModule = async () => { throw new Error('Unexpected failure at C:/private/data.sqlite'); };
    await click('.module-option-row .danger', '.confirm-dialog');
    await click('.confirm-submit', '.toast.error');
    if (host.querySelector('.toast.error')?.textContent !== 'Something went wrong. Try again.') throw new Error('Unexpected error leaked details');
    await open('/settings?card=applications', '.option-row button[title="Edit option"]:enabled');
    const rowButtons = [...host.querySelectorAll('.option-row .row-actions button')].slice(0, 2);
    if (rowButtons.length !== 2 || rowButtons[0].getBoundingClientRect().top !== rowButtons[1].getBoundingClientRect().top) {
      throw new Error('List actions must stay on the same line');
    }
    const [editStyle, removeStyle] = rowButtons.map(button => getComputedStyle(button));
    if (editStyle.borderWidth !== '0px' || removeStyle.borderWidth !== '0px' ||
        editStyle.backgroundColor !== 'rgb(217, 230, 247)' || removeStyle.backgroundColor !== 'rgb(252, 232, 231)') {
      throw new Error('Edit and remove must use borderless tonal actions');
    }
    await click('[title="Edit option"]', '.option-edit-input');
    const primary = getComputedStyle(host.querySelector('.context-save-button')!);
    if (primary.backgroundColor !== 'rgb(30, 58, 95)' || primary.color !== 'rgb(255, 255, 255)' ||
        !primary.backgroundImage.includes('linear-gradient') || !primary.boxShadow.includes('inset')) {
      throw new Error('Save Context must use the shared navy primary treatment');
    }
    const editName = host.querySelector<HTMLInputElement>('.option-edit-input')!;
    if (!editName.labels?.[0].textContent?.includes('Application name *')) throw new Error('Application name needs a visible label');
    await click('.context-save-button', '.toast.success');
    if (host.querySelector('.toast-message')?.textContent !== 'Application updated') throw new Error('Expected context save feedback');
    await open('/settings/presets-lists?card=environments', '.taxonomy-grid .list-add');
    const add = '.taxonomy-grid .list-add';
    if (host.querySelector('.list-add-form') || host.querySelector(add)?.textContent?.trim() !== 'Add environment') {
      throw new Error('An empty list should start with its Add button');
    }
    const nameInput = '.list-add-form input';
    const enterName = async (text: string) => {
      const input = host.querySelector<HTMLInputElement>(nameInput)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    await click(add, nameInput);
    await enterName('Cancelled');
    await click('.list-cancel', add);
    await click(add, nameInput);
    if (host.querySelector<HTMLInputElement>(nameInput)?.value) throw new Error('Cancel retained the draft');
    await enterName('Staging');
    window.bugPocket.addEnvironment = async () => { throw new Error('Failed'); };
    await click('.list-add-form [type=submit]', '.settings-error');
    if (host.querySelector('.toast.success') || host.querySelector<HTMLInputElement>(nameInput)?.value !== 'Staging') {
      throw new Error('Failed add announced success or dropped the draft');
    }
    window.bugPocket.addEnvironment = async value => {
      const option = { id: 'new-environment', value };
      settings.environments.push(option as typeof settings.environments[number]);
      return option;
    };
    await click('.list-add-form [type=submit]', '.option-row[data-recent]');
    if (host.querySelector('.list-add-form') || host.querySelector('.toast-message')?.textContent !== 'Environment added' ||
        host.querySelector('[data-recent] .option-name')?.textContent !== 'Staging') throw new Error('Missing add feedback');
    const sections = ['General', 'Presets & Lists', 'AI Processing', 'Reports & Export', 'Storage & Backups'];
    const sidebarNames = () => [...host.querySelectorAll('.settings-subnav-link')].map(button => button.textContent?.trim());
    const verifySection = (name: string, hash: string) => {
      if (location.hash !== '#' + hash || sidebarNames().join() !== sections.join() ||
          host.querySelector('.settings-subnav-link[aria-current=page]')?.textContent?.trim() !== name ||
          host.querySelector('.settings-full-panel h2')?.textContent !== name) {
        throw new Error('Settings route, active link or heading differs for ' + name + ' on ' + location.hash);
      }
    };
    await open('/settings/preferences', '.shortcut-reset-button');
    verifySection('General', '/settings/general');
    if (host.querySelector('.taxonomy-grid')) throw new Error('General must not include field lists');
    await click('.shortcut-reset-button', '.confirm-dialog');
    await click('.confirm-actions button', '.shortcut-reset-button');
    if (shortcutUpdates.length) throw new Error('Cancelling reset must keep custom shortcuts');
    await click('.shortcut-reset-button', '.confirm-dialog');
    await click('.confirm-submit', '.toast-message');
    if (shortcutUpdates.join() !== 'reset') throw new Error('Confirmed reset must restore all three shortcuts');
    for (const route of ['sync', 'workspace', 'sync?card=cloud-sync', 'general?card=sync']) {
      await open('/settings/' + route, '#settings-system-heading');
    }
    await open('/settings/presets', '#settings-presets-heading');
    verifySection('Presets & Lists', '/settings/presets-lists');
    for (const header of host.querySelectorAll('.settings-option-header')) {
      const style = getComputedStyle(header);
      if (style.cursor !== 'default' || style.userSelect !== 'none') throw new Error('Accordion should use the arrow without selecting text');
    }
    const listNames = [...host.querySelectorAll('.settings-option-header strong')].map(item => item.textContent);
    if (listNames.join() !== 'Quick Capture presets,Applications,Modules,Environments,Devices,Browsers,User roles,Entry types,Severities') {
      throw new Error('Unexpected order of lists ' + listNames);
    }
    const preview = [...host.querySelectorAll('.module-settings-panel .settings-preview-chip')];
    for (const label of ['Shop › General', 'Billing › General']) {
      if (!preview.some(chip => chip.textContent === label && chip.getAttribute('title') === label)) {
        throw new Error('Module preview lacks application ' + label);
      }
    }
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
    async function verifyEditorReset(panel: string, custom: string) {
      const editor = host.querySelector<HTMLTextAreaElement>(panel + ' textarea')!;
      if (!getComputedStyle(editor).fontFamily.includes('monospace') || getComputedStyle(editor).fontWeight !== '400') {
        throw new Error('Prompt and template editors must retain regular monospace text');
      }
      const reset = panel + ' button[aria-haspopup="dialog"]';
      await click(reset, '.confirm-dialog');
      await click('.confirm-actions button', panel);
      if (editor.value !== custom) throw new Error('Cancelled reset changed ' + panel);
      await click(reset, '.confirm-dialog');
      await click('.confirm-submit', '.toast-message');
      if (!editor.value || editor.value === custom) throw new Error('Expected default text in ' + panel);
    }
    await open('/settings/ai', '.ai-processing-panel');
    verifySection('AI Processing', '/settings/ai');
    for (const selector of ['label[for=ai-api-key-input]', 'label[for=ai-system-prompt]', '.ai-processing-grid label']) {
      const label = getComputedStyle(host.querySelector(selector)!);
      if (label.color !== 'rgb(15, 23, 42)' || label.fontWeight !== '500') throw new Error('Low-contrast label ' + selector);
    }
    const keyLink = host.querySelector<HTMLAnchorElement>('.ai-api-key-helper a');
    if (keyLink?.textContent !== 'Get an API key from Google AI Studio.' ||
        keyLink.href !== 'https://aistudio.google.com/app/apikey' ||
        !host.querySelector('.settings-warning.ai-privacy-warning')?.textContent?.includes('Free and paid Gemini keys both work.')) {
      throw new Error('Gemini setup must explain both tiers and link to AI Studio');
    }
    const helper = getComputedStyle(host.querySelector('.ai-api-key-helper')!);
    if (helper.color !== 'rgb(100, 116, 139)' || helper.fontWeight !== '400') throw new Error('Unexpected API key hint style');
    await verifyEditorReset('.ai-system-prompt-field', 'Custom prompt');
    await open('/settings/output', '.jira-workspace-panel');
    verifySection('Reports & Export', '/settings/reports-export');
    const toolbar = host.querySelector('.template-token-toolbar')!.textContent ?? '';
    if (!['note', 'steps', 'expected', 'actual'].every(name => toolbar.includes('{{' + name + '}}')) ||
        /bugNote|stepsToReproduce|expectedResult|actualResult/.test(toolbar) ||
        !host.querySelector('.template-token-helper')?.textContent?.includes('Older names still work')) {
      throw new Error('Show only the canonical variable names and explain older aliases');
    }
    const selector = host.querySelector<HTMLSelectElement>('#report-template')!;
    if (selector.labels?.[0].textContent !== 'Template' || host.querySelector('.template-panel input')) {
      throw new Error('Template names should only appear in the labeled selector');
    }
    const saves: unknown[][] = [];
    window.bugPocket.saveTemplate = async (...args) => { saves.push(args); };
    await verifyEditorReset('.template-panel', 'Custom template');
    const resetText = host.querySelector<HTMLTextAreaElement>('#template-text')!.value;
    await click('.template-panel .primary', '.toast.success');
    if (JSON.stringify(saves) !== JSON.stringify([[1, 'Full Bug Report', resetText]])) {
      throw new Error('Reset and save must retain the selected template identity');
    }
    const jira = host.querySelector<HTMLInputElement>('.jira-workspace-panel input')!;
    await act(async () => {
      jira.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(jira, '');
      jira.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => jira.blur());
    await click('.jira-workspace-panel button', '.confirm-dialog');
    if (jiraUpdates.length) throw new Error('Blanking Jira must wait for confirmation');
    await click('.confirm-submit', '.settings-save-note');
    if (jiraUpdates.length !== 1 || jiraUpdates[0] !== '') throw new Error('Expected one confirmed Jira clear');
    await open('/settings/storage', '.data-management-panel');
    verifySection('Storage & Backups', '/settings/storage');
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

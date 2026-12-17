import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { BugDetails, CapturePresetInput, SettingsData } from '../../../shared/types';
import { BugDetailsView } from '../pages/BugDetailPage';
import { QuickCaptureForm, type QuickCaptureDraft } from './QuickCaptureForm';
import { PresetManager } from './settings/PresetManager';
import { OptionManager } from './settings/OptionManager';
import { installFakeClock } from '../utils/fakeClock.renderer-test';
import { ToastProvider } from './shared/ToastContext';

declare global {
  interface Window {
    selectionDb: Pick<Window['bugPocket'], 'getSettings' | 'getBug' | 'updateBug' | 'createQuickBug' | 'updatePreset'>;
  }
}

export async function verifyModuleDefaults(passed: string[]): Promise<void> {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const originalBridge = window.bugPocket;
  const workspaceApp = 'b0b11406-fd5d-4700-bd6a-b7a81254b0bc';
  const workspaceGeneral = '8e6d2616-c666-4c5e-b7b0-75b1f415781e';
  const settings = {
    currentWorkspaceCanWrite: true, applications: [{ id: 1, name: 'Local' }, { id: workspaceApp, name: 'Portal' }],
    modules: [
      { id: 10, application_id: '1', name: 'Billing' }, { id: 11, application_id: '1', name: 'General' },
      { id: 20, application_id: workspaceApp, name: 'Billing' }, { id: workspaceGeneral, application_id: workspaceApp, name: 'General' }
    ],
    presets: [{ id: 1, name: 'Morning', application_id: 1, module_id: 10 }],
    entryTypes: [], issuePlatforms: [], severities: [], environments: [], userRoles: [],
    devices: [], browsers: [], statuses: [], reportTemplates: []
  } as unknown as SettingsData;
  const bug = {
    id: 1, title: 'Report', entry_type: 'Bug', application_id: 1, module_id: 10, note: 'Observed issue',
    created_at: '2026-01-01', updated_at: '2026-01-01', status: 'Draft', issue_id: '', issue_url: '',
    severity: 'High', steps_to_reproduce: '', attachments: []
  } as unknown as BugDetails;
  const presets: CapturePresetInput[] = [];
  const drafts: QuickCaptureDraft[] = [];
  const noop = async () => {};
  window.bugPocket = {
    ...originalBridge, onToast: () => () => {}, onScreenshotCaptured: () => () => {},
    onAppShutdownStarted: () => () => {}, onDetailsFlushRequest: () => () => {}, onSettingsChanged: () => () => {},
    getSettings: async () => settings, getAiConfig: async () => ({ hasApiKey: false }),
    onQuickCaptureCloseRequested: () => () => {}, onQuickScreenshotReviewReady: () => () => {}, getPendingQuickScreenshot: async () => '',
    setDetailsDirty: noop, getBug: async () => bug, updatePreset: async (_id: number, input: CapturePresetInput) => { presets.push(input); }
  } as unknown as typeof originalBridge;
  async function choose(select: HTMLSelectElement, value: string) {
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  function button(label: string, scope: ParentNode = container) {
    const found = [...scope.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    if (!found) throw new Error('Missing button ' + label);
    return found;
  }
  function check(value: unknown, message: string) {
    if (!value) throw new Error(message);
  }
  try {
    await act(async () => root.render(<PresetManager settings={settings} mutationReady refresh={noop} showToast={() => {}} open onToggle={() => {}} />));
    await act(async () => container.querySelector<HTMLButtonElement>('button[title="Edit preset"]')!.click());
    const presetApp = container.querySelector<HTMLSelectElement>('[aria-label="Preset application"]')!;
    const presetModule = container.querySelector<HTMLSelectElement>('[aria-label="Preset module"]')!;
    await choose(presetApp, workspaceApp);
    check(presetModule.value === workspaceGeneral, 'Preset must replace the previous module with Portal General');
    await choose(presetModule, '');
    await act(async () => button('Save Preset').click());
    check(presets.length === 0 && container.querySelector('[role="alert"]')?.textContent?.includes('module'), 'Missing module must block saving with an inline error');
    await choose(presetModule, workspaceGeneral);
    await act(async () => button('Save Preset').click());
    check(presets[0]?.module_id === workspaceGeneral, 'Corrected preset saves its selected module');
    passed.push('Preset defaults to General and blocks saving until a module is selected');

    await act(async () => root.render(<ToastProvider><QuickCaptureForm settings={settings} attachments={[]} saving={false}
      focusToken={0} onTakeScreenshot={noop} onConfigurePresets={noop} onClearAttachments={() => {}}
      onSave={async draft => { drafts.push(draft); }} onCancel={noop} onCreateApplication={async () => 1}
      onCreateModule={async () => 1} onCreateEnvironment={async () => 1} onCreateUserRole={async () => 1} /></ToastProvider>));
    const [appInput, moduleInput] = container.querySelectorAll<HTMLInputElement>('[role="combobox"]');
    check(moduleInput.value === 'General', 'Quick Capture must match legacy numeric and string IDs');
    await act(async () => { appInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    await act(async () => button('Portal', document).click());
    check(moduleInput.value === 'General', 'Quick Capture must select General after switching apps');
    async function enterNote(text: string) {
      const note = container.querySelector('textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, text);
        note.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await enterNote('Screenshot issue');
    await act(async () => button('Save').click());
    check(drafts[0]?.applicationId === workspaceApp && drafts[0]?.moduleId === workspaceGeneral, 'Quick Capture must save the new application and its General module');
    passed.push('Quick Capture saves the selected application’s General module');

    await act(async () => root.render(<ToastProvider><BugDetailsView bugId={1} settings={settings} onBack={() => {}} /></ToastProvider>));
    function detailSelect(label: string) {
      const field = [...container.querySelectorAll('label')].find(item => item.firstChild?.textContent === label);
      if (!field?.querySelector('select')) throw new Error('Missing details field ' + label);
      return field.querySelector('select')!;
    }
    await choose(detailSelect('Application'), workspaceApp);
    check(detailSelect('Module').value === workspaceGeneral, 'Details must preselect General for the new application');
    passed.push('Bug Details replaces the previous application’s module with General');

    // Exercise actual SQLite round trips, including the save response that
    // React uses to replace the draft. A mock echo would hide TEXT affinity.
    const db = window.selectionDb;
    let local = await db.getSettings() as SettingsData;
    const idFor = (name: string) => String(local.applications.find(a => a.name === name)!.id);
    const moduleFor = (name: string) => String(local.modules.find(m => m.name === name)!.id);
    const madison = idFor('Madison Reed');
    const pdp = moduleFor('PDP');
    const safari = moduleFor('Safari');
    function expectSelection(row: Pick<BugDetails, 'application_id' | 'module_id'>, moduleId: string, source: string) {
      check(String(row.application_id) === madison && String(row.module_id) === moduleId,
        source + ' returned ' + row.application_id + '/' + row.module_id + ' instead of ' + madison + '/' + moduleId);
    }
    let pending: Promise<unknown> | undefined;
    async function saved<T>() {
      if (!pending) throw new Error('Expected a save request');
      return await pending as T;
    }
    let loading: Promise<unknown> | undefined;
    window.bugPocket = {
      ...window.bugPocket, ...db,
      getBug: id => (loading = db.getBug(id)),
      updateBug: (id, input) => (pending = db.updateBug(id, input)),
      updatePreset: (id, input) => (pending = db.updatePreset(id, input))
    };
    const initial = local.presets[0];
    const create = (draft: QuickCaptureDraft) => db.createQuickBug({
      entry_type: 'Bug', note: draft.note, attachment_ids: [], application_id: draft.applicationId,
      module_id: draft.moduleId, environment_id: draft.environmentId, user_role_id: draft.userRoleId
    });
    const report = await create({ applicationId: initial.application_id, moduleId: initial.module_id,
      environmentId: null, userRoleId: null, note: 'Before autosave' });
    const clock = installFakeClock();
    try {
      await act(async () => root.render(<ToastProvider><BugDetailsView key="local" bugId={report.id} settings={local} onBack={() => {}} /></ToastProvider>));
      await act(async () => { await loading; });
      async function checkAutosave(moduleId: string) {
        pending = undefined;
        await clock.advance(1500);
        await act(async () => { await saved(); });
        check(container.querySelector('.field-save-status.saved')?.textContent === 'Saved', 'Expected Saved after SQLite commit');
        check(detailSelect('Application').value === madison && detailSelect('Module').value === moduleId,
          'After Saved the report shows ' + detailSelect('Application').selectedOptions[0].text + ' / ' + detailSelect('Module').selectedOptions[0].text);
        expectSelection(await db.getBug(report.id), moduleId, 'Reopened report');
      }
      await choose(detailSelect('Application'), madison);
      check(detailSelect('Module').value === pdp, 'PDP should be the default for Madison Reed');
      await checkAutosave(pdp);
      await choose(detailSelect('Module'), safari);
      await checkAutosave(safari);
      passed.push('Report retains application and explicit module after autosave and reload');
    } finally {
      await act(async () => root.render(null));
      clock.restore();
    }

    await act(async () => root.render(<ToastProvider><QuickCaptureForm settings={local} attachments={[]} saving={false}
      focusToken={0} onTakeScreenshot={noop} onConfigurePresets={noop} onClearAttachments={() => {}}
      onSave={async draft => { pending = create(draft); await pending; }} onCancel={noop} onCreateApplication={async () => 1}
      onCreateModule={async () => 1} onCreateEnvironment={async () => 1} onCreateUserRole={async () => 1} /></ToastProvider>));
    const [application, module] = container.querySelectorAll<HTMLInputElement>('[role="combobox"]');
    for (const [field, label] of [[application, 'Madison Reed'], [module, 'Safari']] as const) {
      await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
      await act(async () => button(label, document).click());
    }
    await enterNote('Capture with a specific module');
    pending = undefined;
    await act(async () => { button('Save').click(); await pending; });
    const capture = await saved<BugDetails>();
    expectSelection(capture, safari, 'Quick Capture');
    expectSelection(await db.getBug(capture.id), safari, 'Reopened Quick Capture');
    passed.push('Quick Capture persists the selected application and module');

    const refresh = async () => { local = await db.getSettings(); };
    const renderPresets = () => root.render(<PresetManager settings={local} mutationReady refresh={refresh} showToast={() => {}} open onToggle={() => {}} />);
    const edit = () => container.querySelector<HTMLButtonElement>('button[title="Edit preset"]')!.click();
    const presetField = (name: string) => container.querySelector<HTMLSelectElement>('[aria-label="Preset ' + name + '"]')!;
    await act(async () => renderPresets());
    await act(async () => edit());
    await choose(presetField('application'), madison);
    await choose(presetField('module'), safari);
    pending = undefined;
    await act(async () => { button('Save Preset').click(); await pending; await refresh(); });
    expectSelection(await saved<CapturePresetInput>(), safari, 'Preset edit');
    expectSelection(local.presets[0], safari, 'Reloaded preset');
    await act(async () => renderPresets());
    await act(async () => edit());
    check(presetField('application').value === madison && presetField('module').value === safari, 'Preset fields changed after reopening');
    passed.push('Edited preset retains application and module after save and reopen');

    const label = 'Long workspace option name including the complete environment identifier';
    await act(async () => root.render(<ToastProvider><OptionManager title="Environments" noun="Environment" open={false} onToggle={() => {}}
      mutationReady items={[{ id: 1, label }]} onAdd={async () => 2} onUpdate={noop} onDelete={noop} /></ToastProvider>));
    check(container.querySelector<HTMLElement>('.settings-preview-chip')?.title === label, 'The collapsed chip tooltip must contain the full option name');
    passed.push('Collapsed workspace option chip exposes its full name');
  } finally {
    await act(async () => root.unmount());
    window.bugPocket = originalBridge;
    container.remove();
  }
}

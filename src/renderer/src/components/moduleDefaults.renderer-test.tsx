import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { BugDetails, CapturePresetInput, SettingsData } from '../../../shared/types';
import { BugDetailsView } from '../pages/BugDetailPage';
import { QuickCaptureForm, type QuickCaptureDraft } from './QuickCaptureForm';
import { PresetManager } from './settings/PresetManager';
import { OptionManager } from './settings/OptionManager';
import { ToastProvider } from './shared/ToastContext';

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
    const note = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Screenshot issue');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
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
    const label = 'Long workspace option name including the complete environment identifier';
    await act(async () => root.render(<OptionManager title="Environments" open={false} onToggle={() => {}}
      mutationReady items={[{ id: 1, label }]} onAdd={noop} onUpdate={noop} onDelete={noop} />));
    check(container.querySelector<HTMLElement>('.settings-preview-chip')?.title === label, 'The collapsed chip tooltip must contain the full option name');
    passed.push('Collapsed workspace option chip exposes its full name');
  } finally {
    await act(async () => root.unmount());
    window.bugPocket = originalBridge;
    container.remove();
  }
}

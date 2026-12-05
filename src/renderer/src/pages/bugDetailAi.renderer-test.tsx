import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { AiTriageTarget, BugDetails, SettingsData } from '../../../shared/types';
import { ToastProvider } from '../components/shared/ToastContext';
import { BugDetailsView } from './BugDetailPage';

export async function verifyConfirmationFocus(target: AiTriageTarget, passed: string[]): Promise<void> {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const originalBridge = window.bugPocket;
  const bug = {
    id: 1, title: 'Capture report', entry_type: 'Bug', note: 'Observed issue', issue_id: '', issue_url: '',
    steps_to_reproduce: '', expected_result: '', actual_result: '', attachments: [], status: 'Draft', severity: 'Medium',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z'
  } as unknown as BugDetails;
  const settings = {
    aiTriageEnabled: false, currentWorkspaceCanWrite: true, currentWorkspaceId: target.workspaceId, applications: [], modules: [],
    severities: [], entryTypes: [], environments: [], devices: [], browsers: [], userRoles: [],
    issuePlatforms: [], reportTemplates: []
  } as unknown as SettingsData;
  let targetRead = Promise.resolve(target);
  let sent = 0;
  window.bugPocket = {
    ...originalBridge, onToast: () => () => {}, onScreenshotCaptured: () => () => {},
    setDetailsDirty: async () => {}, getBug: async () => bug, getSettings: async () => settings,
    getAiTriageTarget: () => targetRead,
    triageBug: async () => { sent++; return { status: 'completed', value: '{"title":"Generated report"}' }; },
    updateBug: async (_id, input) => ({ ...bug, ...input, reported: Number(input.reported) })
  };
  function button(label: string) {
    const found = Array.from(document.querySelectorAll('button')).find(item => item.textContent?.trim() === label);
    if (!found) throw new Error('Missing button ' + label);
    return found;
  }
  async function dismiss(label: string, mode: 'Escape' | 'Cancel') {
    let finishPreflight!: (result: AiTriageTarget) => void;
    targetRead = new Promise(resolve => { finishPreflight = resolve; });
    const opener = button(label);
    if (opener.disabled) throw new Error('Opener must be available before preflight');
    opener.focus();
    await act(async () => opener.click());
    if (!opener.disabled) throw new Error('Expected disabled opener during preflight');
    await act(async () => finishPreflight(target));
    if (document.activeElement !== button('Cancel')) throw new Error('Expected initial focus on Cancel');
    await act(async () => {
      if (mode === 'Cancel') button('Cancel').click();
      else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    if (document.querySelector('[role="dialog"]') || document.activeElement !== opener) {
      throw new Error(label + ' did not recover focus after ' + mode);
    }
    passed.push(label + ' recovers focus after asynchronous preflight and ' + mode);
  }
  try {
    await act(async () => root.render(<ToastProvider><BugDetailsView bugId={1} settings={settings} onBack={() => {}} /></ToastProvider>));
    await dismiss('AI Triage', 'Escape');
    await dismiss('AI Triage', 'Cancel');
    await act(async () => button('AI Triage').click());
    await act(async () => button('Send text only').click());
    await act(async () => button('Refine AI Draft').click());
    const correction = container.querySelector<HTMLTextAreaElement>('.ai-refinement-box textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(correction, 'Clarify the steps');
      correction.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await dismiss('Submit Correction', 'Escape');
    await dismiss('Submit Correction', 'Cancel');
    if (sent !== 1) throw new Error('Dismissed confirmation dispatched a request');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    window.bugPocket = originalBridge;
  }
}

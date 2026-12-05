import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { AiRequestResult } from '../../../shared/aiRequest';
import type { AiTriageTarget, Attachment, BugDetails, SettingsData } from '../../../shared/types';
import { ToastProvider } from '../components/shared/ToastContext';
import { BugDetailsView } from './BugDetailPage';

export async function verifyConfirmationFocus(target: AiTriageTarget, screenshot: Attachment, preview: string, passed: string[]): Promise<void> {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const originalBridge = window.bugPocket;
  const bug = {
    id: 1, title: 'Capture report', entry_type: 'Bug', note: 'Observed issue', issue_id: '', issue_url: '',
    steps_to_reproduce: '', expected_result: '', actual_result: '', attachments: [screenshot], status: 'Draft', severity: 'Medium',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z'
  } as unknown as BugDetails;
  const settings = {
    aiTriageEnabled: false, currentWorkspaceCanWrite: true, currentWorkspaceId: target.workspaceId, applications: [], modules: [],
    severities: [], entryTypes: [], environments: [], devices: [], browsers: [], userRoles: [],
    issuePlatforms: [], reportTemplates: []
  } as unknown as SettingsData;
  let targetRead = Promise.resolve(target);
  const pending: Array<(value: AiRequestResult<string>) => void> = [];
  window.bugPocket = {
    ...originalBridge, onToast: () => () => {}, onScreenshotCaptured: () => () => {},
    setDetailsDirty: async () => {}, getBug: async () => bug, getSettings: async () => settings,
    getAiTriageTarget: () => targetRead, getAttachmentPreview: async id => id === screenshot.id ? preview : '',
    triageBug: async () => new Promise(resolve => pending.push(resolve)),
    updateBug: async (_id, input) => ({ ...bug, ...input, ai_triaged: Number(!!input.ai_triaged), reported: Number(input.reported) })
  };
  function button(label: string) {
    const found = Array.from(document.querySelectorAll('button')).find(item => item.textContent?.trim() === label);
    if (!found) throw new Error('Missing button ' + label);
    return found;
  }
  function check(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
  }
  const originalInterval = window.setInterval;
  const originalNow = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = 0;
  let tick: (() => void) | undefined;
  window.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (typeof handler === 'function' && delay === 1000) {
      tick = () => handler(...args);
      return 0;
    }
    return originalInterval(handler, delay, ...args);
  }) as typeof window.setInterval;
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  async function dismiss(label: string, mode: 'Escape' | 'Cancel') {
    let finishPreflight!: (result: AiTriageTarget) => void;
    targetRead = new Promise(resolve => { finishPreflight = resolve; });
    const opener = button(label);
    const pageHeight = document.documentElement.scrollHeight;
    if (opener.disabled) throw new Error('Opener must be available before preflight');
    opener.focus();
    await act(async () => opener.click());
    if (!opener.disabled) throw new Error('Expected disabled opener during preflight');
    await act(async () => finishPreflight(target));
    if (document.activeElement !== button('Cancel')) throw new Error('Expected initial focus on Cancel');
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const row = checkbox.labels?.[0];
    check(row?.control === checkbox && row?.textContent === 'Also send the first screenshot', label + ' screenshot label');
    const thumb = row.querySelector('img');
    check(thumb?.src === preview && !dialog.textContent?.includes(screenshot.content_hash!), label + ' uses the local thumbnail');
    check(thumb.offsetWidth === 64 && thumb.offsetHeight === 40 && checkbox.offsetWidth === 16, label + ' thumbnail and checkbox sizes');
    check(checkbox.getBoundingClientRect().right < thumb.getBoundingClientRect().left, label + ' checkbox precedes thumbnail');
    check(dialog.clientHeight >= dialog.scrollHeight && document.documentElement.scrollHeight === pageHeight, label + ' opens without new scrolling');
    const models = dialog.querySelector('.ai-send-destination p:nth-child(2)')!;
    const modelRange = document.createRange();
    modelRange.selectNodeContents(models);
    check(new Set(Array.from(modelRange.getClientRects(), rect => Math.round(rect.bottom))).size === 1, 'Model and fallbacks fit on one line');
    const initialBorder = getComputedStyle(row).borderColor;
    await act(async () => row.click());
    check(checkbox.checked && !button('Send with screenshot').disabled && getComputedStyle(row).borderColor !== initialBorder, label + ' selects the row');
    await act(async () => row.click());
    check(!checkbox.checked && !button('Send text only').disabled, label + ' returns to text only');
    const summary = dialog.querySelector('summary')!;
    button('Send text only').focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    check(document.activeElement === summary, 'Tab wraps to Details');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    check(document.activeElement === button('Send text only'), 'Shift+Tab wraps back from Details');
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
    const live = container.querySelector('.ai-triage-panel [role="status"][aria-live="polite"]');
    check(live, 'AI status must be mounted before dispatch');
    await act(async () => button('AI Triage').click());
    await act(async () => button('Send text only').click());
    const timer = container.querySelector('[role="timer"][aria-live="off"]');
    check(timer?.textContent === '0s elapsed' && live.textContent === 'AI triage started.', 'Triage starts with progress and a separate announcement');
    const editor = container.querySelector<HTMLElement>('textarea.report-preview')!;
    editor.focus();
    now = 3200;
    await act(async () => tick?.());
    check(String(timer.textContent) === '3s elapsed' && live.textContent === 'AI triage started.', 'Elapsed time advances without changing the announcement');
    await act(async () => pending[0]({ status: 'completed', value: '{"title":"Generated report"}' }));
    check(String(live.textContent) === 'AI triage finished.' && !timer.isConnected && document.activeElement === editor, 'Completion clears progress and preserves editor focus');
    passed.push('AI triage shows elapsed seconds and announces completion without moving focus');
    await act(async () => button('Refine AI Draft').click());
    const correction = container.querySelector<HTMLTextAreaElement>('.ai-refinement-box textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(correction, 'Clarify the steps');
      correction.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await dismiss('Submit Correction', 'Escape');
    await dismiss('Submit Correction', 'Cancel');
    if (pending.length !== 1) throw new Error('Dismissed confirmation dispatched a request');
    await act(async () => button('Submit Correction').click());
    await act(async () => button('Send text only').click());
    check(String(live.textContent) === 'AI refinement started.' && !button('Cancel AI').disabled, 'Refinement exposes progress and Cancel');
    await act(async () => button('Cancel AI').click());
    check(String(live.textContent) === 'AI request cancelled.' && !container.querySelector('[role="timer"]'), 'Cancellation clears progress');
    await act(async () => button('Submit Correction').click());
    await act(async () => button('Send text only').click());
    await act(async () => pending[1]({ status: 'completed', value: '{"title":"stale"}' }));
    check(String(live.textContent) === 'AI refinement started.', 'An older completion cannot clear newer progress');
    editor.focus();
    await act(async () => pending[2]({ status: 'failed', message: '{"code":"AI_SERVER"}' }));
    check(String(live.textContent) === 'AI refinement failed.' && !container.querySelector('[role="timer"]') && document.activeElement === editor, 'Failure clears progress and preserves focus');
    passed.push('AI refinement reports start, cancellation and failure, ignoring stale results');
    bug.ai_triaged = 1;
    await act(async () => root.render(<ToastProvider><BugDetailsView key="reopened" bugId={1} settings={settings} onBack={() => {}} /></ToastProvider>));
    check(!button('Refine AI Draft').disabled, 'A reopened triaged report offers refinement without a repeat send');
    passed.push('Reopening a triaged report restores the refinement control');
  } finally {
    window.setInterval = originalInterval;
    if (originalNow) Object.defineProperty(performance, 'now', originalNow);
    else Reflect.deleteProperty(performance, 'now');
    await act(async () => root.unmount());
    container.remove();
    window.bugPocket = originalBridge;
  }
}

import { screenshotLabel } from '../../../shared/attachmentNames';
import React, { act } from 'react';
import { installFakeClock } from '../utils/fakeClock.renderer-test';
import { createRoot } from 'react-dom/client';
import type { AiRequestResult } from '../../../shared/aiRequest';
import type { AiTriageTarget, Attachment, BugDetails, SettingsData } from '../../../shared/types';
import { ToastProvider } from '../components/shared/ToastContext';
import { BugDetailsView } from './BugDetailPage';

declare global {
  interface Window { pressModalTestKey(key: 'Tab' | 'Escape', shift?: boolean): Promise<void> }
}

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
  let backNavigations = 0;
  const onBack = () => { backNavigations++; };
  let targetRead = Promise.resolve(target);
  const copies: string[] = [];
  const dispatched: string[] = [];
  const pending: Array<(value: AiRequestResult<string>) => void> = [];
  window.bugPocket = {
    ...originalBridge, copyText: async text => { copies.push(text); }, onToast: () => () => {}, onScreenshotCaptured: () => () => {},
    setDetailsDirty: async () => {}, getBug: async () => bug, getSettings: async () => settings,
    getAiTriageTarget: () => targetRead, getAttachmentPreview: async id => id === screenshot.id ? preview : '',
    triageBug: async (_payload, id) => { dispatched.push(id); return new Promise(resolve => pending.push(resolve)); },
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
  let clock: ReturnType<typeof installFakeClock> | undefined;
  const aborted: string[] = [];
  window.bugPocket.cancelAiRequest = async id => { aborted.push(id); };
  function checkRestoreDialog(title: string) {
    const dialog = document.querySelector<HTMLDialogElement>('.confirm-dialog:modal')!;
    const heading = dialog.querySelector('h2')!;
    const [body, hint] = dialog.querySelectorAll('p');
    check(heading.textContent === title, 'Restore identifies the correct snapshot');
    check(body.textContent === "Only Bug Note is replaced. Steps to Reproduce, Expected Result and Actual Result stay as they are. The current Bug Note can't be recovered afterwards.",
      'Restore explains exactly what changes and what cannot be recovered');
    check(hint?.textContent === 'To undo everything AI changed, use Revert AI changes instead.' &&
      getComputedStyle(hint).color !== getComputedStyle(body).color, 'Full revert is a secondary option');
    const description = document.getElementById(dialog.getAttribute('aria-describedby')!)!;
    check(description.contains(body) && description.contains(hint), 'Both lines describe the dialog');
    check(dialog.querySelector('.confirm-submit')?.textContent === 'Restore Bug Note', 'Restore button names the field');
    check(document.activeElement === button('Cancel'), 'Restore focuses Cancel first');
    const icon = dialog.querySelector('.confirm-icon')!;
    check(Math.abs(icon.getBoundingClientRect().top - heading.getBoundingClientRect().top) < 1,
      'Warning icon aligns with the first line of the title');
  }
  async function enterCorrection() {
    await act(async () => button('Refine AI Draft').click());
    const correction = container.querySelector<HTMLTextAreaElement>('.ai-refinement-box textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(correction, 'Clarify the steps');
      correction.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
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
    check(dialog.matches('dialog:modal') && dialog.getAttribute('aria-modal') === 'true', 'Native modal dialog is open');
    check(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent?.startsWith('Confirm AI'), 'Dialog has a visible accessible name');
    const description = dialog.getAttribute('aria-describedby')!.split(/\s+/)
      .map(id => document.getElementById(id)?.textContent);
    check(description.length === 2 && description[0] === 'Sends to: Gemini (Google)' &&
      description[1] === `Model: ${target.model} · Fallbacks: ${target.fallbackModels.join(', ')}`,
      'Accessible description contains only the destination, model and ordered fallbacks');
    check(container.inert, 'Report and navigation are inert while confirmation is open');
    opener.focus();
    check(document.activeElement === button('Cancel'), 'Inert opener cannot take focus');
    const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const row = checkbox.labels?.[0];
    check(row?.control === checkbox && document.getElementById(checkbox.getAttribute('aria-labelledby')!)?.textContent === `Also send this screenshot ${screenshotLabel(screenshot)}`, label + ' screenshot label');
    const thumb = row.querySelector('img');
    check(thumb?.src === preview && thumb.alt === screenshotLabel(screenshot) && !dialog.textContent?.includes(screenshot.content_hash!), label + ' uses the local thumbnail');
    const caption = document.getElementById(checkbox.getAttribute('aria-labelledby')!)!;
    const hint = document.getElementById(checkbox.getAttribute('aria-describedby')!)!;
    const box = checkbox.getBoundingClientRect();
    const text = caption.getBoundingClientRect();
    const image = thumb.getBoundingClientRect();
    check(box.width === 20 && box.height === 20 && image.width >= 150 && image.height === 100, label + ' screenshot control sizes');
    check(box.right <= text.left && text.right < image.left, label + ' checkbox, caption and image are ordered horizontally');
    const thumbStyle = getComputedStyle(thumb);
    // Chromium snaps a CSS pixel to a whole physical pixel at fractional display scales.
    const border = parseFloat(thumbStyle.borderLeftWidth);
    check(getComputedStyle(row).gap === '12px' && getComputedStyle(row).textAlign === 'left' &&
      border > 0 && Math.abs(border - 1) * devicePixelRatio < 1 && thumbStyle.objectFit === 'contain',
      label + ' option gap, alignment and thumbnail border');
    check(Math.abs((box.top + box.bottom - text.top - text.bottom) / 2) <= 4, label + ' checkbox and label are vertically centred');
    check(getComputedStyle(caption).fontWeight === '500' && getComputedStyle(hint).fontWeight === '400' &&
          getComputedStyle(caption).color !== getComputedStyle(hint).color && row.contains(hint) && hint.getBoundingClientRect().top >= text.bottom,
      label + ' distinguishes the checkbox label from its timing hint');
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
    const cancel = button('Cancel');
    const send = button('Send text only');
    cancel.focus();
    for (const expected of [send, summary, checkbox, thumb, cancel]) {
      await window.pressModalTestKey('Tab');
      check(document.activeElement === expected, 'Tab cycles through every enabled dialog control');
    }
    for (const expected of [thumb, checkbox, summary, send, cancel]) {
      await window.pressModalTestKey('Tab', true);
      check(document.activeElement === expected, 'Shift+Tab cycles in reverse');
    }
    await act(async () => {
      if (mode === 'Cancel') button('Cancel').click();
      else await window.pressModalTestKey('Escape');
    });
    if (container.inert || document.querySelector('[role="dialog"]') || document.activeElement !== opener) {
      throw new Error(label + ' did not recover focus after ' + mode);
    }
    check(backNavigations === 0, 'Dismissing the dialog keeps the report open');
    passed.push(label + ' recovers focus after asynchronous preflight and ' + mode);
  }
  try {
    await act(async () => root.render(<ToastProvider><BugDetailsView bugId={1} settings={settings} onBack={onBack} /></ToastProvider>));
    await dismiss('AI Triage', 'Escape');
    await dismiss('AI Triage', 'Cancel');
    const live = container.querySelector('.ai-triage-panel [role="status"][aria-live="polite"]');
    check(live, 'AI status must be mounted before dispatch');
    const triageOpener = button('AI Triage');
    clock = installFakeClock();
    await act(async () => triageOpener.click());
    await act(async () => button('Send text only').click());
    const fields = Array.from(container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.ai-draft-field'));
    const progress = container.querySelector('[role="progressbar"]');
    const hint = container.querySelector('.ai-progress-hint');
    check(button('Triaging…').disabled && document.activeElement === button('Cancel') &&
      progress && !progress.hasAttribute('aria-valuenow') && !container.querySelector('[role="timer"]') &&
      live.textContent === 'AI triage started.', 'Busy button, indeterminate progress, focus on Cancel and polite start');
    check(fields.length === 5 && fields.every(f => f.readOnly) &&
      !container.querySelector<HTMLTextAreaElement>('.detail-narrative-panel label:last-child textarea')?.readOnly, 'Only the five AI fields are locked');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const animation of [getComputedStyle(progress, '::after'), getComputedStyle(fields[0]), getComputedStyle(container.querySelector('.ai-request-spinner')!)]) {
      check((animation.animationName === 'none') === reduced, 'Progress motion must respect system preferences');
    }
    const editor = container.querySelector<HTMLElement>('textarea.report-preview')!;
    editor.focus();
    await clock.advance(9999);
    check(!hint?.textContent, 'No premature delay message');
    await clock.advance(1);
    check(String(hint?.textContent) === 'Still working. Triage with a screenshot can take up to a minute.', 'Show the delay message at ten seconds');
    await act(async () => pending[0]({ status: 'completed', value: '{"title":"Generated report","bugNote":"Generated note","stepsToReproduce":"First step","expectedResult":"First expected","actualResult":"First actual"}' }));
    check(String(live.textContent) === 'AI triage finished.' && !progress.isConnected && fields.every(f => !f.readOnly) && document.activeElement === editor, 'Completion clears progress and preserves editor focus');
    passed.push('AI triage locks only owned fields, displays progress and the 10s hint, and unlocks on completion');
    clock.restore();
    clock = undefined;
    await enterCorrection();
    await dismiss('Submit Correction', 'Escape');
    await dismiss('Submit Correction', 'Cancel');
    if (pending.length !== 1) throw new Error('Dismissed confirmation dispatched a request');
    const refinementOpener = button('Submit Correction');
    await act(async () => refinementOpener.click());
    await act(async () => button('Send text only').click());
    check(button('Triaging…').disabled && document.activeElement === button('Cancel'), 'Refinement focuses the actionable Cancel control');
    check(String(live.textContent) === 'AI refinement started.' && !button('Cancel').disabled, 'Refinement exposes progress and Cancel');
    await act(async () => button('Cancel').click());
    check(String(live.textContent) === 'AI request cancelled.' && aborted.at(-1) === dispatched[1] && !!dispatched[1] && !container.querySelector('[role="progressbar"]') && fields.every(f => !f.readOnly), 'Cancellation aborts the request and unlocks the editor');
    await act(async () => button('Submit Correction').click());
    await act(async () => button('Send text only').click());
    await act(async () => pending[1]({ status: 'completed', value: '{"title":"stale"}' }));
    check(String(live.textContent) === 'AI refinement started.', 'An older completion cannot clear newer progress');
    editor.focus();
    const before = fields.map(f => f.value);
    await act(async () => pending[2]({ status: 'failed', message: '{"code":"AI_SERVER"}' }));
    check(String(live.textContent) === 'AI refinement failed.' && !container.querySelector('[role="timer"]') && document.activeElement === editor, 'Failure clears progress and preserves focus');
    check(fields.every((f, i) => !f.readOnly && f.value === before[i]) && container.querySelector('.toast.error'), 'Failure preserves fields, unlocks and shows the error');
    passed.push('AI refinement reports start, cancellation and failure, ignoring stale results');
    const legacyNotice = 'This report was triaged before Bug Pocket kept originals.';
    const original = container.querySelector<HTMLDetailsElement>('.ai-original')!;
    check(original.querySelector('summary')?.textContent === 'Original note (before AI)' &&
      !original.textContent?.includes(legacyNotice), 'A first triage identifies the tester’s original note');
    check(!original.open && original.querySelector('p')?.textContent === bug.note && !!original.querySelector('time')?.dateTime,
      'The original note is timestamped and collapsed by default');
    await act(async () => original.querySelector('summary')!.click());
    await act(async () => button('Copy').click());
    check(copies.at(-1) === bug.note, 'Copy returns the original note');
    await act(async () => button('Copy report').click());
    check(!copies.at(-1)?.includes(bug.note) && copies.at(-1)?.includes('Generated note'), 'Report copy excludes the original');
    const afterFirst = fields.map(field => field.value);
    await act(async () => button('Submit Correction').click());
    await act(async () => button('Send text only').click());
    const refined = { title: 'Refined', bugNote: 'Refined note', stepsToReproduce: 'Check delivery', expectedResult: 'Discount applied', actualResult: 'Full price' };
    await act(async () => pending[3]({ status: 'completed', value: JSON.stringify(refined) }));
    check(fields.every((field, i) => field.value !== afterFirst[i]), 'Refinement updates all five fields');
    check(original.querySelector('p')?.textContent === bug.note, 'Second triage keeps first snapshot');
    await act(async () => button('Undo').click());
    check(fields.every((field, i) => field.value === afterFirst[i]) && !button('Refine AI Draft').disabled,
      'Undo restores the run, including all five fields and the previous triage state');
    await act(async () => button('Restore original').click());
    checkRestoreDialog('Restore your original Bug Note?');
    await act(async () => button('Cancel').click());
    check(fields[1].value === afterFirst[1], 'Cancelling note restoration is safe');
    await act(async () => button('Restore original').click());
    await act(async () => document.querySelector<HTMLButtonElement>('.confirm-submit')!.click());
    check(fields.every((f, i) => f.value === (i === 1 ? bug.note : afterFirst[i])), 'Restore changes only Bug Note');
    await act(async () => button('Revert AI changes').click());
    check(document.activeElement === button('Cancel'), 'Revert requests confirmation');
    await act(async () => document.querySelector<HTMLButtonElement>('.confirm-submit')!.click());
    check(JSON.stringify(fields.map(f => f.value)) === JSON.stringify([bug.title, bug.note, '', '', '']) &&
      !button('AI Triage').disabled, 'Revert restores the whole snapshot, including empty fields and original status');
    passed.push('Original note copy and restore, per-run Undo, full revert and immutable first snapshot');
    bug.ai_triaged = 1;
    await act(async () => root.render(<ToastProvider><BugDetailsView key="reopened" bugId={1} settings={settings} onBack={onBack} /></ToastProvider>));
    check(!button('Refine AI Draft').disabled, 'A reopened triaged report offers refinement without a repeat send');
    passed.push('Reopening a triaged report restores the refinement control');
    check(!container.querySelector('.ai-original'), 'A previously triaged report has no snapshot until it changes');
    await enterCorrection();
    await act(async () => button('Submit Correction').click());
    await act(async () => button('Send text only').click());
    await act(async () => pending.at(-1)!({ status: 'completed', value: JSON.stringify(refined) }));
    const legacy = container.querySelector<HTMLDetailsElement>('.ai-original')!;
    check(!legacy.open && legacy.querySelector('summary')?.textContent === 'Before the latest AI change',
      'The first refinement of an older AI draft labels the stored snapshot accurately');
    await act(async () => legacy.querySelector('summary')!.click());
    check(legacy.textContent?.includes(legacyNotice) && legacy.querySelector('p')?.textContent === bug.note,
      'The legacy notice explains why the saved text may already be AI-written');
    await act(async () => button('Restore saved note').click());
    checkRestoreDialog('Restore the earlier Bug Note?');
    await act(async () => document.querySelector<HTMLButtonElement>('.confirm-submit')!.click());
    const legacyFields = container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.ai-draft-field');
    check(legacyFields[1].value === bug.note && legacyFields[0].value === refined.title, 'Legacy restore changes the note only');
    await act(async () => button('Revert AI changes').click());
    await act(async () => document.querySelector<HTMLButtonElement>('.confirm-submit')!.click());
    check(String(legacyFields[0].value) === bug.title && !button('Refine AI Draft').disabled,
      'Reverting a legacy snapshot keeps the previous triage state');
    passed.push('Snapshot labels distinguish tester originals from reports triaged before migration');
  } finally {
    clock?.restore();
    await act(async () => root.unmount());
    container.remove();
    window.bugPocket = originalBridge;
  }
}

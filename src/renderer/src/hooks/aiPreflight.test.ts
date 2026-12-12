import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import compiler from 'typescript';
import { messages } from '../../../shared/userErrors';
import { abortable, type AiRequestResult } from '../../../shared/aiRequest';
import { AiPublicError, getAiErrorMessage, parseAiErrorCode, serializeAiError } from '../../../shared/aiError';
import { sameAiTriageTarget } from '../../../shared/aiTriageTarget';
import type { AiTriageApproval, AiTriageTarget, Attachment, BugDetails, SettingsData } from '../../../shared/types';
import { AiReadinessMonitor, aiConfigurationReady } from '../utils/aiReadiness';
import { AI_FIELDS, LatestAiRequest, aiPatch, mergeAiPatch, originalFields } from '../utils/aiDraft';
import { parseErrorForUI } from '../utils/errors';
import { getEntryDisplay } from '../utils/display';
import type { useAiTriage } from './useAiTriage';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function settle() { for (let index = 0; index < 20; index++) await Promise.resolve(); }

const configuredTarget: AiTriageTarget = {
  provider: 'Gemini',
  endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  model: 'test-model',
  fallbackModels: [],
  workspaceId: 'A'
};
const firstScreenshot = {
  id: 41, bug_id: 1, content_hash: 'a'.repeat(64), file_extension: 'png'
} as Attachment;
const nextScreenshot = { ...firstScreenshot, id: 42, content_hash: 'b'.repeat(64) };

// Exact production function selected by the TypeScript AST. State, refs, effects
// and bridge methods are inert adapters. This is neither a React mount nor IPC;
// actual pure readiness, request ownership, abort and merge modules execute.
function hookFactory(dependencies: Record<string, unknown>): typeof useAiTriage {
  const filename = resolve(__dirname, 'useAiTriage.ts');
  const source = readFileSync(filename, 'utf8');
  const parsed = compiler.createSourceFile(filename, source, compiler.ScriptTarget.ES2022, true);
  const matches = parsed.statements.filter(statement => compiler.isFunctionDeclaration(statement) && statement.name?.text === 'useAiTriage');
  assert.equal(matches.length, 1, 'select the unique production hook declaration');
  const selected = source.slice(matches[0].pos, matches[0].end);
  const compiled = compiler.transpileModule(selected, {
    compilerOptions: { target: compiler.ScriptTarget.ES2022, module: compiler.ModuleKind.CommonJS }, fileName: filename
  }).outputText;
  const exports: Record<string, unknown> = {};
  runInNewContext(compiled, { exports, Error, AbortController, console, ...dependencies }, { filename, timeout: 2_000 });
  return exports.useAiTriage as typeof useAiTriage;
}

function harness(options: { readOnly?: boolean } = {}) {
  const state: unknown[] = [], stateWrites: Array<{ slot: number; value: unknown }> = [];
  const effects: Array<() => void | (() => void)> = [], cleanups: Array<() => void> = [];
  const notifications = new Set<() => void>();
  let key: unknown = true, native: unknown = false;
  let configReads = 0, settingsReads = 0, dirty = 0, merges = 0;
  let readConfig: () => Promise<unknown> = async () => ({ hasApiKey: key });
  let readSettings: () => Promise<unknown> = async () => ({ aiTriageEnabled: native });
  let dispatch: () => Promise<AiRequestResult<string>> = async () => ({ status: 'completed', value: JSON.stringify({ title: 'AI title' }) });
  let target: AiTriageTarget | null = configuredTarget;
  const calls: Array<{ payload: Record<string, unknown>; requestId: string; approval: AiTriageApproval }> = [];
  const cancelled: string[] = [], toasts: string[] = [];
  let current = { id: 1, title: 'original', note: 'tester note', steps_to_reproduce: 'old steps', expected_result: 'expected', actual_result: 'actual', attachments: [] } as unknown as BugDetails;
  const bugRef = { current: current as BugDetails | null };
  const settings = { applications: [], modules: [], currentWorkspaceId: 'A', aiTriageEnabled: false, ollamaModelName: 'qwen3-vl:8b' } as unknown as SettingsData;
  const bridge = {
    getAiConfig: () => { configReads++; return readConfig(); },
    getSettings: () => { settingsReads++; return readSettings(); },
    getAiTriageTarget: async () => target,
    getBug: async () => current,
    onSettingsChanged: (callback: () => void) => { notifications.add(callback); return () => { notifications.delete(callback); }; },
    onAppShutdownStarted: () => () => {},
    onDetailsFlushRequest: () => () => {},
    cancelAiRequest: async (id: string) => { cancelled.push(id); },
    triageBug: async (payload: Record<string, unknown>, requestId: string, approval: AiTriageApproval) => {
      calls.push({ payload, requestId, approval });
      return dispatch();
    }
  };
  const useHook = hookFactory({
    useState: (initial: unknown) => {
      const slot = state.length;
      state.push(slot === 1 && options.readOnly ? { status: 'known', hasByokKey: true, nativeEnabled: false } : initial);
      return [state[slot], (value: unknown) => {
        state[slot] = typeof value === 'function' ? (value as (old: unknown) => unknown)(state[slot]) : value;
        stateWrites.push({ slot, value: state[slot] });
      }];
    },
    useRef: (value: unknown) => ({ current: value }),
    useEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
    window: { bugPocket: bridge },
    AiReadinessMonitor, aiConfigurationReady, abortable, AI_FIELDS, LatestAiRequest, aiPatch, mergeAiPatch, originalFields,
    messages, parseAiErrorCode, parseErrorForUI, getEntryDisplay, sameAiTriageTarget
  });
  const api = useHook({
    bug: current, bugRef, settings, developerReadOnly: options.readOnly ?? false,
    setBug: update => { merges++; current = (typeof update === 'function' ? update(current) : update)!; },
    markDirty: () => { dirty++; }, showToast: message => { toasts.push(message); }
  });
  for (const effect of effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); }
  return {
    api, state, stateWrites, calls, cancelled, toasts, bugRef,
    open: (note?: string) => api.requestAiConfirmation(note),
    send: (includeScreenshot = false) => api.confirmAiSend(includeScreenshot),
    confirmation: () => state.find(value => value && typeof value === 'object' && 'target' in value) as
      ReturnType<typeof useAiTriage>['aiConfirmation'],
    setTarget: (value: AiTriageTarget | null) => { target = value; },
    setWorkspace: (id: string) => { settings.currentWorkspaceId = id; },
    counts: () => ({ configReads, settingsReads, dirty, merges }),
    setConfiguration: (hasKey: unknown, enabled: unknown) => { key = hasKey; native = enabled; },
    setReaders: (config: () => Promise<unknown>, settingsReader: () => Promise<unknown>) => { readConfig = config; readSettings = settingsReader; },
    setDispatch: (value: () => Promise<AiRequestResult<string>>) => { dispatch = value; },
    edit: (patch: Partial<BugDetails>) => { current = { ...current, ...patch }; bugRef.current = current; },
    notify: () => { for (const notification of notifications) notification(); },
    unmount: () => { for (const cleanup of cleanups) cleanup(); },
    notificationCount: () => notifications.size
  };
}

test('stored keyless native enablement cannot open or send a confirmation', async () => {
  const h = harness(); await settle();
  h.setConfiguration(false, true);
  h.setTarget(null);
  await h.open(' refinement ');
  await h.send();
  assert.equal(h.confirmation(), undefined);
  assert.equal(h.calls.length, 0);
  assert.equal(h.counts().configReads, 2);
  assert.equal(h.counts().settingsReads, 2);
  assert.equal(h.counts().dirty, 0);
  h.unmount();
});

test('confirmation defaults to text-only even with a first screenshot', async () => {
  const h = harness(); await settle();
  h.edit({ attachments: [firstScreenshot, nextScreenshot] });
  await h.open();
  assert.equal(h.calls.length, 0, 'opening never dispatches');
  assert.equal(h.confirmation()?.target.endpoint, configuredTarget.endpoint);
  assert.equal(h.confirmation()?.attachment?.id, firstScreenshot.id);
  await h.send();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.note, 'tester note');
  assert.equal(Object.hasOwn(h.calls[0].payload, 'attachment_id'), false);
  assert.equal(h.calls[0].approval.attachment, undefined);
  h.unmount();
});

test('explicit screenshot opt-in participates in the existing triage request', async () => {
  const h = harness(); await settle();
  h.edit({ attachments: [firstScreenshot, nextScreenshot] });
  await h.open();
  await h.send(true);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.attachment_id, String(firstScreenshot.id));
  assert.equal(h.calls[0].approval.attachment?.id, firstScreenshot.id);
  assert.equal(h.calls[0].approval.attachment?.contentHash, firstScreenshot.content_hash);
  assert.equal(h.calls[0].approval.attachment?.fileExtension, firstScreenshot.file_extension);
  h.unmount();
});

test('cancelling confirmation sends nothing and invalidates its approval', async () => {
  const h = harness(); await settle();
  h.edit({ attachments: [firstScreenshot] });
  await h.open();
  h.api.cancelAiConfirmation();
  await h.send(true);
  assert.equal(h.calls.length, 0);
  assert.equal(h.confirmation(), undefined);
  h.unmount();
});

test('refinement needs its own confirmation and defaults to text-only', async () => {
  const h = harness(); await settle();
  h.edit({ attachments: [firstScreenshot] });
  await h.open('  check the reload step  ');
  assert.equal(h.calls.length, 0);
  assert.equal(h.confirmation()?.refinementNote.trim(), 'check the reload step');
  await h.send();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].payload.refinement_note, 'check the reload step');
  assert.equal(Object.hasOwn(h.calls[0].payload, 'attachment_id'), false);
  h.unmount();
});

for (const changed of ['destination', 'report text', 'first attachment', 'attachment bytes'] as const) {
  test(`changed ${changed} refreshes the confirmation and requires a new choice`, async () => {
    const h = harness(); await settle();
    h.edit({ attachments: [firstScreenshot] });
    await h.open();
    if (changed === 'destination') h.setTarget({ ...configuredTarget, endpoint: 'https://new.example.test/v1/chat/completions' });
    if (changed === 'report text') h.edit({ note: 'edited report note' });
    if (changed === 'first attachment') h.edit({ attachments: [nextScreenshot, firstScreenshot] });
    if (changed === 'attachment bytes') h.edit({ attachments: [{ ...firstScreenshot, content_hash: nextScreenshot.content_hash }] });
    await h.send(true);
    assert.equal(h.calls.length, 0);
    assert.equal(h.confirmation()?.refreshed, true);
    if (changed === 'destination') assert.equal(h.confirmation()?.target.endpoint, 'https://new.example.test/v1/chat/completions');
    if (changed === 'first attachment') assert.equal(h.confirmation()?.attachment?.id, nextScreenshot.id);
    if (changed === 'attachment bytes') assert.equal(h.confirmation()?.attachment?.content_hash, nextScreenshot.content_hash);
    await h.send();
    assert.equal(h.calls.length, 1);
    assert.equal(Object.hasOwn(h.calls[0].payload, 'attachment_id'), false);
    if (changed === 'report text') assert.equal(h.calls[0].payload.note, 'edited report note');
    h.unmount();
  });
}

test('workspace mismatch blocks an old approval before any dispatch', async () => {
  const h = harness(); await settle();
  h.edit({ attachments: [firstScreenshot] });
  await h.open();
  const nextWorkspace = { ...configuredTarget, workspaceId: 'B' };
  h.setTarget(nextWorkspace);
  await h.send(true);
  assert.equal(h.calls.length, 0);
  assert.equal(h.confirmation(), undefined);
  h.setWorkspace('B');
  h.edit({ id: 2, note: 'new workspace note', attachments: [] });
  await h.open(); await h.send();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].approval.target.workspaceId, 'B');
  assert.equal(h.calls[0].payload.note, 'new workspace note');
  assert.equal(Object.hasOwn(h.calls[0].payload, 'attachment_id'), false);
  h.unmount();
});

test('a main-boundary approval mismatch opens a fresh confirmation without merging', async () => {
  const h = harness(); await settle();
  await h.open('retain this correction');
  h.setDispatch(async () => {
    h.setTarget({ ...configuredTarget, endpoint: 'https://changed.example.test/v1/chat/completions' });
    return { status: 'failed', message: serializeAiError(new AiPublicError('AI_TRIAGE_CONFIRMATION_CHANGED')) };
  });
  await h.send();
  assert.equal(h.calls.length, 1);
  assert.equal(h.counts().dirty, 0);
  assert.equal(h.bugRef.current?.title, 'original');
  assert.equal(h.confirmation()?.refreshed, true);
  assert.equal(h.confirmation()?.target.endpoint, 'https://changed.example.test/v1/chat/completions');
  assert.equal(h.confirmation()?.refinementNote, 'retain this correction');
  h.unmount();
});

test('fresh key-clear/native-disable preflight denies stale mounted readiness without dispatch', async () => {
  const h = harness(); await settle();
  await h.open();
  h.setConfiguration(false, false);
  await h.send();
  assert.equal(h.calls.length, 0);
  assert.equal(h.state[0], 'idle');
  assert.equal(h.toasts.length, 1);
  assert.equal(h.counts().merges, 0);
  h.unmount();
});

test('fresh provider key presence remains eligible when native is disabled', async () => {
  const h = harness(); await settle();
  h.setConfiguration(true, false);
  await h.open();
  await h.send();
  assert.equal(h.calls.length, 1, 'the renderer delegates authoritative BYOK-first routing to main');
  h.unmount();
});

for (const source of ['config rejection', 'settings rejection', 'malformed key', 'malformed native'] as const) {
  test(`preflight fails closed on ${source} without a result merge`, async () => {
    const h = harness(); await settle();
    await h.open();
    h.setReaders(
      async () => { if (source === 'config rejection') throw new Error('synthetic failure'); return source === 'malformed key' ? {} : { hasApiKey: false }; },
      async () => { if (source === 'settings rejection') throw new Error('synthetic failure'); return source === 'malformed native' ? { aiTriageEnabled: 'true' } : { aiTriageEnabled: true }; }
    );
    await h.send();
    assert.equal(h.calls.length, 0);
    assert.equal(h.counts().merges, 0);
    assert.equal(h.state[0], 'idle');
    assert.equal(h.toasts.length, 1);
    h.unmount();
  });
}

test('settings notification overlapping preflight invalidates its older configuration', async () => {
  const h = harness(); await settle();
  await h.open();
  const older = deferred<unknown>(); let reads = 0;
  h.setReaders(() => ++reads === 1 ? older.promise : Promise.resolve({ hasApiKey: false }), async () => ({ aiTriageEnabled: true }));
  const pending = h.send();
  h.notify(); await settle();
  older.resolve({ hasApiKey: true });
  await pending;
  assert.equal(h.calls.length, 0, 'a newer eligible configuration still cannot authorize an older preflight');
  assert.equal(h.counts().merges, 0);
  assert.equal(h.state[0], 'idle');
  h.unmount();
});

test('cancellation during confirmation preflight is not revived by a late read', async () => {
  const h = harness(); await settle();
  await h.open();
  const pendingConfig = deferred<unknown>();
  h.setReaders(() => pendingConfig.promise, async () => ({ aiTriageEnabled: true }));
  const pending = h.send();
  h.api.cancelAiConfirmation();
  h.setReaders(async () => ({ hasApiKey: false }), async () => ({ aiTriageEnabled: true }));
  h.notify(); await settle();
  pendingConfig.resolve({ hasApiKey: true }); await pending;
  assert.equal(h.calls.length, 0);
  assert.equal(h.state[0], 'idle');
  assert.equal(h.toasts.length, 0);
  h.unmount();
});

test('unmount cancels preflight, unsubscribes notifications and ignores late publication', async () => {
  const h = harness(); await settle();
  await h.open();
  const pendingConfig = deferred<unknown>();
  h.setReaders(() => pendingConfig.promise, async () => ({ aiTriageEnabled: true }));
  const pending = h.send();
  h.unmount();
  const writes = h.stateWrites.length;
  pendingConfig.resolve({ hasApiKey: true }); await pending; await settle();
  assert.equal(h.calls.length, 0);
  assert.equal(h.stateWrites.length, writes);
  assert.equal(h.notificationCount(), 0);
  assert.equal(h.toasts.length, 0);
});

test('superseding confirmation owns dispatch while an older preflight resolves late', async () => {
  const h = harness(); await settle();
  await h.open();
  const older = deferred<unknown>();
  h.setReaders(() => older.promise, async () => ({ aiTriageEnabled: true }));
  const first = h.send();
  h.api.cancelAiConfirmation();
  h.setReaders(async () => ({ hasApiKey: true }), async () => ({ aiTriageEnabled: true }));
  await h.open();
  await h.send();
  older.resolve({ hasApiKey: false }); await first;
  assert.equal(h.calls.length, 1);
  assert.equal(h.counts().merges, 1);
  h.unmount();
});

test('rapid duplicate approvals cannot dispatch or supersede an in-flight preflight', async () => {
  const h = harness(); await settle();
  await h.open();
  const pendingConfig = deferred<unknown>();
  h.setReaders(() => pendingConfig.promise, async () => ({ aiTriageEnabled: true }));
  const first = h.send();
  const before = h.counts();
  await h.send(true);
  assert.deepEqual(h.counts(), before);
  assert.equal(h.calls.length, 0);
  pendingConfig.resolve({ hasApiKey: true }); await first;
  assert.equal(h.calls.length, 1);
  h.unmount();
});

test('cancelled older preflight cannot release the newer inference busy guard', async () => {
  const h = harness(); await settle();
  await h.open();
  const older = deferred<unknown>(), inference = deferred<AiRequestResult<string>>();
  h.setReaders(() => older.promise, async () => ({ aiTriageEnabled: true }));
  const first = h.send();
  h.api.cancelAiConfirmation();
  h.setReaders(async () => ({ hasApiKey: true }), async () => ({ aiTriageEnabled: true }));
  h.setDispatch(() => inference.promise);
  await h.open();
  const second = h.send(); await settle();
  assert.equal(h.calls.length, 1);
  older.resolve({ hasApiKey: false }); await first;
  const before = h.counts();
  await h.open(); await h.send();
  assert.deepEqual(h.counts(), before);
  assert.equal(h.calls.length, 1);
  assert.equal(h.state[0], 'loading');
  inference.resolve({ status: 'completed', value: '{"title":"new request"}' }); await second;
  await h.open(); await h.send();
  assert.equal(h.calls.length, 2, 'the owning request releases its guard after completion');
  h.unmount();
});

test('read-only guard prevents reads and dispatch at click', async () => {
  const h = harness({ readOnly: true }); await settle();
  const before = h.counts();
  await h.open(); await h.send();
  assert.equal(h.api.aiTriageDisabled, true);
  assert.deepEqual(h.counts(), before);
  assert.equal(h.calls.length, 0);
  h.unmount();
});

test('readiness notifications update only configuration while inference stays loading', async () => {
  const h = harness(); await settle();
  const inference = deferred<AiRequestResult<string>>();
  h.setDispatch(() => inference.promise);
  await h.open();
  const pending = h.send(); await settle();
  assert.equal(h.calls.length, 1);
  assert.equal(h.state[0], 'loading');
  const statusWrites = h.stateWrites.filter(write => write.slot === 0).length;
  for (const configuration of [[false, false], [false, true], [true, true]]) {
    h.setConfiguration(...configuration as [boolean, boolean]); h.notify(); await settle();
    assert.equal(h.state[0], 'loading');
  }
  assert.equal(h.stateWrites.filter(write => write.slot === 0).length, statusWrites);
  h.api.cancelAi(); await pending;
  inference.resolve({ status: 'completed', value: '{"title":"late"}' }); await settle();
  assert.equal(h.state[0], 'idle');
  assert.equal(h.counts().merges, 0);
  h.unmount();
});

test('provider unavailable result remains a failure with no field merge', async () => {
  const h = harness(); await settle();
  h.setConfiguration(true, false);
  h.setDispatch(async () => ({ status: 'failed', message: serializeAiError(new AiPublicError('AI_PROVIDER_UNAVAILABLE')) }));
  await h.open(); await h.send();
  assert.equal(h.calls.length, 1);
  assert.equal(h.state[0], 'idle');
  assert.equal(h.counts().merges, 0);
  assert.equal(h.counts().dirty, 0);
  assert.equal(h.bugRef.current?.title, 'original');
  assert.deepEqual(h.toasts, [getAiErrorMessage('AI_PROVIDER_UNAVAILABLE')]);
  h.unmount();
});

test('deferred inference retains manual target and unrelated field edits through actual merge logic', async () => {
  const h = harness(); await settle();
  const inference = deferred<AiRequestResult<string>>();
  h.setDispatch(() => inference.promise);
  await h.open();
  const pending = h.send(); await settle();
  h.edit({ title: 'manual title', device: 'manual device' });
  h.api.noteUserEdit('title');
  inference.resolve({ status: 'completed', value: JSON.stringify({ title: 'AI replacement', bugNote: 'AI note' }) });
  await pending;
  assert.equal(h.bugRef.current?.title, 'manual title');
  assert.equal(h.bugRef.current?.device, 'manual device');
  assert.equal(h.bugRef.current?.note, 'AI note');
  assert.equal(h.bugRef.current?.ai_original?.title, 'manual title');
  assert.equal(h.bugRef.current?.ai_original?.note, 'tester note');
  assert.equal(h.counts().merges, 1);
  assert.equal(h.counts().dirty, 1);
  h.unmount();
});

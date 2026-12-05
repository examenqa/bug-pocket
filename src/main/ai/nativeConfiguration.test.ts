import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import compiler from 'typescript';
import { AiPublicError, parseAiErrorCode, serializeAiError } from '../../shared/aiError';
import { DEFAULT_OLLAMA_MODEL_NAME, normalizeOllamaModelName } from '../../shared/ollamaModel';
import { assertAiProviderAvailable, assertConfiguredAiTriageAvailable } from './providerAvailability';
import { GEMINI_BASE_URL } from '../../shared/features';
import { assertWorkspaceWriteAccess } from '../ipc/workspaceWriteAccess';
import { createTriageDispatchGuard } from './triageDispatchGuard';
import { createIpcArgumentValidators } from '../ipc/secureIpc';
import { AiRequestRegistry } from './aiRequestRegistry';
import { assertAiTriageApproval, getConfiguredAiTriageTarget } from './triageApproval';
import type { AiProvider, AiTriageApproval, AiTriageBugPayload, AiTriageTarget, BugDetails } from '../../shared/types';
import { buildRendererByokAiConfig, decryptStoredApiKey } from './byokConfigResponse';
import { callOpenAiCompatibleChatWithFallback } from './openAiCompatibleChat';

// These fixtures execute exact production AST spans with explicit fake native
// dependencies. They do not mount IPC, SQLite, safeStorage, React or Electron.
function parsed(relative: string) {
  const filename = resolve(__dirname, relative);
  const source = readFileSync(filename, 'utf8');
  return { source, filename, ast: compiler.createSourceFile(filename, source, compiler.ScriptTarget.ES2022, true) };
}

function evaluate(source: string, dependencies: Record<string, unknown>): Record<string, any> {
  const exports: Record<string, any> = {};
  const compiled = compiler.transpileModule(source, {
    compilerOptions: { target: compiler.ScriptTarget.ES2022, module: compiler.ModuleKind.CommonJS }
  }).outputText;
  runInNewContext(compiled, { exports, Error, JSON, ...dependencies }, { timeout: 2_000 });
  return exports;
}

function productionFunctions(names: string[], dependencies: Record<string, unknown>) {
  const { source, ast } = parsed('../index.ts');
  const nodes = ast.statements.filter(statement => compiler.isFunctionDeclaration(statement) && names.includes(statement.name?.text ?? ''));
  assert.equal(nodes.length, names.length);
  return evaluate(nodes.map(node => source.slice(node.pos, node.end)).join('\n') + '\n' + names.map(name => `exports.${name} = ${name};`).join('\n'), dependencies);
}

function settingsFixture(retained = 'retained:7b') {
  const { source, ast } = parsed('../database.ts');
  const database = ast.statements.find(statement => compiler.isClassDeclaration(statement) && statement.name?.text === 'BugPocketDatabase');
  assert.ok(database && compiler.isClassDeclaration(database));
  const method = database.members.find(member => compiler.isMethodDeclaration(member) && member.name.getText(ast) === 'updateAiTriageOptions');
  assert.ok(method);
  const { SettingsFixture } = evaluate(`class SettingsFixture { ${source.slice(method.pos, method.end)} }\nexports.SettingsFixture = SettingsFixture;`, { normalizeOllamaModelName });
  const state: Record<string, string> = {
    ai_triage_enabled: 'true', ollama_model_name: retained,
    byok_ai_provider: 'OpenRouter', byok_ai_base_url: 'https://synthetic.invalid/v1',
    byok_ai_model_id: 'byok:unchanged', byok_ai_custom_system_prompt: 'Retain prompt',
    byok_ai_api_keys_encrypted: '{"OpenRouter":"synthetic-ciphertext","OpenAI":"other-ciphertext"}'
  };
  let writes = 0;
  const instance = new SettingsFixture();
  Object.assign(instance, {
    localDb: { transaction: (work: () => void) => work },
    db: { transaction: () => { throw new Error('Settings must transact in local storage'); } },
    getOllamaModelName: () => state.ollama_model_name.trim() || DEFAULT_OLLAMA_MODEL_NAME,
    setSetting: (key: string, value: string) => { writes++; state[key] = value; }
  });
  return { state, update: (enabled: boolean, model: string) => instance.updateAiTriageOptions(enabled, model), writes: () => writes };
}

test('shared native model validation preserves execution grammar, trimming and blank default', () => {
  for (const model of ['qwen3-vl:8b', 'ALPHA_2.1:Q4-K_M', 'a', ':', '.', '-']) assert.equal(normalizeOllamaModelName(` ${model} `), model);
  for (const model of ['', '   ', '\t']) assert.equal(normalizeOllamaModelName(model), DEFAULT_OLLAMA_MODEL_NAME);
  for (const model of ['name with space', 'namespace/model', 'http://model', 'model\nname', 'model?', 'mødel']) {
    assert.throws(() => normalizeOllamaModelName(model), error => parseAiErrorCode(serializeAiError(error)) === 'AI_NATIVE_MODEL_INVALID');
  }
});

test('invalid native replacements reject before any setting mutation, including disable', () => {
  for (const enabled of [false, true]) {
    const fixture = settingsFixture();
    const before = { ...fixture.state };
    assert.throws(() => fixture.update(enabled, 'invalid/model'), error => parseAiErrorCode(serializeAiError(error)) === 'AI_NATIVE_MODEL_INVALID');
    assert.deepEqual(fixture.state, before);
    assert.equal(fixture.writes(), 0);
  }
});

test('native enablement retains the model unless replaced and leaves all BYOK settings and keys intact', () => {
  const fixture = settingsFixture();
  const byokBefore = Object.fromEntries(Object.entries(fixture.state).filter(([key]) => key.startsWith('byok_')));
  fixture.update(false, '');
  assert.equal(fixture.state.ollama_model_name, 'retained:7b');
  fixture.update(true, ' chosen:9b ');
  assert.equal(fixture.state.ollama_model_name, 'chosen:9b');
  fixture.update(false, '');
  assert.equal(fixture.state.ollama_model_name, 'chosen:9b');
  assert.deepEqual(Object.fromEntries(Object.entries(fixture.state).filter(([key]) => key.startsWith('byok_'))), byokBefore);
});

test('invalid legacy model can be disabled unchanged but cannot be enabled until validly replaced', () => {
  const fixture = settingsFixture('legacy invalid/model');
  const disabled = fixture.update(false, '');
  assert.equal(disabled.modelName, 'legacy invalid/model');
  assert.equal(fixture.state.ai_triage_enabled, 'false');
  assert.equal(fixture.state.ollama_model_name, 'legacy invalid/model');
  const before = { ...fixture.state };
  assert.throws(() => fixture.update(true, ''), error => parseAiErrorCode(serializeAiError(error)) === 'AI_NATIVE_MODEL_INVALID');
  assert.deepEqual(fixture.state, before);
  fixture.update(true, 'qwen3-vl:8b');
  assert.equal(fixture.state.ai_triage_enabled, 'true');
  assert.equal(fixture.state.ollama_model_name, 'qwen3-vl:8b');
});

test('native IPC arguments allow unchanged model sentinel and retain type/length boundaries', () => {
  const validate = createIpcArgumentValidators()['settings:updateAiTriageOptions'];
  validate([false, '']);
  validate([true, 'qwen3-vl:8b']);
  for (const args of [[true], [false, null], ['true', 'model'], [true, 'x'.repeat(501)], [false, '', 'extra']]) assert.throws(() => validate(args));
});

function dispatchFixture(hasKey: boolean, nativeEnabled: boolean, byokError?: Error) {
  const calls = { byok: 0, native: 0 };
  const api = productionFunctions(['triageBugWithConfiguredAi', 'normalizeOllamaTriageResult'], {
    AiPublicError, parseAiErrorCode, assertAiProviderAvailable,
    db: { getAiTriageEnabled: () => nativeEnabled, getOllamaModelName: () => 'retained:7b' },
    getByokAiConfig: () => ({ provider: 'Gemini', hasApiKey: hasKey }),
    triageBugWithByokAi: async () => { calls.byok++; if (byokError) throw byokError; return 'BYOK'; },
    resolveVerifiedTriageAttachmentPath: () => undefined,
    triageBugWithOllama: async () => { calls.native++; return { success: true, result: { bug_title: 'Native', refined_summary: 'Local' } }; }
  });
  return { calls, dispatch: () => api.triageBugWithConfiguredAi({ note: 'synthetic' }, new AbortController().signal) };
}

test('main routing sends only Gemini regardless of stored native enablement', async () => {
  for (const [key, native] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const fixture = dispatchFixture(key, native);
    if (key) await fixture.dispatch();
    else await assert.rejects(fixture.dispatch(), error =>
      parseAiErrorCode(serializeAiError(error)) === (native ? 'AI_PROVIDER_UNAVAILABLE' : 'AI_NOT_CONFIGURED'));
    assert.deepEqual(fixture.calls, { byok: key ? 1 : 0, native: 0 });
  }
});

test('stored revoked or undecryptable BYOK failures never switch to native', async () => {
  const config = buildRendererByokAiConfig({
    getByokAiProvider: () => 'Gemini', getEncryptedByokAiApiKeys: () => ({ Gemini: 'synthetic-ciphertext' }),
    getByokAiBaseUrl: () => GEMINI_BASE_URL, getByokAiModelId: () => 'synthetic', getByokAiCustomSystemPrompt: () => ''
  });
  assert.equal(config.hasApiKey, true);
  assert.equal(decryptStoredApiKey('synthetic-ciphertext', { isEncryptionAvailable: () => true, decryptString: () => { throw new Error('synthetic decrypt failure'); } }), '');
  for (const code of ['AI_AUTH', 'AI_KEY_NOT_CONFIGURED'] as const) {
    const fixture = dispatchFixture(config.hasApiKey, true, new AiPublicError(code));
    await assert.rejects(fixture.dispatch(), error => parseAiErrorCode(serializeAiError(error)) === code);
    assert.deepEqual(fixture.calls, { byok: 1, native: 0 });
  }
});

function authorizedHandler(workspace: string | null, canWrite: boolean, hasKey: boolean, byok: { provider?: AiProvider; modelId?: string } = {}) {
  const calls = { lifecycle: 0, permission: 0, barrier: 0, registry: 0, byok: 0, native: 0 };
  const routing = dispatchFixture(hasKey, true);
  const registry = new AiRequestRegistry();
  const attachment = { id: 10, content_hash: 'a'.repeat(64), file_extension: 'png' } as BugDetails['attachments'][number];
  const current = { workspace, hasKey, baseUrl: 'https://GENERATIVELANGUAGE.GOOGLEAPIS.COM/v1beta/openai///', modelId: byok.modelId ?? ' configured ',
    attachments: [attachment], reportExists: true };
  const provider = byok.provider ?? 'Gemini';
  const db = {
    getCurrentWorkspaceId: () => current.workspace,
    getWorkspacePermissions: () => ({ canWrite }),
    getByokAiProvider: () => provider,
    getEncryptedByokAiApiKeys: () => current.hasKey ? { [provider]: 'synthetic-ciphertext' } : {},
    getByokAiBaseUrl: () => current.baseUrl,
    getByokAiModelId: () => current.modelId,
    getByokAiCustomSystemPrompt: () => '',
    getAiTriageEnabled: () => true,
    getOllamaModelName: () => 'retained:7b',
    getBug: (id: number) => current.reportExists && id === 7 ? { id, attachments: current.attachments } as BugDetails : null
  };
  let beforeSend = (): void => {};
  const access = productionFunctions(['assertCurrentWorkspaceWriteAccess'], {
    db: { getCurrentWorkspaceId: db.getCurrentWorkspaceId, getWorkspacePermissions: () => { calls.permission++; return { canWrite }; } },
    assertWorkspaceWriteAccess
  });
  const { source, ast } = parsed('../index.ts');
  const handlers: string[] = [];
  const targetHandlers: string[] = [];
  function visit(node: compiler.Node): void {
    if (compiler.isCallExpression(node) && compiler.isPropertyAccessExpression(node.expression)
      && node.expression.expression.getText(ast) === 'secureIpc' && node.expression.name.text === 'handle'
      && compiler.isStringLiteral(node.arguments[0])) {
      const implementation = source.slice(node.arguments[1].pos, node.arguments[1].end);
      if (node.arguments[0].text === 'ai:triageBug') handlers.push(implementation);
      if (node.arguments[0].text === 'ai:getTriageTarget') targetHandlers.push(implementation);
    }
    compiler.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(handlers.length, 1);
  const { handler } = evaluate(`exports.handler = ${handlers[0]};`, {
    assertAppAcceptingMutations: () => { calls.lifecycle++; },
    assertCurrentWorkspaceWriteAccess: access.assertCurrentWorkspaceWriteAccess,
    createTriageDispatchGuard, assertAiTriageApproval, assertConfiguredAiTriageAvailable, shutdownInProgress: false, db,
    operationBarrier: { isInMaintenance: false, acquire: (work: () => unknown) => { calls.barrier++; return work(); } },
    aiRequests: { run: (sender: number, request: string, work: (signal: AbortSignal) => Promise<string>) => {
      calls.registry++;
      return registry.run(sender, request, work);
    } },
    triageBugWithConfiguredAi: (_bug: unknown, signal: AbortSignal, dispatchGuard: (signal: AbortSignal) => void) => {
      beforeSend();
      dispatchGuard(signal);
      return routing.dispatch();
    }
  });
  assert.equal(targetHandlers.length, 1);
  const { readTarget } = evaluate(`exports.readTarget = ${targetHandlers[0]};`, {
    db, assertConfiguredAiTriageAvailable, getConfiguredAiTriageTarget
  });
  // Keep a legacy approval available for testing forged/stale submissions to the main handler.
  const target = getConfiguredAiTriageTarget(db);
  assert.ok(target);
  return {
    calls, routeCalls: routing.calls, current, target, readTarget,
    beforeSend: (work: () => void) => { beforeSend = work; },
    invoke: (payload: AiTriageBugPayload = { id: 7, note: 'synthetic' }, approval: AiTriageApproval = { target }) =>
      Promise.resolve().then(() => handler({ sender: { id: 1 } }, payload, 'synthetic-request', approval))
  };
}

test('main triage denial makes zero registry, barrier, BYOK or native dispatches regardless of provider route', async () => {
  for (const hasKey of [false, true]) {
    const fixture = authorizedHandler('synthetic-workspace', false, hasKey);
    await assert.rejects(fixture.invoke(), /Unauthorized: Read-only access/);
    assert.deepEqual(fixture.calls, { lifecycle: 1, permission: 1, barrier: 0, registry: 0, byok: 0, native: 0 });
    assert.deepEqual(fixture.routeCalls, { byok: 0, native: 0 });
  }
});

test('main triage preserves writable custom-role and local/no-workspace behavior', async () => {
  for (const [workspace, canWrite] of [['synthetic-workspace', true], [null, false]] as const) {
    for (const hasKey of [false, true]) {
      const fixture = authorizedHandler(workspace, canWrite, hasKey);
      const outcome = await fixture.invoke();
      if (hasKey) assert.equal(outcome.status, 'completed');
      else {
        assert.equal(outcome.status, 'failed');
        assert.equal(parseAiErrorCode(outcome.message), 'AI_PROVIDER_UNAVAILABLE');
      }
      assert.equal(fixture.calls.lifecycle, 1);
      assert.equal(fixture.calls.permission, workspace ? 1 : 0);
      assert.equal(fixture.calls.registry, 1);
      assert.equal(fixture.calls.barrier, 1);
      assert.deepEqual(fixture.routeCalls, { byok: hasKey ? 1 : 0, native: 0 });
    }
  }
});

test('confirmation displays the canonical Gemini destination and refuses native and disabled destinations', () => {
  const remote = authorizedHandler('synthetic-workspace', true, true);
  assert.deepEqual(remote.readTarget(), {
    workspaceId: 'synthetic-workspace', provider: 'Gemini',
    endpoint: GEMINI_BASE_URL + '/chat/completions', model: 'configured',
    fallbackModels: ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']
  } satisfies AiTriageTarget);
  for (const fixture of [authorizedHandler(null, false, false), authorizedHandler(null, false, true, { provider: 'OpenRouter' })]) {
    assert.throws(() => fixture.readTarget(), error => parseAiErrorCode(serializeAiError(error)) === 'AI_PROVIDER_UNAVAILABLE');
  }
});

test('Gemini fallback disclosure matches the actual retry model order', async () => {
  const cascade = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];
  const cases = [
    { configured: '  ', expected: cascade },
    { configured: ' gemini-custom ', expected: ['gemini-custom', ...cascade] },
    { configured: ' gemini-3.1-flash-lite ', expected: [cascade[1], cascade[0], cascade[2]] }
  ];
  const originalFetch = globalThis.fetch;
  const originalInfo = console.info;
  try {
    console.info = () => {};
    for (const { configured, expected } of cases) {
      const fixture = authorizedHandler(null, false, true, { provider: 'Gemini', modelId: configured });
      const models: string[] = [];
      globalThis.fetch = (async (_url, options) => {
        models.push(JSON.parse(String(options?.body)).model);
        if (models.length < expected.length) return { ok: false, status: models.length === 1 ? 429 : 503 } as Response;
        return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: 'synthetic result' } }] }) } as Response;
      }) as typeof fetch;
      assert.equal(await callOpenAiCompatibleChatWithFallback({
        provider: 'Gemini', modelId: configured, baseUrl: fixture.current.baseUrl,
        apiKey: 'synthetic-key', systemPrompt: 'synthetic instruction', userPrompt: 'synthetic report'
      }), 'synthetic result');
      assert.deepEqual(models, expected);
      assert.deepEqual([fixture.target.model, ...fixture.target.fallbackModels], models);
    }
  } finally {
    globalThis.fetch = originalFetch;
    console.info = originalInfo;
  }
});

test('an approval with a different Gemini fallback order is stale', async () => {
  const fixture = authorizedHandler(null, false, true, { provider: 'Gemini' });
  const denied = await fixture.invoke({ id: 7, note: 'synthetic' }, {
    target: { ...fixture.target, fallbackModels: [...fixture.target.fallbackModels].reverse() }
  });
  assert.equal(denied.status, 'failed');
  assert.equal(parseAiErrorCode(denied.message), 'AI_TRIAGE_CONFIRMATION_CHANGED');
  assert.deepEqual(fixture.routeCalls, { byok: 0, native: 0 });
});

test('main requires an explicit matching approval for the current first attachment', async () => {
  const fixture = authorizedHandler(null, false, true);
  const selected = { id: 10, contentHash: 'a'.repeat(64), fileExtension: 'png' };
  assert.equal((await fixture.invoke()).status, 'completed');
  const withImage = { id: 7, note: 'synthetic', attachment_id: '10' };
  assert.equal((await fixture.invoke(withImage, { target: fixture.target, attachment: selected })).status, 'completed');
  const unapproved = await fixture.invoke(withImage);
  assert.equal(unapproved.status, 'failed');
  assert.equal(parseAiErrorCode(unapproved.message), 'AI_TRIAGE_CONFIRMATION_CHANGED');
  assert.equal(fixture.routeCalls.byok, 2);
});

test('main blocks a stale approval before routing', async () => {
  const fixture = authorizedHandler(null, false, true);
  fixture.current.baseUrl = 'https://changed.invalid';
  const denied = await fixture.invoke();
  assert.equal(denied.status, 'failed');
  assert.equal(parseAiErrorCode(denied.message), 'AI_PROVIDER_UNAVAILABLE');
  assert.deepEqual(fixture.routeCalls, { byok: 0, native: 0 });
});

test('dispatch rechecks workspace, provider, endpoint, model, report and image changes at the send boundary', async () => {
  const changes: Array<(current: ReturnType<typeof authorizedHandler>['current']) => void> = [
    current => { current.workspace = 'other-workspace'; },
    current => { current.hasKey = false; },
    current => { current.baseUrl = 'https://changed.invalid'; },
    current => { current.modelId = 'new-model'; },
    current => { current.reportExists = false; },
    current => { current.attachments.unshift({ ...current.attachments[0], id: 11 }); },
    current => { current.attachments[0].content_hash = 'b'.repeat(64); }
  ];
  for (const change of changes) {
    const fixture = authorizedHandler('synthetic-workspace', true, true);
    fixture.beforeSend(() => change(fixture.current));
    const denied = await fixture.invoke({ id: 7, note: 'synthetic', attachment_id: '10' }, {
      target: fixture.target, attachment: { id: 10, contentHash: 'a'.repeat(64), fileExtension: 'png' }
    });
    assert.equal(denied.status, 'failed');
    const providerUnavailable = !fixture.current.hasKey || fixture.current.baseUrl === 'https://changed.invalid';
    assert.equal(parseAiErrorCode(denied.message), providerUnavailable ? 'AI_PROVIDER_UNAVAILABLE' : 'AI_TRIAGE_CONFIRMATION_CHANGED');
    assert.deepEqual(fixture.routeCalls, { byok: 0, native: 0 });
  }
});

import { withFriendlyErrors } from './friendlyErrors';
import { friendlyError, messages, UserError } from '../../shared/userErrors';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { IpcMainInvokeEvent } from 'electron';
import { createIpcArgumentValidators, createSecureIpcRegistrar } from './secureIpc';

const payload = { type: 'Bug', message: 'Disposable synthetic report' };

test('image actions accept scoped attachments and PNG overlays but never paths, free-form commands or invalid positions', () => {
  const validate = createIpcArgumentValidators()['attachments:imageAction'];
  const target = { attachmentId: 9, workspaceId: null };
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  for (const args of [['copy', target, null], [{ x: 24, y: 49 }, { ...target, png }, null], ['save', { png }, null]]) {
    assert.doesNotThrow(() => validate(args));
  }
  for (const args of [
    ['copy', { ...target, path: 'file.png' }, null], ['copy', { attachmentId: 2 }, null],
    ['copy', { png: 'file:///private.png' }, null], ['print', target, null], [{ x: 1.2, y: 0 }, target, null]
  ]) assert.throws(() => validate(args), TypeError);
});

test('support IPC shares category, UTF-8, escaping and explicit image restrictions', () => {
  const versions = createIpcArgumentValidators()['support:getVersions'];
  assert.doesNotThrow(() => versions([]));
  assert.throws(() => versions(['fake']), TypeError);
  const validate = createIpcArgumentValidators()['support:sendFeedback'];
  for (const value of [payload, { ...payload, type: 'Feature' }, { ...payload, report_kind: 'ai_output' }]) {
    assert.doesNotThrow(() => validate([value]));
  }
  for (const value of [
    { ...payload, report_kind: 'unexpected' },
    { ...payload, app_version: '1.2.3' },
    { ...payload, windows_version: '10.0.1' },
    { ...payload, type: 'Feature', report_kind: 'ai_output' },
    { ...payload, message: '🚀'.repeat(2501) },
    { ...payload, message: '"'.repeat(9000) },
    { ...payload, user_email: 'invalid' },
    { ...payload, image_base64: '' },
    { ...payload, image_mime_type: 'image/png' },
    { ...payload, image_url: 'https://example.invalid/image' },
    { ...payload, hidden_report: { credentials: 'synthetic only' } }
  ]) {
    assert.throws(() => validate([value]), TypeError);
  }
  assert.throws(() => validate([]), TypeError);
  assert.throws(() => validate([payload, payload]), TypeError);
});

test('trusted sender and argument checks still run before any support listener', () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const ipc = {
    handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => any) {
      handlers.set(channel, listener);
    }
  };
  const trusted = {} as IpcMainInvokeEvent;
  const untrusted = {} as IpcMainInvokeEvent;
  let calls = 0;
  const registrar = createSecureIpcRegistrar(ipc, createIpcArgumentValidators(), event => event === trusted);
  registrar.handle('support:sendFeedback', () => { calls += 1; return 'synthetic result'; });
  const invoke = handlers.get('support:sendFeedback')!;
  assert.throws(() => invoke(untrusted, payload), /untrusted renderer/);
  assert.throws(() => invoke(trusted, { ...payload, image_base64: 'refused' }), TypeError);
  assert.equal(calls, 0);
  assert.equal(invoke(trusted, payload), 'synthetic result');
  assert.equal(calls, 1);
});

test('FFmpeg Help channels take no paths or other renderer-supplied arguments', () => {
  const validators = createIpcArgumentValidators();
  for (const channel of ['help:hasFfmpegSource', 'help:copyFfmpegSource']) {
    assert.doesNotThrow(() => validators[channel]([]));
    assert.throws(() => validators[channel](['C:/unrelated']), TypeError);
  }
});

test('desktop IPC returns only public guidance and logs the original unexpected error', async () => {
  const logged: unknown[] = [];
  let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
  const ipc = withFriendlyErrors({ handle(_channel, listener) { invoke = listener; } }, error => logged.push(error));
  const registrar = createSecureIpcRegistrar(ipc, createIpcArgumentValidators(), () => true);
  // A library exception that resembles a validation message still belongs in the log.
  const unexpected = new TypeError('Invalid IPC payload at arguments[0].note: expected C:/private/data.sqlite.');
  registrar.handle('settings:deleteModule', (_event, id) => {
    if (id === 1) throw new UserError('LAST_MODULE');
    return Promise.reject(unexpected);
  });
  const sender = {} as IpcMainInvokeEvent;
  const expected = (code: string, message: string) => ({ bugPocketFailure: { code, message } });
  assert.deepEqual(await invoke(sender, 1), expected('LAST_MODULE', messages.LAST_MODULE));
  assert.throws(() => createIpcArgumentValidators()['settings:deleteModule']([null]),
    { code: 'INVALID_INPUT', publicMessage: messages.INVALID_INPUT });
  assert.deepEqual(await invoke(sender, null), expected('INVALID_INPUT', messages.INVALID_INPUT));
  assert.equal(logged.length, 0);
  assert.deepEqual(await invoke(sender, 2), expected('UNEXPECTED', 'Something went wrong. Try again.'));
  assert.deepEqual(logged, [unexpected]);
  assert.equal(friendlyError(new Error("Error invoking remote method 'settings:deleteModule': Error: An application must keep at least one module.")), messages.LAST_MODULE);
  assert.equal(friendlyError(new Error("Error invoking remote method 'settings:deleteModule': Error: private")), messages.UNEXPECTED);
});

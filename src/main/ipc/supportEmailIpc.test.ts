import assert from 'node:assert/strict';
import test from 'node:test';
import type { IpcMainInvokeEvent } from 'electron';
import { createIpcArgumentValidators, createSecureIpcRegistrar } from './secureIpc';
import { registerSupportEmailIpc, supportEmailChannel } from './supportEmailIpc';

function setup(requestComposer: (uri: string) => Promise<void>, copyText: (text: string) => void = () => assert.fail('unexpected copy')) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const trusted = {} as IpcMainInvokeEvent;
  const untrusted = {} as IpcMainInvokeEvent;
  const registrar = createSecureIpcRegistrar({
    handle(channel, listener) { handlers.set(channel, listener); }
  }, createIpcArgumentValidators(), (event) => event === trusted);
  registerSupportEmailIpc(registrar, requestComposer, copyText);
  return { invoke: handlers.get(supportEmailChannel)!, trusted, untrusted };
}

test('composer accepts reviewed text only, encoded under a fixed recipient and subject', async () => {
  const requests: string[] = [];
  const { invoke, trusted } = setup(async (uri) => { requests.push(uri); });
  const body = 'Reviewed #1\nA&B ?bcc=nobody@example.invalid\n🚀';
  assert.deepEqual(await invoke(trusted, body), { requested: true, copied: false });
  const uri = new URL(requests[0]);
  assert.equal(uri.protocol, 'mailto:');
  assert.equal(uri.pathname, 'valisheik@examenqa.com');
  assert.deepEqual([...uri.searchParams], [['subject', 'Bug Pocket report'], ['body', body]]);
});

test('Windows URL limit counts encoded characters and copies the complete long preview', async () => {
  const prefix = 'mailto:valisheik@examenqa.com?subject=Bug%20Pocket%20report';
  const requests: string[] = [];
  const copies: string[] = [];
  const { invoke, trusted } = setup(async uri => { requests.push(uri); }, text => copies.push(text));
  const edge = 'a'.repeat(2081 - prefix.length - '&body='.length);
  assert.deepEqual(await invoke(trusted, edge), { requested: true, copied: false });
  assert.equal(requests[0].length, 2081);
  for (const long of [edge + 'x', '🚀'.repeat(2500)]) {
    assert.deepEqual(await invoke(trusted, long), { requested: true, copied: true });
    assert.equal(copies.at(-1), long);
    assert.equal(requests.at(-1), prefix);
  }
  assert.equal(copies.length, 2);
});

test('composer IPC rejects untrusted senders and every unexpected argument before launch', () => {
  let calls = 0;
  const { invoke, trusted, untrusted } = setup(async () => { calls += 1; });
  assert.throws(() => invoke(untrusted, 'Body'), /untrusted renderer/);
  assert.throws(() => invoke(trusted), TypeError);
  for (const value of [
    undefined, null, {}, [],
    '', '  ', 'x'.repeat(100001),
    { recipient: 'other@example.invalid' },
    { subject: 'renderer subject' },
    { body: 'private report' },
    { url: 'https://example.invalid' }
  ]) {
    assert.throws(() => invoke(trusted, value), TypeError);
  }
  assert.throws(() => invoke(trusted, 'valisheik@examenqa.com', 'Bug Pocket report'), TypeError);
  assert.equal(calls, 0);
});

test('composer failure returns a manual-email fallback without a sending claim or raw error', async () => {
  const { invoke, trusted } = setup(async () => { throw new Error('private native details'); });
  const result = await invoke(trusted, 'text') as { requested: false; error: string };
  assert.equal(result.requested, false);
  assert.match(result.error, /report is kept/);
  assert.match(result.error, /Copy it and email valisheik@examenqa.com manually/);
  assert.doesNotMatch(result.error, /private native details|sent successfully|delivered|reviewed/);
});

test('generic external-link validation remains HTTP(S) only', () => {
  const validate = createIpcArgumentValidators()['shell:openExternal'];
  assert.doesNotThrow(() => validate(['https://example.invalid/path']));
  assert.doesNotThrow(() => validate(['http://localhost:8080/path']));
  for (const uri of [
    'mailto:valisheik@examenqa.com?subject=Bug%20Pocket%20report',
    'file:///C:/private.txt',
    'javascript:alert(1)',
    'data:text/plain,report'
  ]) assert.throws(() => validate([uri]), TypeError);
});

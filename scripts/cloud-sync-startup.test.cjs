const assert = require('node:assert/strict');
const { join } = require('node:path');
const { electronMainTest, startTestMain } = require('./electron-main-fixture.cjs');

function readRows(path, sql) {
  const database = new (require('better-sqlite3'))(path, { readonly: true, fileMustExist: true });
  try { return database.prepare(sql).all(); }
  finally { database.close(); }
}

electronMainTest(__filename, 'stored Supabase configuration stays dormant throughout main startup and local capture', async userData => {
  const { safeStorage } = require('electron');
  const { BugPocketDatabase } = require('../src/main/database.ts');
  const { SyncEngine } = require('../src/main/sync/syncService.ts');
  const { SUPABASE_INITIAL_KEEP_ALIVE_DELAY_MS, SUPABASE_KEEP_ALIVE_INTERVAL_MS } = require('../src/main/sync/keepAlive.ts');
  const workspace = 'saved-workspace';
  const fixture = new BugPocketDatabase(userData, { cloudSyncEnabled: true });
  const bug = { entry_type: 'Bug', application_id: null, module_id: null, user_role_id: null, note: 'Previous capture', attachment_ids: [] };
  try {
    fixture.updateSupabaseSettings('http://127.0.0.1:54321', 'sb_publishable_startup_fixture');
    fixture.updateSupabaseInviteEmail('invited@example.invalid');
    fixture.setEncryptedSupabaseAuthItem('sb-127-auth-token', safeStorage.encryptString('stored session'));
    fixture.connectToWorkspace(workspace);
    fixture.updateWorkspacePermissions(workspace, true, true);
    fixture.createQuickBug(bug);
  } finally { fixture.close(); }
  const savedSettings = () => readRows(join(userData, 'local.sqlite'), "SELECT key, value FROM app_settings WHERE key LIKE 'supabase%' OR key = 'current_workspace_id' ORDER BY key");
  const queuedEvents = () => readRows(join(userData, 'ws_' + workspace + '.sqlite'), 'SELECT * FROM sync_queue ORDER BY id');
  const before = { settings: savedSettings(), queue: queuedEvents() };
  assert.ok(before.queue.length > 0);

  const calls = [];
  for (const method of ['initialize', 'restorePersistedSession', 'startBackgroundSync']) {
    SyncEngine.prototype[method] = () => { calls.push(method); throw new Error(method); };
  }
  globalThis.fetch = async url => { calls.push('fetch ' + url); throw new Error('Unexpected network request'); };
  for (const [name, delay] of [['setTimeout', SUPABASE_INITIAL_KEEP_ALIVE_DELAY_MS], ['setInterval', SUPABASE_KEEP_ALIVE_INTERVAL_MS]]) {
    const schedule = globalThis[name];
    globalThis[name] = (callback, ms, ...args) => {
      if (ms === delay) calls.push(name + ' keep-alive');
      return schedule(callback, ms, ...args);
    };
  }

  const { handlers, invoke } = await startTestMain(userData);
  assert.deepEqual([...handlers.keys()].filter(channel => channel.startsWith('sync:')), []);
  assert.equal(handlers.has('settings:updateSupabaseSettings'), false);
  assert.equal(handlers.has('settings:updateApplicationSync'), false);
  const settings = await invoke('settings:get');
  assert.equal(settings.currentWorkspaceId, workspace);
  assert.equal(settings.cloudSyncActive, false);
  assert.equal(settings.supabaseAnonKey, null);
  assert.equal(await invoke('bugs:count'), 1);
  await invoke('window:openQuickCapture');
  const context = await invoke('capture:context');
  assert.equal(context.workspaceId, workspace);
  const capture = await invoke('bugs:createQuick', { ...bug, note: 'Offline capture', capture_context: context });
  assert.equal(capture.sync_status, 'Local Only');
  assert.equal(await invoke('bugs:count'), 2);
  assert.deepEqual(queuedEvents(), before.queue);
  assert.deepEqual(savedSettings(), before.settings);
  assert.deepEqual(calls, []);
});

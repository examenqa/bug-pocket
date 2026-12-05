const assert = require('node:assert/strict');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');

const passed = 'Local capture ready with Cloud Sync dormant';
const cursorPassed = 'Cursor display and Quick Capture lifecycle verified';

function readRows(path, sql) {
  const database = new (require('better-sqlite3'))(path, { readonly: true, fileMustExist: true });
  try { return database.prepare(sql).all(); }
  finally { database.close(); }
}

async function exerciseMain(profile) {
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Notification, safeStorage } = require('electron');
  assert.equal(app.getPath('userData'), profile);
  await app.whenReady();
  require('tsx/cjs');
  const { BugPocketDatabase } = require('../src/main/database.ts');
  const { SyncEngine } = require('../src/main/sync/syncService.ts');
  const { SUPABASE_INITIAL_KEEP_ALIVE_DELAY_MS, SUPABASE_KEEP_ALIVE_INTERVAL_MS } = require('../src/main/sync/keepAlive.ts');
  const userData = profile + '-dev';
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

  // Exercise the real main entry without taking the user's hotkeys or changing Windows startup preferences.
  globalShortcut.register = () => true;
  globalShortcut.unregisterAll = () => {};
  app.getLoginItemSettings = () => ({ openAtLogin: false });
  app.setLoginItemSettings = () => { throw new Error('Unexpected startup preference change'); };
  Notification.isSupported = () => false;
  BrowserWindow.prototype.loadURL = async function () { this.webContents.emit('did-finish-load'); };
  BrowserWindow.prototype.show = () => {};
  dialog.showErrorBox = (title, detail) => { console.error(title, detail); app.exit(1); };

  const handlers = new Map();
  const register = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => { handlers.set(channel, listener); register(channel, listener); };
  require('../src/main/index.ts');
  const deadline = Date.now() + 15000;
  while (BrowserWindow.getAllWindows().length !== 2) {
    assert.ok(Date.now() < deadline, 'Main startup did not create the dashboard and capture windows');
    await new Promise(done => setTimeout(done, 30));
  }
  await new Promise(setImmediate);
  assert.equal(app.getPath('userData'), userData);
  const sender = { senderFrame: { url: pathToFileURL(resolve(__dirname, '../src/renderer/index.html')).href } };
  const invoke = (channel, ...args) => handlers.get(channel)(sender, ...args);
  if (process.env.BUG_POCKET_CURSOR_TEST === '1') {
    const invokeFrom = (window, channel, ...args) => handlers.get(channel)({ ...sender, sender: window.webContents }, ...args);
    await exerciseCursorCapture(invoke, invokeFrom);
    await exerciseDualMonitorCapture(invoke, invokeFrom, userData);
    console.log(cursorPassed);
    return;
  }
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
  console.log(passed);
}

async function exerciseCursorCapture(invoke, invokeFrom) {
  const { BrowserWindow, desktopCapturer, dialog, nativeImage, screen } = require('electron');
  const bounds = { x: -320, y: -80, width: 320, height: 200 };
  const point = { x: -160, y: -20 };
  screen.getCursorScreenPoint = () => point;
  screen.getDisplayNearestPoint = value => {
    assert.deepEqual(value, point);
    return { id: 72, bounds, size: { width: 320, height: 200 }, scaleFactor: 1.5 };
  };
  screen.getAllDisplays = () => [screen.getDisplayNearestPoint(point)];
  const expected = nativeImage.createFromBitmap(Buffer.alloc(480 * 300 * 4, 255), { width: 480, height: 300 });
  let includeTarget = false;
  let requests = 0;
  desktopCapturer.getSources = async options => {
    requests++;
    assert.deepEqual(options, { types: ['screen'], thumbnailSize: { width: 480, height: 300 } });
    const sources = [{ display_id: '31', thumbnail: nativeImage.createEmpty() }];
    if (includeTarget) sources.push({ display_id: '72', thumbnail: expected });
    return sources;
  };
  const positions = [];
  const errors = [];
  const dashboard = BrowserWindow.getAllWindows().find(window => !window.getTitle().startsWith('Quick Capture'));
  let dashboardVisible = true;
  dashboard.isVisible = () => dashboardVisible;
  dashboard.hide = () => { dashboardVisible = false; };
  dashboard.showInactive = () => { dashboardVisible = true; };
  const send = dashboard.webContents.send.bind(dashboard.webContents);
  dashboard.webContents.send = (channel, ...args) => {
    if (channel === 'app:toast') errors.push(args);
    else send(channel, ...args);
  };
  dialog.showErrorBox = (title, message) => { throw new Error(title + ' ' + message); };
  const originalSetBounds = BrowserWindow.prototype.setBounds;
  BrowserWindow.prototype.setBounds = function (value, ...args) {
    positions.push(value);
    return originalSetBounds.call(this, value, ...args);
  };
  // The test display is synthetic. Keep the real host desktop untouched.
  BrowserWindow.prototype.showInactive = () => {};
  BrowserWindow.prototype.focus = () => {};
  BrowserWindow.prototype.setFullScreen = () => assert.fail('Snip overlays must respect explicit display bounds');
  await invoke('screenshot:start', undefined, null);
  assert.ok(dashboardVisible, 'capture failure restores the dashboard');
  assert.match(errors[0][0], /display under the pointer is unavailable/);
  assert.equal(await invoke('screenshot:getSource'), null);
  includeTarget = true;
  await invoke('screenshot:start', undefined, null);
  assert.equal(requests, 2);
  assert.deepEqual(positions.at(-1), bounds);
  const overlay = BrowserWindow.getAllWindows().find(window => window !== dashboard && !window.getTitle().startsWith('Quick Capture'));
  assert.deepEqual(await invokeFrom(overlay, 'screenshot:getSource'), expected.toPNG());
  await invokeFrom(overlay, 'screenshot:cancel');
  const quick = BrowserWindow.getAllWindows().find(window => window.getTitle().startsWith('Quick Capture'));
  assert.ok(quick);
  quick.destroy();
  // Both delayed Quick Capture focus and topmost callbacks can outlive its BrowserWindow.
  await new Promise(done => setTimeout(done, 550));
  await invoke('window:openQuickCapture');
  assert.ok(BrowserWindow.getAllWindows().some(window => window.getTitle().startsWith('Quick Capture')));
}

async function exerciseDualMonitorCapture(invoke, invokeFrom, userData) {
  const { BrowserWindow, desktopCapturer, nativeImage, screen } = require('electron');
  // Recorded from the two 100%-scale monitors: display enumeration is the reverse of capture source order.
  const size = { width: 1920, height: 1080 };
  const display = (id, x) => ({ id, bounds: { x, y: 0, ...size }, size, scaleFactor: 1, workArea: { x, y: 0, width: 1920, height: 1032 } });
  const left = display(1898645144, -1920);
  const right = display(3588070490, 0);
  const image = value => nativeImage.createFromBitmap(Buffer.alloc(size.width * size.height * 4, value), size);
  const entries = [
    { id: 'screen:0:0', display_id: String(right.id), name: 'Screen 1', thumbnail: image(255) },
    { id: 'screen:1:0', display_id: String(left.id), name: 'Screen 2', thumbnail: image(128) }
  ];
  const logPath = join(userData, 'capture-debug.jsonl');
  assert.equal(existsSync(logPath), false, 'diagnostics are opt-in');
  process.env.BUG_POCKET_DEBUG_CAPTURE = '1';
  screen.getCursorScreenPoint = () => ({ x: 664, y: 600 });
  screen.getDisplayNearestPoint = () => right;
  screen.getAllDisplays = () => [left, right];
  let requests = 0;
  desktopCapturer.getSources = async options => {
    assert.deepEqual(options, { types: ['screen'], thumbnailSize: size });
    requests++;
    return entries;
  };
  const placed = new Map();
  BrowserWindow.prototype.setBounds = function(bounds) { placed.set(bounds.x, this); };
  let focused;
  BrowserWindow.prototype.focus = function() { focused = this; };
  await invoke('screenshot:start', undefined, null);
  const secondary = placed.get(left.bounds.x);
  const primary = placed.get(right.bounds.x);
  assert.equal(requests, 1);
  assert.equal(focused, primary);
  assert.deepEqual(await invokeFrom(primary, 'screenshot:getSource'), entries[0].thumbnail.toPNG());
  assert.deepEqual(await invokeFrom(secondary, 'screenshot:getSource'), entries[1].thumbnail.toPNG());
  assert.equal(await invoke('screenshot:getSource'), null);
  const log = readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(log[0].cursor, { x: 664, y: 600 });
  assert.deepEqual(log[0].displays.map(d => d.id), [left.id, right.id]);
  assert.equal(log[0].chosen.id, right.id);
  assert.deepEqual(log[1].sources, entries.map(({id, display_id, name}) => ({id, display_id, name, size})));
  assert.deepEqual(log.slice(2).map(row => [row.source, row.requested]), [[entries[1].id, left.bounds], [entries[0].id, right.bounds]]);
  assert.ok(log.slice(2).every(row => Number.isInteger(row.actual.x)));
  await invokeFrom(secondary, 'screenshot:cancel');
  assert.ok(secondary.isDestroyed() && primary.isDestroyed(), 'cancel on the secondary closes both overlays');
  await invoke('screenshot:start', undefined, null);
  const selected = placed.get(left.bounds.x);
  const other = placed.get(right.bounds.x);
  const crop = entries[1].thumbnail.crop({ x: 30, y: 40, width: 12, height: 8 });
  await invokeFrom(selected, 'screenshot:complete', crop.toDataURL());
  assert.ok(selected.isDestroyed() && other.isDestroyed(), 'completing a secondary crop closes both overlays');
  const context = await invoke('capture:context');
  assert.equal(await invoke('quickScreenshot:getPending', context), crop.toDataURL(), 'Quick Capture received the selected crop');
}

if (process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE) {
  const profile = process.env.BUG_POCKET_SYNC_TEST_PROFILE;
  const { app } = require('electron');
  exerciseMain(profile).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
} else {
  const test = require('node:test');
  function runMainFixture(checkCursor) {
    const directory = mkdtempSync(join(tmpdir(), 'bug-pocket-sync-startup-'));
    try {
      const profile = join(directory, 'profile');
      mkdirSync(profile);
      const env = { ...process.env, BUG_POCKET_SYNC_TEST_PROFILE: profile, BUG_POCKET_DEBUG_CAPTURE: '0', BUG_POCKET_CURSOR_TEST: checkCursor ? '1' : '0' };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ELECTRON_RENDERER_URL;
      const result = spawnSync(require('electron'), [__filename, '--user-data-dir=' + profile, '--background-start'], {
        env, encoding: 'utf8', timeout: 40000, windowsHide: true
      });
      if (result.error) throw result.error;
      const output = result.stdout + result.stderr;
      assert.equal(result.status, 0, output);
      assert.ok(output.includes(checkCursor ? cursorPassed : passed), output);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
  test('stored Supabase configuration stays dormant throughout main startup and local capture', () => runMainFixture(false));
  test('capture covers both recorded displays, handles scaling and missing sources, and restores Quick Capture', () => runMainFixture(true));
}

const assert = require('node:assert/strict');
const { basename, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');

async function startTestMain(userData, beforeStart) {
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Notification } = require('electron');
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
  beforeStart?.();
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
  const invokeFrom = (window, channel, ...args) => handlers.get(channel)({ ...sender, sender: window.webContents }, ...args);
  return { handlers, invoke, invokeFrom };
}

function electronMainTest(filename, name, exercise, args = ['--background-start']) {
  if (process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE) {
    if (process.env.BUG_POCKET_TEST_CASE !== name) return;
    const { app } = require('electron');
    const profile = process.env.BUG_POCKET_TEST_PROFILE;
    app.whenReady().then(async () => {
      assert.equal(app.getPath('userData'), profile);
      require('tsx/cjs');
      await exercise(profile + '-dev');
      console.log(name);
      app.exit(0);
    }).catch(error => { console.error(error); app.exit(1); });
    return;
  }

  require('node:test')(name, () => {
    const prefix = 'bug-pocket-' + basename(filename, '.test.cjs') + '-';
    const directory = mkdtempSync(join(tmpdir(), prefix));
    try {
      const profile = join(directory, 'profile');
      mkdirSync(profile);
      const env = { ...process.env, BUG_POCKET_TEST_PROFILE: profile, BUG_POCKET_TEST_CASE: name };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ELECTRON_RENDERER_URL;
      const result = spawnSync(require('electron'), [filename, '--user-data-dir=' + profile, ...args], {
        env, encoding: 'utf8', timeout: 40000, windowsHide: true
      });
      if (result.error) throw result.error;
      const output = result.stdout + result.stderr;
      assert.equal(result.status, 0, output);
      assert.ok(output.includes(name), output);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
}

module.exports = { electronMainTest, startTestMain };

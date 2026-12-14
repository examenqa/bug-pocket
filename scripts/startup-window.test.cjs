const assert = require('node:assert/strict');
const { electronMainTest, startTestMain } = require('./electron-main-fixture.cjs');

async function launch(userData) {
  const { app, BrowserWindow } = require('electron');
  const calls = [];
  const routes = new Map();
  const { invoke } = await startTestMain(userData, () => {
    BrowserWindow.prototype.loadURL = async function (url) { routes.set(this, new URL(url).hash); };
    // Observe presentation calls without actually taking focus on the test machine.
    for (const method of ['show', 'focus']) {
      BrowserWindow.prototype[method] = function () { calls.push([routes.get(this), method]); };
    }
  });
  const windows = BrowserWindow.getAllWindows();
  assert.deepEqual(windows.map(w => routes.get(w)).sort(), ['#/capture', '#/dashboard']);
  for (const window of windows) {
    assert.equal(window.isVisible(), false);
    assert.equal(window.isFocused(), false);
    window.emit('ready-to-show');
  }
  const second = (argv, data) => app.emit('second-instance', {}, argv, '', data);
  return { calls, second, invoke, dashboard: windows.find(w => routes.get(w) === '#/dashboard') };
}

electronMainTest(__filename, 'Windows sign-in stays hidden through both startup entries until a manual second launch', async userData => {
  const { calls, second, invoke, dashboard } = await launch(userData);
  assert.equal((await invoke('settings:get')).backupFolderPromptPending, false);
  assert.deepEqual(calls, []);
  // A desktop primary can receive a Store startup a few seconds after login.
  second([], { bugPocketStartup: 1, taskId: 'BugPocketStartup', identityVerified: true, startupActivation: true });
  second(['--background-start'], {});
  assert.deepEqual(calls, []);
  second([], {});
  assert.deepEqual(calls, [['#/dashboard', 'show'], ['#/dashboard', 'focus']]);
  dashboard.emit('show');
  assert.equal((await invoke('settings:get')).backupFolderPromptPending, true, 'first-run setup is deferred, not dismissed');
});

electronMainTest(__filename, 'manual launch shows just the Dashboard on ready', async userData => {
  const { calls } = await launch(userData);
  assert.deepEqual(calls, [['#/dashboard', 'show']]);
}, []);

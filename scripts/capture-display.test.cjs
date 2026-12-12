const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { electronMainTest, startTestMain } = require('./electron-main-fixture.cjs');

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
  if (process.platform === 'win32') dashboard.setOpacity(0.75);
  const dashboardOpacity = dashboard.getOpacity();
  dashboard.isVisible = () => dashboardVisible;
  dashboard.hide = () => {
    dashboardVisible = false;
    dashboard.emit('hide');
  };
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
  assert.equal(dashboard.getOpacity(), dashboardOpacity, 'capture failure restores opacity');
  assert.equal(errors[0][0], 'The display is unavailable. Move the pointer to a visible display and try again.');
  assert.equal(await invoke('screenshot:getSource'), null);
  includeTarget = true;
  await invoke('screenshot:start', undefined, null);
  assert.equal(requests, 2);
  assert.deepEqual(positions.at(-1), bounds);
  const overlay = BrowserWindow.getAllWindows().find(window => window !== dashboard && !window.getTitle().startsWith('Quick Capture'));
  assert.deepEqual(await invokeFrom(overlay, 'screenshot:getSource'), expected.toPNG());
  const quick = BrowserWindow.getAllWindows().find(window => window.getTitle().startsWith('Quick Capture'));
  assert.ok(quick);
  let quickShown = false;
  quick.show = quick.showInactive = () => { quickShown = true; };
  await invokeFrom(overlay, 'screenshot:cancel');
  assert.equal(quickShown, false, 'cancel leaves previously hidden windows hidden');

  const hideDashboard = dashboard.hide;
  dashboard.hide = () => {};
  await invoke('screenshot:start', undefined, null);
  assert.equal(requests, 2, 'a missing hide event must time out without capturing');
  assert.equal(errors.at(-1)[0], 'Bug Pocket could not hide its windows. Try capturing again.');
  assert.ok(dashboardVisible, 'a hide timeout leaves the dashboard available');
  assert.equal(dashboard.getOpacity(), dashboardOpacity, 'a hide timeout restores opacity');
  dashboard.hide = hideDashboard;

  await invoke('window:openQuickCapture');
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
  const quick = BrowserWindow.getAllWindows().find(window => window.getTitle().startsWith('Quick Capture'));
  const dashboard = BrowserWindow.getAllWindows().find(window => window !== quick);
  const auxiliary = new BrowserWindow({ show: false });
  const windows = [dashboard, quick, auxiliary];
  let focused = dashboard;
  BrowserWindow.getFocusedWindow = () => focused;
  const onDesktop = new Set(windows);
  const fadeOpacity = new Map();
  let simulateFade = false;
  if (process.platform === 'win32') auxiliary.setOpacity(0.6);
  const originalOpacities = windows.map(window => window.getOpacity());
  // Simulate a VM where visibility is acknowledged late and the compositor
  // keeps drawing the window for one more frame after the hide event.
  windows.forEach((window, index) => {
    let visible = true;
    const show = () => {
      visible = true;
      onDesktop.add(window);
      fadeOpacity.delete(window);
    };
    window.isVisible = () => visible;
    window.show = () => { show(); focused = window; };
    window.showInactive = show;
    window.focus = () => { focused = window; };
    window.hide = () => {
      // Windows can animate the opacity it saw when hide was requested.
      const opacityAtHide = window.getOpacity();
      setTimeout(() => {
        if (simulateFade && process.platform === 'win32') fadeOpacity.set(window, opacityAtHide);
        visible = false;
        if (process.platform === 'win32') setTimeout(() => onDesktop.delete(window), 16);
        else onDesktop.delete(window);
        window.emit('hide');
      }, [90, 50, 120][index]);
    };
  });
  const visibleAtCapture = [];
  const fadingAtCapture = [];
  desktopCapturer.getSources = async options => {
    visibleAtCapture.push(windows.filter(window => window.isVisible() || onDesktop.has(window)));
    fadingAtCapture.push([...fadeOpacity.values()].filter(opacity => opacity > 0));
    assert.deepEqual(options, { types: ['screen'], thumbnailSize: size });
    return entries;
  };
  const placed = new Map();
  BrowserWindow.prototype.setBounds = function(bounds) { placed.set(bounds.x, this); };
  const shown = [];
  const raised = [];
  const setAlwaysOnTop = BrowserWindow.prototype.setAlwaysOnTop;
  BrowserWindow.prototype.setAlwaysOnTop = function (enabled, level) {
    if (placed.get(left.bounds.x) === this || placed.get(right.bounds.x) === this) {
      raised.push({ window: this, enabled, level, shown: shown.includes(this) });
    }
    return setAlwaysOnTop.apply(this, arguments);
  };
  BrowserWindow.prototype.show = function() { shown.push(this); focused = this; };
  BrowserWindow.prototype.showInactive = () => assert.fail('Every snip surface must show as an input window');
  await invoke('screenshot:start', undefined, null);
  const secondary = placed.get(left.bounds.x);
  const primary = placed.get(right.bounds.x);
  assert.deepEqual(visibleAtCapture, [[]], 'capture waits until all Bug Pocket windows disappear from the desktop');
  assert.deepEqual(shown, [secondary, primary], 'the pointer display is shown last and receives keyboard input');
  assert.equal(focused, primary);
  if (process.platform === 'win32') {
    assert.deepEqual(raised, [secondary, primary].map(window => ({ window, enabled: true, level: 'screen-saver', shown: true })),
      'each Windows overlay must be raised after it is shown to retain its stacking position on first press');
  }
  for (const overlay of [primary, secondary]) {
    assert.equal(overlay.getBackgroundColor().toLowerCase(), '#000000');
    assert.equal(overlay.webContents.getBackgroundThrottling(), false, 'inactive overlays keep painting');
  }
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
  let escapeHandled = false;
  secondary.webContents.emit('before-input-event', { preventDefault: () => { escapeHandled = true; } },
    { key: 'Escape', type: 'keyDown' });
  assert.ok(escapeHandled, 'the overlay handles Esc');
  assert.ok(secondary.isDestroyed() && primary.isDestroyed(), 'Esc on the secondary closes both overlays');
  assert.deepEqual(onDesktop, new Set(windows), 'cancel restores exactly the windows that were visible');
  assert.equal(focused, dashboard, 'cancel restores focus to the window that had it');
  assert.deepEqual(windows.map(window => window.getOpacity()), originalOpacities, 'Esc restores each window opacity');

  // Keep the simulated Windows fade active through the second capture.
  simulateFade = true;
  await invoke('screenshot:start', undefined, null);
  assert.deepEqual(visibleAtCapture, [[], []], 'repeat capture also starts with all app windows hidden');
  assert.deepEqual(fadingAtCapture, [[], []], 'capture excludes windows still in the Windows fade animation');
  const selected = placed.get(left.bounds.x);
  const other = placed.get(right.bounds.x);
  const crop = entries[1].thumbnail.crop({ x: 30, y: 40, width: 12, height: 8 });
  await invokeFrom(selected, 'screenshot:complete', crop.toDataURL());
  assert.ok(selected.isDestroyed() && other.isDestroyed(), 'completing a secondary crop closes both overlays');
  assert.deepEqual(onDesktop, new Set(windows), 'completing a snip restores all previously visible windows');
  assert.equal(focused, dashboard, 'completing a snip restores focus');
  assert.deepEqual(windows.map(window => window.getOpacity()), originalOpacities, 'save restores each window opacity');
  const context = await invoke('capture:context');
  assert.equal(await invoke('quickScreenshot:getPending', context), crop.toDataURL(), 'Quick Capture received the selected crop');
}

electronMainTest(__filename, 'capture covers both recorded displays, handles scaling and missing sources, and restores Quick Capture', async userData => {
  delete process.env.BUG_POCKET_DEBUG_CAPTURE;
  const { invoke, invokeFrom } = await startTestMain(userData);
  await exerciseCursorCapture(invoke, invokeFrom);
  await exerciseDualMonitorCapture(invoke, invokeFrom, userData);
});

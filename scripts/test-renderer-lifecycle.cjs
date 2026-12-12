const { buildSync } = require('esbuild');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const dashboardKeyboard = process.argv.includes('--dashboard-keyboard');
const entry = dashboardKeyboard
  ? 'src/renderer/src/pages/dashboardKeyboard.renderer-test.tsx'
  : 'src/renderer/src/hooks/draftLifecycle.renderer-test.tsx';
const directory = mkdtempSync(join(tmpdir(), 'bug-pocket-renderer-lifecycle-'));
try {
  buildSync({ entryPoints: [entry], bundle: true, outfile: join(directory, 'test.js'), platform: 'browser', loader: { '.svg': 'text' }, define: { 'process.env.NODE_ENV': '"development"' } });
  writeFileSync(join(directory, 'test.html'), `<!doctype html><html><head><link rel="stylesheet" href="test.css"></head><body><script src="test.js"></script></body></html>`);
  writeFileSync(join(directory, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron');
    app.setPath('userData', require('node:path').join(__dirname, 'userData'));
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await window.loadFile(require('node:path').join(__dirname, 'test.html'));
      const contents = window.webContents;
      contents.debugger.attach();
      await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      if (${dashboardKeyboard}) {
        const keyCodes = { Tab: 9, Enter: 13, Space: 32 };
        for (;;) {
          const { done, value } = await contents.executeJavaScript('window.dashboardKeyboardSteps.next()');
          if (done) break;
          if (typeof value !== 'string') {
            const { x, y, action } = value;
            const sendMouse = event => contents.debugger.sendCommand('Input.dispatchMouseEvent', { x, y, ...event });
            await sendMouse({ type: 'mouseMoved' });
            if (action === 'hover') continue;
            const mouse = { button: 'left', clickCount: 1 };
            await sendMouse({ ...mouse, type: 'mousePressed', buttons: 1 });
            if (action === 'drag') {
              await sendMouse({ type: 'mouseMoved', button: 'left', buttons: 1, x: x + 10 });
              await sendMouse({ type: 'mouseMoved', button: 'left', buttons: 1, x: x + 100 });
            }
            await sendMouse({ ...mouse, type: 'mouseReleased', x: action === 'drag' ? x + 100 : x });
            continue;
          }
          const code = value;
          const key = code === 'Space' ? ' ' : code;
          const text = { Enter: '\\r', Space: ' ', Tab: '' }[code];
          const input = { code, key, windowsVirtualKeyCode: keyCodes[code] };
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', { ...input, type: 'keyDown', text });
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', { ...input, type: 'keyUp' });
        }
        console.log('PASS Sidebar current page across clicks, blur and window focus changes, Dashboard row keyboard navigation, accessible labels, pointer clicks and text selection');
        app.exit(0); return;
      }
      await contents.executeJavaScript('window.startLifecycleTests()');
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        const result = await window.webContents.executeJavaScript('window.phase1Result');
        if (result) {
          result.passed.forEach(name => console.log('PASS ' + name));
          if (result.error) console.error(result.error);
          app.exit(result.error ? 1 : 0); return;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      console.error('Renderer lifecycle test timed out'); app.exit(1);
    }).catch(error => { console.error(error); app.exit(1); });
  `);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [join(directory, 'main.cjs')], { env, stdio: 'inherit', windowsHide: true, timeout: 60000 });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (!resolve(directory).startsWith(resolve(tmpdir()) + require('node:path').sep)) throw new Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true });
}

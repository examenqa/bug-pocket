const { buildSync } = require('esbuild');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const support = process.argv.includes('--support');
const entry = support ? 'src/renderer/src/components/shared/supportModal.renderer-test.tsx' : 'src/renderer/src/hooks/aiLifecycle.renderer-test.tsx';
const directory = mkdtempSync(join(tmpdir(), 'bug-pocket-renderer-ai-'));
try {
  buildSync({ entryPoints: [entry], bundle: true, outfile: join(directory, 'test.js'), platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const stylesheet = pathToFileURL(resolve('src/renderer/src/styles.css')).href;
  writeFileSync(join(directory, 'test.html'), `<!doctype html><html><head><link rel="stylesheet" href="${stylesheet}"></head><body><script src="test.js"></script></body></html>`);
  writeFileSync(join(directory, 'keys.cjs'), `
    const { contextBridge, ipcRenderer } = require('electron');
    contextBridge.exposeInMainWorld('pressModalTestKey', (key, shift) => ipcRenderer.invoke('modal-test-key', key, shift));
  `);
  writeFileSync(join(directory, 'main.cjs'), `
    const { app, BrowserWindow, ipcMain } = require('electron');
    app.setPath('userData', require('node:path').join(__dirname, 'userData'));
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ width: 1180, height: 760, show: false, webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, preload: require('node:path').join(__dirname, 'keys.cjs')
      } });
      // Deliver browser keyboard input without taking focus from the interactive Windows desktop.
      const driver = window.webContents.debugger;
      driver.attach();
      ipcMain.handle('modal-test-key', async (event, key, shift) => {
        if (event.sender !== window.webContents || !['Tab', 'Escape'].includes(key)) throw new Error('Unknown test input');
        const params = { key, code: key, windowsVirtualKeyCode: key === 'Tab' ? 9 : 27, modifiers: shift ? 8 : 0 };
        await driver.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params });
        await driver.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
      });
      await window.loadFile(require('node:path').join(__dirname, 'test.html'));
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        const result = await window.webContents.executeJavaScript('window.${support ? 'supportModalResult' : 'aiLifecycleResult'}');
        if (result) {
          result.passed.forEach(name => console.log('PASS ' + name));
          if (result.error) console.error(result.error);
          app.exit(result.error ? 1 : 0); return;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      console.error('Renderer test timed out'); app.exit(1);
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

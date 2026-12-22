const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildSync } = require('esbuild');
const { electronMainTest } = require('./electron-main-fixture.cjs');

async function waitFor(read, message) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await new Promise(done => setTimeout(done, 20));
  }
  assert.fail(message);
}

electronMainTest(__filename, 'each snip renderer paints its held rectangle and keeps the other display dimmed', async directory => {
  const { BrowserWindow, nativeImage } = require('electron');
  mkdirSync(directory, { recursive: true });
  const root = resolve(__dirname, '..');
  buildSync({
    stdin: {
      contents: `import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { SnipOverlay } from './src/renderer/src/pages/SnipOverlay';
        createRoot(document.getElementById('root')).render(<SnipOverlay />);`,
      resolveDir: root, loader: 'tsx'
    },
    platform: 'browser', bundle: true, outfile: join(directory, 'overlay.js'),
    define: { 'process.env.NODE_ENV': '"production"' }
  });
  const stylesheet = pathToFileURL(join(root, 'src/renderer/src/styles.css')).href;
  const width = 360, height = 240;
  const windows = [];
  try {
    const grays = [170, 220];
    for (const gray of grays) {
      const bitmap = Buffer.alloc(width * height * 4, gray);
      for (let i = 3; i < bitmap.length; i += 4) bitmap[i] = 255;
      const png = nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
      const html = join(directory, 'display-' + gray + '.html');
      writeFileSync(html, `<!doctype html><link rel="stylesheet" href="${stylesheet}"><div id="root"></div>
        <script>window.bugPocket = {
          getScreenshotSource: async () => Uint8Array.from(atob('${png.toString('base64')}'), c => c.charCodeAt(0)),
          onScreenshotSource: () => () => {}, cancelScreenshotCapture: () => { window.cancelled = true; },
          completeScreenshotCapture: result => { window.result = result; }
        };</script><script src="overlay.js"></script>`);
      const window = new BrowserWindow({ width, height, show: false, frame: false,
        webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, sandbox: true } });
      windows.push(window);
      await window.loadFile(html);
      await waitFor(() => window.webContents.executeJavaScript("!!document.querySelector('.snip-overlay img')?.naturalWidth"), 'Missing display image');
    }
    const pixel = (image, x, y) => image.crop({ x, y, width: 1, height: 1 }).toBitmap()[0];
    const frame = window => window.webContents.capturePage();
    // naturalWidth can be ready while capturePage still returns the page background.
    // Wait for the known source under the overlay's 42% black dim layer on each display.
    const baseline = await Promise.all(windows.map((window, i) => {
      const expected = Math.round(grays[i] * (1 - 0.42));
      return waitFor(async () => {
        const shot = await frame(window);
        if (!shot.isEmpty() && Math.abs(pixel(shot, 80, 135) - expected) <= 2) return shot;
      }, 'Missing painted dim layer on display ' + i);
    }));
    for (const [i, window] of windows.entries()) {
      const other = windows[1 - i];
      assert.equal(await window.webContents.executeJavaScript("document.querySelector('.snip-overlay').getBoundingClientRect().width"), width);
      assert.equal(pixel(baseline[i], width - 2, 135), pixel(baseline[i], 220, 135), 'dim reaches the physical right edge');
      const input = event => window.webContents.sendInputEvent(event);
      const key = { type: 'keyDown', keyCode: 'Escape' };
      await window.webContents.executeJavaScript("document.querySelector('[role=region][aria-describedby=snip-instructions]').focus()");
      input(key);
      await waitFor(() => window.webContents.executeJavaScript('window.cancelled'), 'Escape must cancel from the labelled overlay');
      input({ type: 'mouseDown', x: 50, y: 100, button: 'left', clickCount: 1 });
      for (const x of [100, 190]) {
        input({ type: 'mouseMove', x, y: 180, modifiers: ['leftButtonDown'] });
        await waitFor(async () => {
          const shot = await frame(window);
          return pixel(shot, x - 1, 135) === 255 && pixel(shot, 51, 135) === 255;
        }, 'Expected a visible white border at the moving and anchored edges while held');
      }
      const shot = await frame(window);
      assert.ok(Math.abs(pixel(shot, 80, 135) - grays[i]) <= 2, 'selected pixels retain original intensity');
      const dim = pixel(shot, 250, 145);
      assert.ok(dim > 0 && dim < pixel(shot, 80, 135), 'unselected area stays visibly dim');
      assert.equal(dim, pixel(baseline[i], 250, 145), 'moving the pointer retains a single dim layer');
      assert.equal(pixel(await frame(other), 80, 135), pixel(baseline[1 - i], 80, 135));
      assert.equal(await window.webContents.executeJavaScript('window.result'), undefined);
      // A captured pointer can finish beyond this monitor when the user crosses the seam.
      const endX = i === 0 ? 190 : width + 40;
      input({ type: 'mouseUp', x: endX, y: 180, button: 'left', clickCount: 1 });
      const result = await waitFor(() => window.webContents.executeJavaScript('window.result'), 'Missing capture on release');
      assert.deepEqual(nativeImage.createFromDataURL(result).getSize(), { width: Math.min(endX, width) - 50, height: 80 });
    }
  } finally {
    for (const window of windows) window.destroy();
  }
});

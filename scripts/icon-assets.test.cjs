'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { root, icons, appx, uploads, verifyIconInputs, verifyStagedIcons, checkIco, checkPng } = require('./icon-assets.cjs');
const { extractIcon } = require('./verify-windows-icon.cjs');
const { Data, Resource } = require('resedit');
const { frame, ico, wideTile } = require('./generate-icons.cjs');

const read = name => fs.readFileSync(join(root, name));
const svg = name => read('assets/brand/bugpocket-' + name + '.svg');

test('committed files match direct renders at each target size', () => {
  const hashes = verifyIconInputs();
  assert.equal(Object.keys(hashes).length, 54 + 3);
  const tile = svg('tile');
  for (const [name, sizes] of Object.entries(icons)) {
    const source = name === 'icon.ico' ? tile : svg(name.slice(0, -4));
    const actual = read('build/' + name);
    assert.ok(actual.equals(ico(sizes.map(size => frame(source, size)))), name);
  }
  for (const [name, [w, h]] of Object.entries(appx)) {
    const image = frame(w === h ? tile : wideTile(w, h), w, h);
    assert.ok(read('build/appx/' + name).equals(image.png), name);
  }
  assert.ok(read('build/icon.png').equals(frame(tile, 512).png));
  for (const [name, size] of Object.entries(uploads)) {
    assert.ok(read('release-assets/store/' + name).equals(frame(tile, size).png), name);
  }
});

test('rejects a wrong PNG size, an incorrect ICO directory and a malformed embedded PNG', () => {
  assert.throws(() => checkPng(read('build/icon.png'), 300, 300, 'upload'), /300x300/);
  const bytes = read('build/tray-dark.ico');
  const check = () => checkIco(bytes, icons['tray-dark.ico'], 'tray');
  bytes[6] = 18;
  assert.throws(check, /16px/);
  bytes[6] = 16;
  bytes.writeUInt32BE(18, bytes.readUInt32LE(18) + 16);
  assert.throws(check, /16x16/);
});

test('the shared Windows build edits resources, skips signing and checks the result', () => {
  const { build } = require('../package.json');
  assert.equal(build.win.icon, 'build/icon.ico');
  assert.equal(build.win.signAndEditExecutable, true);
  assert.equal(build.win.signExecutable, false);
  assert.equal(build.afterSign, 'scripts/verify-windows-icon.cjs');
});

test('read the primary icon group by resource ID and reject orphaned or ambiguous frames', () => {
  const source = read('build/icon.ico');
  const entries = [];
  Resource.IconGroupEntry.replaceIconsForResource(entries, 1, 1033, Data.IconFile.from(source).icons.map(i => i.data));
  assert.ok(extractIcon(entries.reverse()).equals(source));
  const group = entries.find(e => e.type === 14);
  assert.throws(() => extractIcon([...entries, { ...group, id: 2 }]), /single Windows icon group/);
  // Leave every PNG intact but make the first frame unreachable.
  new DataView(group.bin).setUint16(6 + 12, 999, true);
  assert.throws(() => extractIcon(entries), /Missing RT_ICON resource 999/);
});

test('staged icons must match their sources and exclude old files and listing artwork', t => {
  const stage = fs.mkdtempSync(join(tmpdir(), 'bug-pocket-icon-test-'));
  t.after(() => fs.rmSync(stage, { recursive: true, force: true }));
  const resources = join(stage, 'resources');
  const destination = join(resources, 'icons');
  fs.mkdirSync(destination, { recursive: true });
  for (const name of Object.keys(icons)) fs.copyFileSync(join(root, 'build', name), join(destination, name));
  function asar(files) {
    const index = Buffer.from(JSON.stringify({ files }));
    const header = Buffer.alloc(16);
    header.writeUInt32LE(index.length, 12);
    fs.writeFileSync(join(resources, 'app.asar'), Buffer.concat([header, index]));
  }
  const check = () => verifyStagedIcons(stage);
  asar({ 'out': { files: { 'favicon.ico': {} } } });
  assert.throws(check, /favicon.ico/);
  asar({ node_modules: { files: { 'favicon.ico': {} } } });
  check();
  for (const name of ['bugpocket-store-logo-300.png', 'icon.ico']) {
    fs.writeFileSync(join(resources, name), 'unexpected');
    assert.throws(check, /Excluded icon/);
    fs.unlinkSync(join(resources, name));
  }
  fs.copyFileSync(join(destination, 'tray-dark.ico'), join(destination, 'tray-light.ico'));
  assert.throws(check, /differs/);
  fs.unlinkSync(join(destination, 'tray-light.ico'));
  assert.throws(check, /ENOENT/);
});

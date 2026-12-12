'use strict';

// Shared by the generator, the Store input guard and the read-only release checks.
// No renderer, Electron or native modules are needed to inspect the committed files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { createHash } = require('node:crypto');

const root = resolve(__dirname, '..');
const traySizes = [16, 20, 24, 32, 40, 48];
const icons = {
  'icon.ico': [...traySizes, 64, 96, 128, 256],
  'tray-light.ico': traySizes,
  'tray-dark.ico': traySizes
};
const targets = [16, 20, 24, 30, 32, 36, 40, 44, 48, 60, 64, 72, 80, 96, 256];
const appx = {};
for (const [name, width, height] of [
  ['Square44x44Logo', 44, 44], ['Square150x150Logo', 150, 150],
  ['Wide310x150Logo', 310, 150], ['StoreLogo', 50, 50]
]) {
  appx[name + '.png'] = [width, height];
  for (const scale of [100, 125, 150, 200, 400]) {
    appx[`${name}.scale-${scale}.png`] = [width, height].map(n => Math.round(n * scale / 100));
  }
}
for (const size of targets) {
  for (const suffix of ['', '_altform-unplated']) {
    appx[`Square44x44Logo.targetsize-${size}${suffix}.png`] = [size, size];
  }
}
const uploads = {
  'bugpocket-store-logo-300.png': 300,
  'bugpocket-store-logo-1080.png': 1080
};
const retired = [
  'assets/icon.ico', 'build/installerIcon.ico', 'build/uninstallerIcon.ico',
  'resources/bug-pocket-icon.png', 'src/renderer/public/favicon.ico', 'src/renderer/public/favicon.png',
  'src/renderer/src/assets/bug-pocket-icon.png', 'src/renderer/src/assets/bug-pocket-brand.svg'
];

function checkPng(bytes, width, height, name) {
  assert.ok(bytes.length >= 45 && bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452' &&
    bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height &&
    bytes[24] === 8 && bytes[25] === 6 && bytes.subarray(-8, -4).toString('ascii') === 'IEND',
    `Expected ${width}x${height} RGBA PNG in ${name}`);
}

function checkIco(bytes, sizes, name) {
  assert.ok(bytes.length >= 6 && bytes.readUInt16LE(0) === 0 && bytes.readUInt16LE(2) === 1 && bytes.readUInt16LE(4) === sizes.length,
    `Invalid ICO header or frame count in ${name}`);
  let next = 6 + sizes.length * 16;
  for (const [index, size] of sizes.entries()) {
    const at = 6 + index * 16;
    assert.ok(bytes.length >= next && (bytes[at] || 256) === size && (bytes[at + 1] || 256) === size &&
      bytes.readUInt16LE(at + 4) === 1 && bytes.readUInt16LE(at + 6) === 32 &&
      bytes.readUInt32LE(at + 12) === next, `Invalid ${size}px ICO entry in ${name}`);
    const end = next + bytes.readUInt32LE(at + 8);
    checkPng(bytes.subarray(next, end), size, size, name);
    next = end;
  }
  assert.equal(next, bytes.length, `Incorrect ICO length in ${name}`);
}

function verifyIconInputs(project = root) {
  const hashes = {};
  const read = (file, destination) => {
    const bytes = fs.readFileSync(join(project, file));
    if (destination) hashes[destination] = createHash('sha256').update(bytes).digest('hex');
    return bytes;
  };
  for (const file of retired) assert.ok(!fs.existsSync(join(project, file)), 'Retired icon present: ' + file);
  checkPng(read('build/icon.png'), 512, 512, 'build/icon.png');
  for (const [name, sizes] of Object.entries(icons)) {
    checkIco(read('build/' + name, 'app/resources/icons/' + name), sizes, name);
  }
  for (const [name, dimensions] of Object.entries(appx)) {
    checkPng(read('build/appx/' + name, 'assets/' + name), ...dimensions, name);
  }
  for (const [name, size] of Object.entries(uploads)) {
    checkPng(read('release-assets/store/' + name), size, size, name);
  }
  for (const size of targets) {
    const stem = 'assets/Square44x44Logo.targetsize-' + size;
    assert.equal(hashes[stem + '.png'], hashes[stem + '_altform-unplated.png'], 'Unplated tile differs: ' + size);
  }
  return hashes;
}

// app.asar contains Vite output. Read only its file index, without loading packaged code.
function checkAsarIndex(index) {
  function visit(files) {
    for (const [name, entry] of Object.entries(files)) {
      if (entry.files) visit(entry.files);
      else assert.ok(!forbidden.has(name.toLowerCase()), 'Excluded icon in app.asar: ' + name);
    }
  }
  // Dependencies can ship unrelated favicons (for example @supabase/phoenix).
  const { node_modules, ...application } = index.files;
  visit(application);
}

const forbidden = new Set([...retired, ...Object.keys(uploads)].map(file => file.split('/').at(-1).toLowerCase()));

function verifyStagedIcons(appOutDir, project = root) {
  const hashes = verifyIconInputs(project);
  const resources = join(appOutDir, 'resources');
  for (const name of Object.keys(icons)) {
    const file = join(resources, 'icons', name);
    const bytes = fs.readFileSync(file);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes['app/resources/icons/' + name],
      'Staged icon differs from build: ' + name);
  }
  for (const entry of fs.readdirSync(appOutDir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() || !forbidden.has(entry.name.toLowerCase())) continue;
    assert.equal(join(entry.parentPath, entry.name), join(resources, 'icons', 'icon.ico'),
      'Excluded icon in staged application: ' + entry.name);
  }
  const fd = fs.openSync(join(resources, 'app.asar'), 'r');
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header);
    const length = header.readUInt32LE(12);
    assert.ok(length > 0 && length <= 16 * 1024 * 1024, 'Invalid app.asar index length');
    const index = Buffer.alloc(length);
    fs.readSync(fd, index);
    checkAsarIndex(JSON.parse(index.toString('utf8')));
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { root, icons, appx, uploads, retired, checkPng, checkIco, verifyIconInputs, verifyStagedIcons };

if (require.main === module) {
  console.log(JSON.stringify({ hashes: verifyIconInputs(), forbidden: [...forbidden] }));
}

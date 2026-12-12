'use strict';

const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { Resvg } = require('@resvg/resvg-js');
const { root, icons, appx, uploads, verifyIconInputs } = require('./icon-assets.cjs');

const artwork = name => readFileSync(join(root, 'assets/brand/bugpocket-' + name + '.svg'), 'utf8');
const tile = artwork('tile');
const options = { font: { loadSystemFonts: false }, shapeRendering: 2 };
const render = (svg, width) => new Resvg(svg, { ...options, fitTo: { mode: 'width', value: width } }).render();

function write(file, bytes) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

// Measure the tile group including the stroke. Keep its paths and transform intact.
const mark = tile.match(/<g .*<\/g>/)[0];
const bounds = new Resvg(tile.replace(/<rect [^>]*\/>/, ''), options).getBBox();
function wideTile(width, height) {
  const scale = 0.6 * height / bounds.height;
  const x = width / 2 - (bounds.x + bounds.width / 2) * scale;
  const y = height / 2 - (bounds.y + bounds.height / 2) * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#022F63"/>
    <g transform="translate(${x} ${y}) scale(${scale})">${mark}</g></svg>`;
}

function ico(frames) {
  const directory = Buffer.alloc(6 + 16 * frames.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [index, { width, png }] of frames.entries()) {
    const entry = 6 + 16 * index;
    directory[entry] = directory[entry + 1] = width === 256 ? 0 : width;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  return Buffer.concat([directory, ...frames.map(frame => frame.png)]);
}

// The NSIS sidebar used to contain the retired illustration. Keep the existing
// 150x57 wordmark at native size and add a 128px tile on a white 24-bit BMP.
function sidebar() {
  const header = readFileSync(join(root, 'build/installerHeader.bmp'));
  const width = 164, height = 314, stride = width * 3;
  const bmp = Buffer.alloc(54 + stride * height, 255);
  header.copy(bmp, 0, 0, 54);
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(width, 18);
  bmp.writeUInt32LE(height, 22);
  for (let row = 0; row < 57; row++) {
    const start = 54 + row * 452; // 150 BGR pixels and two bytes of row padding
    header.copy(bmp, 54 + (row + 52) * stride + 7 * 3, start, start + 450);
  }
  const pixels = new Resvg(tile, { ...options, background: '#FFFFFF', fitTo: { mode: 'width', value: 128 } }).render().pixels;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const src = (y * 128 + x) * 4;
      const dst = 54 + (height - 1 - 65 - y) * stride + (18 + x) * 3;
      bmp[dst] = pixels[src + 2];
      bmp[dst + 1] = pixels[src + 1];
      bmp[dst + 2] = pixels[src];
    }
  }
  return bmp;
}

function frame(svg, width, height = width) {
  return { width, height, png: render(svg, width).asPng() };
}

function generate() {
  const groups = {};
  for (const [name, sizes] of Object.entries(icons)) {
    const svg = name === 'icon.ico' ? tile : artwork(name.slice(0, -4));
    const frames = sizes.map(size => frame(svg, size));
    write('build/' + name, ico(frames));
    groups[name] = frames;
  }
  write('build/installerSidebar.bmp', sidebar());
  const app = frame(tile, 512);
  write('build/icon.png', app.png);
  groups['icon.png'] = [app];
  for (const [name, [width, height]] of Object.entries(appx)) {
    const image = frame(width === height ? tile : wideTile(width, height), width, height);
    write('build/appx/' + name, image.png);
    // The four base files match scale-100. Both targetsize variants are identical.
    if (name.includes('.scale-') || name.endsWith('_altform-unplated.png')) {
      const key = name.includes('.targetsize-') ? 'Target sizes' : name.split('.')[0];
      (groups[key] ??= []).push(image);
    }
  }
  groups['Partner Center'] = [];
  for (const [name, size] of Object.entries(uploads)) {
    const image = frame(tile, size);
    write('release-assets/store/' + name, image.png);
    groups['Partner Center'].push(image);
  }
  verifyIconInputs();
  for (const theme of ['light', 'dark']) {
    groups['Mark / ' + theme] = [34, 44].map(size => frame(artwork('mark-' + theme), size));
  }
  return groups;
}

if (require.main === module) {
  const groups = generate();
  const sheet = require('./icon-contact-sheet.cjs')(groups);
  write('docs/evidence/icons/contact-sheet.png', sheet);
  console.log('Generated desktop, tray, 54 AppX and two Partner Center assets plus the contact sheet.');
}
module.exports = { generate, frame, ico, wideTile };

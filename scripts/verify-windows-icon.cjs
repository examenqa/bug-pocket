'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { NtExecutable, NtExecutableResource, Resource } = require('resedit');
const { checkIco, icons } = require('./icon-assets.cjs');

// Follow the primary RT_GROUP_ICON references. Searching for PNG bytes alone
// would also accept orphaned images, a broken directory or another default icon.
function extractIcon(entries) {
  const groups = entries.filter(entry => entry.type === 14);
  assert.equal(groups.length, 1, 'Expected a single Windows icon group');
  const group = groups[0];
  const dir = Buffer.from(group.bin);
  const count = dir.readUInt16LE(4);
  assert.equal(dir.length, 6 + count * 14, 'Invalid Windows icon group length');
  const header = Buffer.alloc(6 + count * 16);
  dir.copy(header, 0, 0, 6);
  const images = [];
  let offset = header.length;
  for (let i = 0; i < count; i++) {
    const src = 6 + 14 * i;
    const dst = 6 + 16 * i;
    const id = dir.readUInt16LE(src + 12);
    const image = entries.find(entry => entry.type === 3 && entry.id === id && entry.lang === group.lang);
    assert.ok(image, 'Missing RT_ICON resource ' + id);
    assert.equal(image.bin.byteLength, dir.readUInt32LE(src + 8), 'Wrong RT_ICON length for ' + id);
    // An ICO entry replaces the group entry's 16-bit resource ID with a file offset.
    dir.copy(header, dst, src, src + 12);
    header.writeUInt32LE(offset, dst + 12);
    images.push(Buffer.from(image.bin));
    offset += image.bin.byteLength;
  }
  return Buffer.concat([header, ...images]);
}

function verifyWindowsIcon(file, project = resolve(__dirname, '..'), appInfo) {
  const exe = NtExecutable.from(readFileSync(file));
  const { entries } = NtExecutableResource.from(exe);
  const actual = extractIcon(entries);
  checkIco(actual, icons['icon.ico'], file);
  assert.ok(actual.equals(readFileSync(join(project, 'build/icon.ico'))), 'Embedded icon mismatch in ' + file);
  const [info] = Resource.VersionInfo.fromEntries(entries);
  const [lang] = info.getAllLanguagesForStringValues();
  const strings = info.getStringValues(lang);
  const metadata = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
  assert.equal(strings.ProductName, metadata.build.productName);
  const version = appInfo?.shortVersion || appInfo?.buildVersion || metadata.version;
  assert.equal(strings.FileVersion, version, 'Unexpected Windows file version');
  return { file, version: strings.FileVersion, sizes: icons['icon.ico'],
    iconSha256: createHash('sha256').update(actual).digest('hex') };
}

// Builder 26.18.1 emits afterSign after the resource edit even with signing off.
// afterPack runs too early to inspect the final Windows resources.
module.exports = async function verifyAfterEdit({ electronPlatformName, packager, appOutDir }) {
  if (electronPlatformName !== 'win32') return;
  const file = join(appOutDir, packager.appInfo.productFilename + '.exe');
  console.log('[windows-icon]', JSON.stringify(verifyWindowsIcon(file, packager.projectDir, packager.appInfo)));
};
module.exports.extractIcon = extractIcon;
module.exports.verifyWindowsIcon = verifyWindowsIcon;

if (require.main === module) console.log(JSON.stringify(verifyWindowsIcon(process.argv[2]), null, 2));

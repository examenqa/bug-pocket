// Store-only configuration for the pinned electron-builder 26.18.1.
// Do not load this file or run the builder in the regular account.
// package.json's default NSIS configuration and version remain unchanged.
const { existsSync, statSync } = require('node:fs');
const { join } = require('node:path');
const metadata = require('./package.json');
const base = metadata.build;

// Store v1 supports Windows 10 22H2 and later.
// MaxVersionTested is a compatibility declaration, not an installation ceiling.
const windowsRequirements = {
  minVersion: '10.0.19045.0',
  maxVersionTested: '10.0.26300.0'
};

const { verifyIconInputs } = require('./scripts/icon-assets.cjs');

function requireStoreInputs() {
  const missing = [];
  for (const field of ['minVersion', 'maxVersionTested']) {
    const value = windowsRequirements[field];
    if (typeof value !== 'string' || !/^10\.0\.\d+\.\d+$/.test(value)) {
      missing.push(`Windows ${field}`);
    }
  }

  verifyIconInputs();

  if (!existsSync(join(__dirname, 'build', 'appx-startup.xml'))) {
    missing.push('build/appx-startup.xml');
  }
  const bridgePath = join(__dirname, 'native', 'store-startup', 'build', 'Release', 'bug_pocket_store_startup.node');
  if (!existsSync(bridgePath) || !statSync(bridgePath).isFile() || statSync(bridgePath).size === 0) {
    missing.push('Store startup native bridge (authorised QA compilation and acceptance pending)');
  }
  if (missing.length !== 0) {
    throw new Error(
      'Store packaging prerequisites remain unresolved: ' + missing.join('; ') +
      '. See docs/store-appx-packaging.txt. Do not use builder defaults or sample artwork.'
    );
  }
}

// A config-load guard also covers --prepackaged, which bypasses beforePack.
// It reads only these fixed local build inputs; no hooks, tools or network run here.
// Header/dimension checks are not a full PNG decoder or artwork/Windows acceptance.
requireStoreInputs();

module.exports = {
  ...base,
  // Store-only. Builder 26.18.1 passes this version and the target platform/arch
  // to its alternate-FFmpeg injector before signing. No binary is acquired here.
  electronVersion: metadata.devDependencies.electron,
  downloadAlternateFFmpeg: true,
  // The shared win settings edit the EXE without signing. The base afterSign
  // hook checks the final resource group after builder has applied that edit.
  afterPack: './scripts/prepare-store-notices.cjs',
  extraMetadata: {
    ...base.extraMetadata,
    version: '1.1.1'
  },
  directories: {
    ...base.directories,
    output: 'release-store'
  },
  // This bridge is Store-only and remains outside ASAR. Preserve the existing
  // SQLite unpack/rebuild rules, resources, preload repair and afterPack hook.
  extraResources: [
    ...(base.extraResources || []),
    {
      from: 'native/store-startup/build/Release/bug_pocket_store_startup.node',
      to: 'store-startup/bug_pocket_store_startup.node'
    }
  ],
  win: {
    ...base.win,
    target: [{ target: 'appx', arch: ['x64'] }],
    artifactName: 'Bug-Pocket-Store-${version}-${arch}.${ext}'
  },
  appx: {
    identityName: 'ExamenQA.BugPocket',
    publisher: 'CN=8D9BF560-2073-427E-9DB1-92BB6AB1F379',
    publisherDisplayName: 'Examen QA',
    displayName: 'Bug Pocket',
    applicationId: 'BugPocket',
    languages: ['en-US'],
    capabilities: ['runFullTrust'],
    setBuildNumber: false,
    addAutoLaunchExtension: false,
    customExtensionsPath: 'build/appx-startup.xml',
    ...windowsRequirements
  }
};

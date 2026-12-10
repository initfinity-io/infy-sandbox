#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Compiles the CLI into single-file binaries with Bun, one per platform, named the way `initfinity self-update`
// expects (packages/cli/src/install.ts assetName). Run `pnpm --filter @initfinity/cli build` first.
//
//   node scripts/release/build-binaries.mjs --version 0.2.0 --out dist/release [--targets native|all|linux-x64,...]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { combinedLicenses } from './licenses.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const version = flag('version');
if (!version) throw new Error('--version is required');
const out = path.resolve(root, flag('out', 'dist/release'));

// Bun target -> the platform description assetName() takes.
const TARGETS = {
  'linux-x64': { bun: 'bun-linux-x64', platform: 'linux', arch: 'x64', musl: false },
  'linux-arm64': { bun: 'bun-linux-arm64', platform: 'linux', arch: 'arm64', musl: false },
  'linux-x64-musl': { bun: 'bun-linux-x64-musl', platform: 'linux', arch: 'x64', musl: true },
  'linux-arm64-musl': { bun: 'bun-linux-arm64-musl', platform: 'linux', arch: 'arm64', musl: true },
  'darwin-x64': { bun: 'bun-darwin-x64', platform: 'darwin', arch: 'x64', musl: false },
  'darwin-arm64': { bun: 'bun-darwin-arm64', platform: 'darwin', arch: 'arm64', musl: false },
  'windows-x64': { bun: 'bun-windows-x64', platform: 'win32', arch: 'x64', musl: false },
};
const wanted = flag('targets', 'all');
const nativeKey = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
const keys = wanted === 'all' ? Object.keys(TARGETS) : wanted === 'native' ? [nativeKey] : wanted.split(',');
for (const k of keys) if (!TARGETS[k]) throw new Error(`Unknown target "${k}". Known: ${Object.keys(TARGETS).join(', ')}`);

const { assetName } = await import(pathToFileURL(path.join(root, 'packages/cli/dist/install.js')).href);
mkdirSync(out, { recursive: true });

for (const key of keys) {
  const t = TARGETS[key];
  const name = assetName(version, t);
  const result = spawnSync(
    'bun',
    [
      'build', '--compile', '--minify',
      `--target=${t.bun}`,
      // A binary run inside someone's project must not pick up that project's .env or bunfig.toml.
      '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig',
      // Bun fills these in with the build machine's folders, which would ship inside the binary. Nothing can be
      // loaded from there on a user's machine anyway.
      '--define', '__dirname="/"', '--define', '__filename=undefined',
      path.join(root, 'scripts/release/binary-entry.mjs'),
      '--outfile', path.join(out, name),
    ],
    { stdio: 'inherit', cwd: root },
  );
  if (result.status !== 0) throw new Error(`bun build failed for ${key}`);
  console.log(`built ${name}`);
}
// Named initfinity-* so it is uploaded, checksummed and signed with the binaries.
const licenses = `initfinity-${version}-LICENSES.txt`;
writeFileSync(path.join(out, licenses), combinedLicenses());
console.log(`wrote ${licenses}`);

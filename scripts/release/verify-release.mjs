#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Verifies a release directory the way an installed CLI will: signed checksums, trusted comment, every file's
// hash. Uses the built CLI's own verifier and its built-in key list, so a wrong key or a mis-signed release
// fails here, before anything is uploaded.
//   node scripts/release/verify-release.mjs dist/release 0.2.0
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const [dir, version] = process.argv.slice(2);
if (!dir || !version) throw new Error('usage: verify-release.mjs <dir> <version>');
const dist = (f) => import(pathToFileURL(path.join(root, 'packages/cli/dist', f)).href);
const { downloadVerified } = await dist('release.js');
const { RELEASE_PUBLIC_KEYS } = await dist('release-keys.js');

const files = readdirSync(dir).filter((f) => f.startsWith('initfinity-'));
const fetchLocal = async (url) => {
  const file = path.join(dir, decodeURIComponent(url.split('/').pop()));
  try {
    return new Response(readFileSync(file));
  } catch {
    return new Response('', { status: 404 });
  }
};
for (const asset of files) {
  await downloadVerified({ fetch: fetchLocal, releaseBase: 'https://release.local', version, asset, keys: RELEASE_PUBLIC_KEYS });
  console.log(`ok  ${asset}`);
}

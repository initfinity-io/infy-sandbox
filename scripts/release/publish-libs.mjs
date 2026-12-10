#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Publishes the tarballs pack-libs.mjs wrote, in its order. A version that is already on npm is skipped, so a
// failed release can be run again.
//   node scripts/release/publish-libs.mjs <dir> [--dry-run] [--no-provenance]
// Provenance needs the release workflow; use --no-provenance for the first, manual publish of a new package.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = (args) => spawnSync('npm', args, { encoding: 'utf8' });

/** Whether `name@version` is on the registry. Any answer other than yes or "not found" is an error. */
export function isPublished(name, version, npm = run) {
  const r = npm(['view', `${name}@${version}`, 'version']);
  if (r.status === 0) return r.stdout.trim() !== '';
  if (/\bE404\b/.test(r.stderr)) return false;
  throw new Error(`Could not ask the registry about ${name}@${version}:\n${r.stderr}`);
}

export function publishArgs(file, version, { dryRun = false, provenance = true } = {}) {
  const args = ['publish', file, '--access', 'public', '--tag', version.includes('-') ? 'next' : 'latest'];
  if (dryRun) args.push('--dry-run');
  else if (provenance) args.push('--provenance');
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir || dir.startsWith('--')) throw new Error('usage: publish-libs.mjs <dir> [--dry-run] [--no-provenance]');
  const dryRun = process.argv.includes('--dry-run');
  const provenance = !process.argv.includes('--no-provenance');
  for (const { name, version, file } of JSON.parse(readFileSync(path.join(dir, 'order.json'), 'utf8'))) {
    if (isPublished(name, version)) {
      console.log(`skipped ${name}@${version}: already published`);
      continue;
    }
    const r = spawnSync('npm', publishArgs(path.resolve(dir, file), version, { dryRun, provenance }), { stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
    console.log(`${dryRun ? 'would publish' : 'published'} ${name}@${version}`);
  }
}

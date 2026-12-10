#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Reproducible-build check for the engine packages: builds each one twice from a clean dist and compares the
// sha256 of the packed tarball. Prints a table and exits 1 on any difference.
//   node scripts/release/repro-check.mjs [package-dir ...]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const ENGINE = ['flow-schema', 'node-api', 'runtime', 'nodes-std', 'host-node', 'toolchain', 'fdl', 'sdk', 'client', 'catalog', 'plugin-sdk', 'cli'];
const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ENGINE.map((n) => path.join('packages', n));

const packOnce = (dir) => {
  const abs = path.resolve(root, dir);
  rmSync(path.join(abs, 'dist'), { recursive: true, force: true });
  execFileSync('pnpm', ['--dir', abs, 'run', 'build'], { stdio: 'ignore' });
  const out = mkdtempSync(path.join(tmpdir(), 'repro-'));
  try {
    execFileSync('pnpm', ['--dir', abs, 'pack', '--pack-destination', out], { stdio: 'ignore' });
    const file = readdirSync(out).find((f) => f.endsWith('.tgz'));
    return createHash('sha256').update(readFileSync(path.join(out, file))).digest('hex');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
};

let bad = 0;
for (const dir of dirs) {
  const a = packOnce(dir);
  const b = packOnce(dir);
  const same = a === b;
  if (!same) bad++;
  console.log(`${same ? 'same  ' : 'DIFFER'} ${dir} ${a.slice(0, 12)} ${b.slice(0, 12)}`);
}
if (bad) { console.error(`${bad} package(s) are not reproducible`); process.exit(1); }

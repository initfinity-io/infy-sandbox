#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Packs the scoped libraries in dependency order, after the same content scan `guard:public --tarball` runs.
// Writes the tarballs and `order.json`, which publish-libs.mjs follows. The workspace must already be built.
//   node scripts/release/pack-libs.mjs <out-dir>
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRIVATE_SHIPPED, SHIPPED_PACKAGES, checkTarballs } from '../guards/public-packages.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** The published library folders, each after every library it needs at install time. */
export function libraryOrder(rootDir = root, folders = SHIPPED_PACKAGES.filter((p) => !PRIVATE_SHIPPED.includes(p))) {
  const manifests = new Map(folders.map((folder) => [folder, JSON.parse(readFileSync(path.join(rootDir, 'packages', folder, 'package.json'), 'utf8'))]));
  const folderOf = new Map([...manifests].map(([folder, pkg]) => [pkg.name, folder]));
  const order = [];
  const visiting = new Set();
  const visit = (folder) => {
    if (order.some((o) => o.folder === folder)) return;
    if (visiting.has(folder)) throw new Error(`Dependency cycle at ${folder}`);
    visiting.add(folder);
    const pkg = manifests.get(folder);
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies })) {
      if (folderOf.has(dep)) visit(folderOf.get(dep));
    }
    visiting.delete(folder);
    order.push({ folder, name: pkg.name, version: pkg.version, file: `${pkg.name.replace('@', '').replace('/', '-')}-${pkg.version}.tgz` });
  };
  for (const folder of folders) visit(folder);
  return order;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('usage: pack-libs.mjs <out-dir>');
  const out = path.resolve(process.argv[2]);
  const order = libraryOrder();
  const problems = checkTarballs({ build: false, packages: order.map((o) => o.folder) });
  if (problems.length) {
    console.error(`Packing blocked, ${problems.length} problem(s):\n${problems.map((p) => '  ' + p).join('\n')}`);
    process.exit(1);
  }
  mkdirSync(out, { recursive: true });
  for (const { folder, file } of order) {
    // pnpm replaces `workspace:*` with the real versions; npm would not.
    execFileSync('pnpm', ['pack', '--pack-destination', out], { cwd: path.join(root, 'packages', folder), stdio: ['ignore', 'ignore', 'inherit'] });
    if (!existsSync(path.join(out, file))) throw new Error(`Expected ${file} in ${out}`);
  }
  writeFileSync(path.join(out, 'order.json'), JSON.stringify(order, null, 2) + '\n');
  console.log(`packed ${order.length} libraries: ${order.map((o) => `${o.name}@${o.version}`).join(', ')}`);
}

#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Writes a CycloneDX 1.6 SBOM for a release: the CLI, everything its bundle inlines (the runtime dependencies
// of packages/cli, followed transitively, workspace packages included) and the Bun runtime the binaries embed.
// The file is named initfinity-<version>.sbom.cdx.json so checksums.mjs signs it with the other assets.
//   node scripts/release/sbom.mjs --version 0.2.0 --bun 1.4.4 --out dist/release
//   node scripts/release/sbom.mjs --version 0.1.0 --name initfinity-engine --packages flow-schema,runtime --out dist/engine
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIST_LICENSE } from './licenses.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const version = flag('version');
if (!version) throw new Error('--version is required');
const bun = flag('bun');
const out = path.resolve(root, flag('out', 'dist/release'));
const only = flag('packages'); // comma list of package folders; the engine release lists the packages it packs
const name = flag('name', 'initfinity');
const cliDir = path.join(root, 'packages/cli');

const readPkg = (dir) => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
const find = (from, name) => {
  // Walk up node_modules like Node does; package.json may not be exported, so read the folder directly.
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'));
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (dir === path.dirname(dir)) throw new Error(`Cannot resolve ${name} from ${from}`);
  }
};

// CycloneDX takes a single SPDX id and a compound expression in different shapes.
const licensesOf = (spdx) => [/\s/.test(spdx) ? { expression: spdx.replace(/^\((.*)\)$/, '$1') } : { license: { id: spdx } }];

const components = new Map();
const edges = new Map();
const walk = (link) => {
  const dir = realpathSync(link); // pnpm links packages; resolve siblings from the real folder
  const pkg = readPkg(dir);
  const ref = `pkg:npm/${pkg.name.replace('@', '%40')}@${pkg.version}`;
  if (components.has(ref)) return ref;
  components.set(ref, {
    type: 'library',
    'bom-ref': ref,
    name: pkg.name,
    version: pkg.version,
    purl: ref,
    ...(pkg.license ? { licenses: licensesOf(pkg.license) } : {}),
  });
  const deps = [];
  for (const dep of Object.keys(pkg.dependencies ?? {})) deps.push(walk(find(dir, dep)));
  edges.set(ref, deps);
  return ref;
};

const cli = readPkg(cliDir);
const rootRef = `pkg:npm/${name}@${version}`;
const direct = only
  ? only.split(',').map((d) => walk(path.join(root, 'packages', d)))
  : Object.keys(cli.dependencies ?? {}).map((d) => walk(find(cliDir, d)));
if (bun) {
  const ref = `pkg:generic/bun@${bun}`;
  components.set(ref, { type: 'framework', 'bom-ref': ref, name: 'bun', version: bun, purl: ref, description: 'JavaScript runtime embedded in the standalone binaries (not in the npm package)', licenses: [{ license: { id: 'MIT' } }] });
  edges.set(ref, []);
}

const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: { type: 'application', 'bom-ref': rootRef, name, version, purl: rootRef, licenses: licensesOf(DIST_LICENSE) },
  },
  components: [...components.values()].sort((a, b) => a.name.localeCompare(b.name)),
  dependencies: [
    { ref: rootRef, dependsOn: [...direct, ...(bun ? [`pkg:generic/bun@${bun}`] : [])] },
    ...[...edges].map(([ref, dependsOn]) => ({ ref, dependsOn })),
  ],
};
mkdirSync(out, { recursive: true });
const file = path.join(out, `${name}-${version}.sbom.cdx.json`);
writeFileSync(file, JSON.stringify(bom, null, 2) + '\n');
console.log(`sbom: ${components.size} components -> ${path.relative(root, file)}`);

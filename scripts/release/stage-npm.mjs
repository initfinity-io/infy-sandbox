#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Builds the publishable `initfinity` npm package in a clean folder: the esbuild bundle (the CLI and everything it
// depends on are inlined), the node catalogs, licenses, and a package.json with no dependencies. The workspace
// package is `@initfinity/cli` and private; this folder is what actually gets published.
//   node scripts/release/stage-npm.mjs dist/npm
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanDirectory } from '../guards/public-packages.mjs';
import { DIST_LICENSE, licenseFiles } from './licenses.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = path.resolve(root, process.argv[2] ?? 'dist/npm');
const cli = path.join(root, 'packages/cli');
const src = JSON.parse(readFileSync(path.join(cli, 'package.json'), 'utf8'));

if (!existsSync(path.join(cli, 'dist/bundle/main.js'))) throw new Error('Run `pnpm --filter @initfinity/cli build` first');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

cpSync(path.join(cli, 'bin'), path.join(out, 'bin'), { recursive: true });
cpSync(path.join(cli, 'dist/bundle'), path.join(out, 'dist/bundle'), { recursive: true });
mkdirSync(path.join(out, 'data'));
for (const f of readdirSync(path.join(root, 'packages/catalog/data')).filter((n) => /^catalog(\.[a-z]{2})?\.json$/.test(n))) {
  cpSync(path.join(root, 'packages/catalog/data', f), path.join(out, 'data', f));
}
const licenses = licenseFiles();
for (const [f, text] of Object.entries(licenses)) writeFileSync(path.join(out, f), text);

const pkg = {
  name: 'initfinity',
  version: src.version,
  description: 'Command line for Initfinity flows: run, test, check, format, diff and plan FDL files, search the node catalog, and give coding agents the same tools over MCP.',
  license: DIST_LICENSE,
  type: 'module',
  bin: { initfinity: './bin/initfinity.js', infy: './bin/initfinity.js' },
  files: ['bin', 'dist/bundle', 'data', ...Object.keys(licenses)],
  engines: { node: '>=22' },
  repository: { type: 'git', url: 'git+https://github.com/initfinity-io/infy.git' },
  homepage: 'https://initfinity.io',
  keywords: ['initfinity', 'flows', 'fdl', 'cli', 'mcp', 'workflow'],
  publishConfig: { access: 'public' },
};
writeFileSync(path.join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
writeFileSync(
  path.join(out, 'README.md'),
  `# initfinity\n\nCommand line for [Initfinity](https://initfinity.io) flows.\n\n\`\`\`sh\nnpx initfinity --help\nnpm install -g initfinity   # also installs the short alias: infy\n\`\`\`\n\nRun \`initfinity docs search "<question>"\` for the bundled documentation. Code: Apache-2.0, with the flow runtime components under FSL-1.1-ALv2 (see NOTICE, LICENSE and LICENSE-FSL). Catalog data: Initfinity Catalog Data License (see DATA-LICENSE).\n`,
);
// Nothing closed, internal or secret may be in what gets published (the same scan `pnpm guard:public` runs).
const problems = scanDirectory(out, { label: 'staged' });
if (problems.length) {
  rmSync(out, { recursive: true, force: true });
  console.error(`Staging blocked, ${problems.length} problem(s):\n${problems.map((p) => '  ' + p).join('\n')}`);
  process.exit(1);
}
console.log(`staged ${pkg.name}@${pkg.version} in ${path.relative(root, out)}`);

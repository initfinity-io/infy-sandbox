#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

// Start-up matters for a CLI that agents call in loops: reuse compiled code between runs.
createRequire(import.meta.url)('node:module').enableCompileCache?.();

// `dist/bundle` is the packed build (`pnpm build`); `dist` alone is the plain tsc output.
const dir = existsSync(new URL('../dist/bundle/main.js', import.meta.url)) ? '../dist/bundle/' : '../dist/';
const argv = process.argv.slice(2);
if (argv.length === 1 && argv[0] === '--version') {
  const { CLI_VERSION } = await import(dir + 'version.js');
  process.stdout.write(CLI_VERSION + '\n');
} else {
  const { main } = await import(dir + 'main.js');
  process.exitCode = await main(argv);
}

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Starts a real VS Code with the extension and the built CLI, then runs suite.cjs inside it.
// Usage: pnpm test:e2e   (set VSCODE_PATH to use an installed VS Code instead of downloading one)
import { runTests } from '@vscode/test-electron';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionDevelopmentPath = path.resolve(here, '../..');
const cliBin = process.env.E2E_BIN ?? path.resolve(extensionDevelopmentPath, '../cli/bin/initfinity.js');
if (!existsSync(path.resolve(extensionDevelopmentPath, '../cli/dist/main.js')) && !existsSync(path.resolve(extensionDevelopmentPath, '../cli/dist/bundle'))) {
  console.error('Build the CLI first: pnpm --filter @initfinity/cli build');
  process.exit(1);
}

const work = mkdtempSync(path.join(tmpdir(), 'initfinity-e2e-'));
cpSync(path.join(here, 'fixture'), work, { recursive: true });
mkdirSync(path.join(work, '.vscode'));
writeFileSync(path.join(work, '.vscode/settings.json'), JSON.stringify({ 'initfinity.path': cliBin, 'security.workspace.trust.enabled': false }));

// A binary .flob for the read-only viewer check, made with the CLI under test.
writeFileSync(path.join(work, 'ok.fdl'), '#fdl 1\nflow "Ok"\na(std.const) value=1\n');
execFileSync(process.execPath, [cliBin, 'convert', path.join(work, 'ok.fdl'), '--out', path.join(work, 'ok.flob')], { stdio: 'inherit' });

try {
  await runTests({
    ...(process.env.VSCODE_PATH ? { vscodeExecutablePath: process.env.VSCODE_PATH } : {}),
    extensionDevelopmentPath,
    extensionTestsPath: path.join(here, 'suite.cjs'),
    launchArgs: [work, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', path.join(work, '.user-data')],
    extensionTestsEnv: { INITFINITY_E2E_DIR: work },
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const built = existsSync(new URL('../dist/bundle/main.js', import.meta.url));
const FLOW = '#fdl 1\nflow "T" id=t\na(std.const) value=4\nc(std.code) outputs=`["n:number"]` source="return { n: inputs.in * 2 };"\n\na.out -> c.in\n';

// Runs only after `pnpm build`: the packed CLI must carry the sandbox worker and its wasm, or std.code cannot run.
describe.skipIf(!built)('the packed CLI', () => {
  it('runs a flow with a std.code node through the sandbox', () => {
    const dir = mkdtempSync(join(tmpdir(), 'infy-bundle-'));
    writeFileSync(join(dir, 't.fdl'), FLOW);
    const out = JSON.parse(execFileSync('node', [fileURLToPath(new URL('../bin/initfinity.js', import.meta.url)), 'run', 't.fdl'], { cwd: dir, encoding: 'utf8' }));
    expect(out.data.status).toBe('succeeded');
    expect(out.data.outputs['c.n']).toBe(8);
  });
});

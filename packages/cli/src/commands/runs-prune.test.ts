// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry } from './index.js';
import { testContext } from '../testing.js';

const reg = createRegistry();
function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'infy-prune-'));
  const runs = path.join(dir, '.infy', 'runs');
  mkdirSync(runs, { recursive: true });
  const now = Date.now();
  for (const [id, days] of [['new', 1], ['mid', 10], ['old', 40]] as const) {
    const f = path.join(runs, `${id}.jsonl`);
    writeFileSync(f, '{}\n');
    utimesSync(f, new Date(now - days * 86_400_000), new Date(now - days * 86_400_000));
  }
  return { dir, runs, now };
}
const go = async (argv: string[], dir: string, now: number, confirm = false) => {
  const ctx = Object.assign(testContext({}), { cwd: dir, now: () => now, confirm: async () => confirm });
  const r = await reg.run(['runs', 'prune', ...argv], ctx);
  return { exit: r.exit, data: (r.envelope as { data?: any }).data };
};

describe('runs prune', () => {
  it('needs a rule, previews without --yes, and deletes with it', async () => {
    const { dir, runs, now } = setup();
    expect((await go([], dir, now)).exit).toBe(2);
    const preview = await go(['--older-than', '30'], dir, now);
    expect(preview.data.removed.map((r: { id: string }) => r.id)).toEqual(['old']);
    expect(preview.data.applied).toBe(false);
    expect(existsSync(path.join(runs, 'old.jsonl'))).toBe(true);
    const done = await go(['--older-than', '30', '--yes'], dir, now);
    expect(done.data).toMatchObject({ applied: true, kept: 2 });
    expect(existsSync(path.join(runs, 'old.jsonl'))).toBe(false);
  });
  it('--keep leaves the newest runs', async () => {
    const { dir, runs, now } = setup();
    const r = await go(['--keep', '1', '--yes'], dir, now);
    expect(r.data.removed.map((x: { id: string }) => x.id).sort()).toEqual(['mid', 'old']);
    expect(existsSync(path.join(runs, 'new.jsonl'))).toBe(true);
  });
  it('confirmation can say yes', async () => {
    const { dir, now } = setup();
    expect((await go(['--keep', '2'], dir, now, true)).data.applied).toBe(true);
  });
});

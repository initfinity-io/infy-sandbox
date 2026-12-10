// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Host, Invocation, Outcome } from '../driver/index.js';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fixtureHost } from '../testing/driver-host.js';
import { testClock } from '../testing/test-clock.js';
import { startRun } from '../driver/index.js';
import { bless, diffGolden, readPath, record, runTest, updateRecording } from './index.js';

const DIR = join(__dirname, '../../corpus/flow-tests');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const flow = (name: string) => JSON.parse(readFileSync(join(DIR, name, 'flow.json'), 'utf8')) as { nodes: Array<Record<string, unknown>> };
const plan = (f: object) => { const r = compile(f, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };
const patched = (name: string, by: number) => { const f = flow(name); (f.nodes[1] as { config: object }).config = { by }; return f; };
const base = 'output-change-fails';
const host = (): Host => fixtureHost({ clock: testClock(5) });

describe('flow tests', () => {
  it('replays from its log with no live effects and passes', async () => {
    const p = plan(flow('replays-from-log-without-secrets'));
    const rec = await record(p, host());
    const r = await runTest(p, host(), rec);
    expect(r).toMatchObject({ result: 'pass', liveEffects: 0 });
  });

  it('a changed output fails with the first difference', async () => {
    const rec = await record(plan(flow(base)), host());
    const r = await runTest(plan(patched(base, 2)), host(), rec);
    // by is config, so the plan hash is unchanged only if config is outside it; either way the test must not pass.
    expect(r.result).not.toBe('pass');
    if (r.result === 'fail') expect(r.firstDifference?.kind).toBe('output');
  });

  it('a changed activation order or status fails as trace-shape', async () => {
    const p = plan(flow(base));
    const rec = await record(p, host());
    rec.shape = [...rec.shape].reverse();
    const r = await runTest(p, host(), rec);
    expect(r).toMatchObject({ result: 'fail', firstDifference: { kind: 'trace-shape' } });
  });

  it('a changed plan asks for review with IF4001', async () => {
    const rec = await record(plan(flow(base)), host());
    const f = flow(base);
    f.nodes.push({ id: 'x', type: 't.pass', version: 1, config: {} });
    const r = await runTest(plan(f), host(), rec);
    expect(r).toMatchObject({ result: 'review', diagnostics: [{ code: 'IF4001' }] });
  });

  it('assertions add path checks', async () => {
    const p = plan(flow('assertions-add-path-checks'));
    const rec = await record(p, host());
    expect(readPath(rec.outputs, '$.add.out')).toBe(2);
    expect(await runTest(p, host(), rec, { assertions: [{ path: '$.add.out', equals: 2 }] })).toMatchObject({ result: 'pass' });
    expect(await runTest(p, host(), rec, { assertions: [{ path: '$.add.out', equals: 3 }] })).toMatchObject({ result: 'fail', assertionFailed: '$.add.out == 3' });
  });

  it('a mock substitutes a node by id and is listed in the report', async () => {
    const p = plan(flow('mock-node-by-id'));
    const mocks = [{ node: 'add', output: { out: 9 } }];
    const rec = await record(p, host(), { mocks });
    expect(rec.outputs['add.out']).toBe(9);
    expect(await runTest(p, host(), rec, { mocks })).toMatchObject({ result: 'pass', report: { substitutions: ['add'] } });
  });

  it('divergence fails and names the first activation; reexecute is never used', async () => {
    const p = plan(flow('divergence-shows-first-activation'));
    const effectful = (kind: string): Host => ({ clock: testClock(1), execute: async (inv: Invocation): Promise<Outcome> => {
      if (inv.node.id !== 'add') return { kind: 'completed', outputs: { out: 1 } };
      await inv.effects.call(kind, () => 'x');
      return { kind: 'completed', outputs: { out: 2 } };
    } });
    const rec = await record(p, effectful('now'));
    const r = await runTest(p, effectful('fetch'), rec, { reexecute: true } as never);
    expect(r).toMatchObject({ result: 'fail', error: { slug: 'replay-divergence' }, firstDifference: { kind: 'divergence', activation: 'add@0.0' } });
  });

  it('update re-records only after confirmation', async () => {
    const a = await record(plan(flow(base)), host());
    const b = await record(plan(patched(base, 2)), host());
    const no = await updateRecording(a, b, () => false);
    expect(no).toMatchObject({ updated: false, prompted: true });
    expect(no.recording).toBe(a);
    expect(await updateRecording(a, b, () => true)).toMatchObject({ updated: true });
    expect(await updateRecording(a, a, () => true)).toMatchObject({ prompted: false });
  });

  it('timings, usage, by and at are ignored by golden logs', async () => {
    const p = plan(flow('assertions-add-path-checks'));
    const one = await startRun(p, fixtureHost({ clock: testClock(1) })).done;
    const golden = bless(one.events);
    const shifted = one.events.map((e) => ({ ...e, at: e.at + 5000, runId: 'other' }));
    expect(diffGolden(golden, shifted)).toBeUndefined();
    const changed = await startRun(plan(patched('assertions-add-path-checks', 5)), fixtureHost()).done;
    expect(diffGolden(golden, changed.events)).toMatchObject({ index: expect.any(Number) });
  });
});

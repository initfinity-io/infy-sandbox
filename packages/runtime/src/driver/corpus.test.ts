// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { BEHAVIORS } from '../testing/fixture-nodes.js';
import { fixtureHost } from '../testing/driver-host.js';
import { testClock } from '../testing/test-clock.js';
import { startRun } from './index.js';

const CORPUS = join(__dirname, '../../corpus');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };

interface Flow { nodes: Array<{ type: string }> }
interface Case { host?: Record<string, unknown>; expect: { status: string; outputs?: Record<string, unknown>; error?: Record<string, string>; invariant?: unknown } }
const load = (area: string, name: string) => {
  const dir = join(CORPUS, area, name);
  return { flow: JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')) as Flow, c: JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as Case };
};
const compiled = (flow: Flow) => { const r = compile(flow, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };
/** The log a crash right after the effects leaves behind: attempts are open, nothing completed. */
const crashed = (events: Array<{ type: string }>) => events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'NodeFailed' && e.type !== 'RunFinished') as never[];

describe('async driver: corpus parity', () => {
  for (const area of ['activations', 'dpe', 'loops', 'errors']) {
    for (const name of readdirSync(join(CORPUS, area))) {
      if (!statSync(join(CORPUS, area, name)).isDirectory()) continue;
      const { flow, c } = load(area, name);
      if (!flow.nodes.every((n) => BEHAVIORS[n.type.slice(2)]) || c.host || !['succeeded', 'failed'].includes(c.expect.status)) continue;
      it(`${area}/${name}`, async () => {
        const r = await startRun(compiled(flow), fixtureHost()).done;
        expect(r.status).toBe(c.expect.status);
        for (const [k, v] of Object.entries(c.expect.outputs ?? {})) {
          if (v && typeof v === 'object' && !Array.isArray(v)) expect(r.state.outputs[k], k).toMatchObject(v as object);
          else expect(r.state.outputs[k], k).toEqual(v);
        }
        if (c.expect.error) expect(r.error).toMatchObject(c.expect.error);
      });
    }
  }
});

describe('async driver: effects corpus', () => {
  for (const name of ['now-recorded-for-replay', 'random-recorded-for-replay']) {
    it(name, async () => {
      const { flow } = load('effects', name);
      const plan = compiled(flow);
      const first = await startRun(plan, fixtureHost({ clock: testClock(1234) })).done;
      expect(first.status).toBe('succeeded');
      const effect = first.events.filter((e) => e.type === 'EffectRecorded');
      expect(effect.map((e) => (e as { kind: string }).kind)).toEqual([name.startsWith('now') ? 'now' : 'random']);
      const replay = await startRun(plan, fixtureHost({ clock: testClock(999_999) }), { log: crashed(first.events) }).done;
      expect(replay.status).toBe('succeeded');
      expect(replay.state.outputs).toEqual(first.state.outputs);
      expect(replay.events.filter((e) => e.type === 'EffectRecorded')).toHaveLength(1);
    });
  }

  it('fetch-recorded-for-replay: replay makes no network call and returns the recorded body', async () => {
    const plan = compiled(load('effects', 'fetch-recorded-for-replay').flow);
    const calls: string[] = [];
    const first = await startRun(plan, fixtureHost({ fetched: calls })).done;
    const replay = await startRun(plan, fixtureHost({ fetched: calls, netFails: true }), { log: crashed(first.events) }).done;
    expect(calls).toHaveLength(1);
    expect(replay.status).toBe('succeeded');
    expect(replay.state.outputs).toEqual(first.state.outputs);
  });

  it('fetch-transport-failure: fails with net-error (IF2005)', async () => {
    const { flow, c } = load('effects', 'fetch-transport-failure');
    const r = await startRun(compiled(flow), fixtureHost({ netFails: true })).done;
    expect(r.status).toBe(c.expect.status);
    expect(r.error).toMatchObject(c.expect.error!);
  });

  it('replay-divergence: a different effect on replay fails with IF4101', async () => {
    const { flow, c } = load('effects', 'replay-divergence');
    const plan = compiled(flow);
    const runs = { n: 0 };
    const first = await startRun(plan, fixtureHost({ flakyRuns: runs })).done;
    const replay = await startRun(plan, fixtureHost({ flakyRuns: runs }), { log: crashed(first.events) }).done;
    expect(replay.status).toBe(c.expect.status);
    expect(replay.error).toMatchObject(c.expect.error!);
  });
});

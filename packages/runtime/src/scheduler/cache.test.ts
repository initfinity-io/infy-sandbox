// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { runSync } from '../testing/run-sync.js';

const CORPUS = join(__dirname, '../../corpus/cache');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };

interface Case { host: { secondRunPatch?: Array<{ op: string; path: string; value: unknown }>; corruptCacheBetweenRuns?: boolean }; expect: { executions: Record<string, number>; outputs?: Record<string, unknown>; secondRun: { cached: string[]; outputs?: Record<string, unknown> } } }

/** Applies `replace` ops of a JSON Patch, the only op the cache cases use. */
function patch(flow: object, ops: NonNullable<Case['host']['secondRunPatch']>): object {
  const out = structuredClone(flow) as Record<string, unknown>;
  for (const op of ops) {
    const parts = op.path.split('/').slice(1);
    const last = parts.pop()!;
    const target = parts.reduce((o: Record<string, unknown>, k) => o[k] as Record<string, unknown>, out);
    target[last] = op.value;
  }
  return out;
}

describe('reducer: cache', () => {
  for (const name of ['second-run-hits', 'config-change-misses', 'hash-mismatch-is-miss']) {
    it(name, () => {
      const flow = JSON.parse(readFileSync(join(CORPUS, name, 'flow.json'), 'utf8'));
      const c = JSON.parse(readFileSync(join(CORPUS, name, 'case.json'), 'utf8')) as Case;
      const cache = new Map();
      const compiled = (f: object) => compile(f, fixtureRegistry(), HOST).plan!;
      const first = runSync(compiled(flow), { cache });
      expect(first.finish?.status).toBe('succeeded');
      if (c.host.corruptCacheBetweenRuns) for (const e of cache.values()) e.outputs = { out: 'corrupt' };
      const second = runSync(compiled(c.host.secondRunPatch ? patch(flow, c.host.secondRunPatch) : flow), { cache });
      expect(second.finish?.status).toBe('succeeded');
      expect(second.cached).toEqual(c.expect.secondRun.cached);
      for (const [k, v] of Object.entries(c.expect.secondRun.outputs ?? c.expect.outputs ?? {})) expect(second.state.outputs[k], k).toEqual(v);
      const total = (id: string) => (first.executions[id] ?? 0) + (second.executions[id] ?? 0);
      for (const [k, v] of Object.entries(c.expect.executions)) expect(total(k), k).toBe(v);
    });
  }

  it('a hit logs CacheHit then NodeCompleted with no NodeStarted; a miss starts after CacheMiss', () => {
    const flow = JSON.parse(readFileSync(join(CORPUS, 'second-run-hits', 'flow.json'), 'utf8'));
    const plan = compile(flow, fixtureRegistry(), HOST).plan!;
    const cache = new Map();
    const kinds = (r: ReturnType<typeof runSync>) => r.events.filter((e) => 'activation' in e && e.activation === 'c@0.0').map((e) => e.type);
    expect(kinds(runSync(plan, { cache }))).toEqual(['CacheMiss', 'NodeStarted', 'NodeCompleted']);
    expect(kinds(runSync(plan, { cache }))).toEqual(['CacheHit', 'NodeCompleted']);
  });

  it('the key ignores nothing that matters: different inputs miss', () => {
    const flow = JSON.parse(readFileSync(join(CORPUS, 'second-run-hits', 'flow.json'), 'utf8'));
    const cache = new Map();
    runSync(compile(flow, fixtureRegistry(), HOST).plan!, { cache });
    flow.nodes[0].config.value = 9;
    const r = runSync(compile(flow, fixtureRegistry(), HOST).plan!, { cache });
    expect(r.cached).toEqual([]);
    expect(r.state.outputs['c.out']).toBe(10);
  });
});

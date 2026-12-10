// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { initState, step } from './index.js';
import { runSync } from '../testing/run-sync.js';

const HOST: HostInfo = { executors: ['quickjs'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };

function run(name: string, limits = {}) {
  const flow = JSON.parse(readFileSync(join(__dirname, '../../corpus/streams', name, 'flow.json'), 'utf8'));
  const r = runSync(compile(flow, fixtureRegistry(), HOST).plan!, limits);
  const delivered = (node: string): Array<[string, unknown]> =>
    r.events.flatMap((e) => (e.type === 'NodeCompleted' && e.activation.startsWith(`${node}@`) ? [[e.activation, e.outputs.out] as [string, unknown]] : []));
  return { r, delivered };
}

describe('streams and waves', () => {
  it('final return arrives in wave 0 after the last emit', () => {
    const { delivered } = run('final-return-after-last-emit');
    expect(delivered('p')).toEqual([['p@1.0', 1], ['p@2.0', 2], ['p@0.0', 9]]);
  });
  it('outside inputs are shared across waves', () => {
    expect(run('outside-input-shared').delivered('j').map(([, v]) => v)).toEqual([101, 102, 103]);
  });
  it('joins combine the same wave only', () => {
    expect(run('wave-join-same-wave').delivered('j').map(([, v]) => v)).toEqual([32, 34, 36]);
  });
  it('a stream that throws keeps delivered waves and fails the run', () => {
    const { r, delivered } = run('emit-then-throw');
    expect(delivered('p').map(([, v]) => v)).toEqual([1, 2]);
    expect(r.finish).toMatchObject({ status: 'failed', error: { node: 's', slug: 'node-error' } });
  });
  it('the activation limit counts waves and is not silent', () => {
    const flow = JSON.parse(readFileSync(join(__dirname, '../../corpus/limits/activation-limit-not-silent/flow.json'), 'utf8'));
    const r = runSync(compile(flow, fixtureRegistry(), HOST).plan!, { activationsPerNode: 3 });
    expect(r.finish).toMatchObject({ status: 'failed', error: { node: 'p', slug: 'activation-limit', code: 'IF3001' } });
  });
  it('admits at most maxConcurrentWaves at once', () => {
    const flow = JSON.parse(readFileSync(join(__dirname, '../../corpus/streams/backpressure-max-waves/flow.json'), 'utf8'));
    flow.nodes[1] = { ...flow.nodes[1], type: 't.pass', config: {} };
    const r = runSync(compile(flow, fixtureRegistry(), HOST).plan!);
    expect(r.finish?.status).toBe('succeeded');
    expect(r.state.waves.s).toBe(6);
  });

  it('holds a third emit until a wave settles (backpressure)', () => {
    const flow = JSON.parse(readFileSync(join(__dirname, '../../corpus/streams/backpressure-max-waves/flow.json'), 'utf8'));
    flow.nodes[1] = { ...flow.nodes[1], type: 't.pass', config: {} };
    const plan = compile(flow, fixtureRegistry(), HOST).plan!;
    let state = initState(plan);
    const admitted: number[] = [];
    const invoked: string[] = [];
    const feed = (ev: Parameters<typeof step>[2]) => {
      const r = step(plan, state, ev);
      state = r.state;
      for (const c of r.commands) { if (c.type === 'Admit') admitted.push(c.wave); if (c.type === 'Invoke') invoked.push(c.activation.id); }
    };
    feed({ type: 'RunStarted' });
    for (let i = 0; i < 3; i++) feed({ type: 'NodeEmitted', activation: 's@0.0', outputs: { out: i } });
    expect(admitted).toEqual([1, 2]);
    expect(invoked).toEqual(['s@0.0', 'h@1.0', 'h@2.0']);
    feed({ type: 'NodeCompleted', activation: 'h@1.0', outputs: { out: 1 } });
    expect(admitted).toEqual([1, 2, 3]);
  });
});

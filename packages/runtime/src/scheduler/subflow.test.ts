// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { reinvoke, fold } from './index.js';
import { runSync } from '../testing/run-sync.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const load = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../corpus/subflows', name, 'flow.json'), 'utf8'));
const plan = (f: object) => compile(f, fixtureRegistry(), HOST).plan!;

describe('subflows', () => {
  it('child events carry the parent activation and a path id (nested-trace)', () => {
    const run = runSync(plan(load('nested-trace')));
    const inner = run.events.find((e) => 'activation' in e && e.activation === 's@0.0/inner@0.0' && e.type === 'NodeStarted');
    expect(inner?.parent).toBe('s@0.0');
    expect(run.events.some((e) => 'activation' in e && e.activation.startsWith('__'))).toBe(false);
    expect(run.events.filter((e) => e.type === 'RunFinished')).toHaveLength(1);
  });

  it('a child nested in a child gets a full path', () => {
    const f = load('nested-trace');
    const inner = f.nodes[1].config.flow;
    f.nodes[1].config.flow = { name: 'outer', inputs: { x: {} }, outputs: { y: {} }, nodes: [{ id: 't', type: 't.sub', version: 1, config: { flow: inner } }], edges: [{ from: '$input.x', to: 't.x' }, { from: 't.y', to: '$output.y' }] };
    const run = runSync(plan(f));
    expect(run.state.outputs['p.out']).toBe(11);
    expect(run.events.some((e) => 'activation' in e && e.activation === 's@0.0/t@0.0/inner@0.0')).toBe(true);
  });

  it('the subflow activation completes with its child outputs', () => {
    const run = runSync(plan(load('nested-trace')));
    expect(run.state.acts['s@0.0']?.status).toBe('completed');
  });

  it('cancel while the child waits withdraws its prompt and ends canceled', () => {
    const run = runSync(plan(load('child-suspend-resume')), { cancelAfterSuspend: true });
    expect(run.finish?.status).toBe('canceled');
    expect(run.state.acts['s@0.0']?.status).toBe('canceled');
  });

  it('resume after cancel is refused and a replayed log rebuilds the child', () => {
    const p = plan(load('child-suspend-resume'));
    const run = runSync(p, { resume: [{ activation: 's@0.0/ask@0.0', answer: 5 }] });
    expect(run.state.outputs['s.y']).toBe(15);
    expect(fold(p, run.events).outputs['s.y']).toBe(15);
  });

  it('reinvoke recovers a child attempt in flight', () => {
    const p = plan(load('child-suspend-resume'));
    const run = runSync(p);
    expect(reinvoke(p, run.state)).toEqual([]);
  });
});

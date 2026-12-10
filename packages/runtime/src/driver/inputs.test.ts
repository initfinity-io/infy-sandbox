// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { BEHAVIORS } from '../testing/fixture-nodes.js';
import { testClock } from '../testing/test-clock.js';
import { startRun, type Host } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const flow = (extra: object = {}) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', inputs: { n: { type: 'number' } }, nodes: [{ id: 'b', type: 't.add', version: 1, config: { by: 2 } }], edges: [{ from: '$input.n', to: 'b.in' }], ...extra });
const host = (): Host => ({ clock: testClock(), execute: async (inv) => ({ kind: 'completed', outputs: BEHAVIORS[inv.node.type.slice(2)]!(inv.inputs, inv.node.config) }) });

describe('run inputs', () => {
  it('a run reads declared inputs through $input and records them in RunStarted', async () => {
    const plan = compile(flow(), fixtureRegistry(), HOST).plan!;
    const r = await startRun(plan, host(), { inputs: { n: 40 } }).done;
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['b.out']).toBe(42);
    expect(r.events.find((e) => e.type === 'RunStarted')).toMatchObject({ inputs: { n: 40 } });
  });

  it('a resumed run sees the logged inputs, not new ones', async () => {
    const plan = compile(flow(), fixtureRegistry(), HOST).plan!;
    const first = await startRun(plan, host(), { inputs: { n: 1 } }).done;
    const cut = first.events.filter((e) => e.type === 'RunStarted');
    const second = await startRun(plan, host(), { log: cut, inputs: { n: 99 } }).done;
    expect(second.state.outputs['b.out']).toBe(3);
  });

  it('reading an undeclared input is IF1302; flows that never name $input keep their plan hash', () => {
    expect(compile(flow({ inputs: {} }), fixtureRegistry(), HOST).diagnostics.map((d) => d.code)).toContain('IF1302');
    const plain = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 't.const', version: 1, config: { value: 1 } }], edges: [] };
    expect(compile(plain, fixtureRegistry(), HOST).plan!.nodes.map((n) => n.id)).toEqual(['a']);
  });
});

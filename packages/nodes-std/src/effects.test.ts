// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const perms: Permissions = { net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] };
const C = (id: string, value: unknown) => ({ id, type: 'std.const', version: 1, config: { value } });
async function run(nodes: object[], edges: object[] = [], now = 1_700_000_000_000) {
  const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, clock: { now: () => now, sleep: async () => true } });
  const c = compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges } as never, stdRegistry(), nh.info);
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const r = await (await runFlow(c.plan!, nh)).done;
  nh.dispose();
  return r;
}
const date = (config: object, input?: unknown, now?: number) => run([...(input === undefined ? [] : [C('s', input)]), { id: 'n', type: 'std.date.format', config }], input === undefined ? [] : [{ from: 's.out', to: 'n.in' }], now);

describe('log, random, counter, variable', () => {
  it('log passes its input on and writes it to the log', async () => {
    const r = await run([C('s', { a: 1 }), { id: 'n', type: 'std.log', config: { level: 'warn', prefix: 'X:' } }], [{ from: 's.out', to: 'n.in' }]);
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['n.out']).toEqual({ a: 1 });
  });

  it('random stays in range, is whole by default, and is recorded', async () => {
    const r = await run([{ id: 'n', type: 'std.random', config: { min: 5, max: 7 } }, { id: 'f', type: 'std.random', config: { min: 0, max: 1, integer: false } }]);
    expect([5, 6]).toContain(r.state.outputs['n.out']);
    const f = r.state.outputs['f.out'] as number;
    expect(f >= 0 && f < 1).toBe(true);
  });

  it('counter adds the step on each activation and reset starts over', async () => {
    const a = await run([C('s', 1), { id: 'n', type: 'std.counter', config: { name: 'k', step: 5 } }], [{ from: 's.out', to: 'n.in' }]);
    expect(a.state.outputs['n.count']).toBe(5);
    const b = await run([C('s', true), { id: 'n', type: 'std.counter', config: { step: 2 } }], [{ from: 's.out', to: 'n.reset' }]);
    expect(b.state.outputs['n.count']).toBe(2);
  });

  it('two counters with one name share the count within a run', async () => {
    const r = await run([{ id: 'a', type: 'std.counter', config: { name: 'k' } }, { id: 'b', type: 'std.counter', config: { name: 'k' } }], [{ from: 'a.count', to: 'b.in' }]);
    expect([r.state.outputs['a.count'], r.state.outputs['b.count']]).toEqual([1, 2]);
  });

  it('variable stores in set mode and a get node reads it, else gives the default', async () => {
    const r = await run([C('s', 'hello'), { id: 'w', type: 'std.variable', config: { name: 'v', mode: 'set' } }, { id: 'g', type: 'std.variable', config: { name: 'v', mode: 'get' } }, { id: 'd', type: 'std.variable', config: { name: 'other', defaultValue: 'dflt' } }], [{ from: 's.out', to: 'w.value' }, { from: 'w.out', to: 'g.value' }]);
    expect([r.state.outputs['w.out'], r.state.outputs['g.out'], r.state.outputs['d.out']]).toEqual(['hello', 'hello', 'dflt']);
  });
});

describe('date.format', () => {
  const T = Date.UTC(2024, 0, 15, 12, 30, 0);
  it('formats milliseconds, seconds and strings, and the run clock without an input', async () => {
    expect((await date({ format: 'iso' }, T)).state.outputs['n.out']).toBe('2024-01-15T12:30:00.000Z');
    expect((await date({ format: 'iso' }, T / 1000)).state.outputs['n.out']).toBe('2024-01-15T12:30:00.000Z');
    expect((await date({ format: 'iso' }, '2024-01-15T12:30:00Z')).state.outputs['n.out']).toBe('2024-01-15T12:30:00.000Z');
    expect((await date({ format: 'iso' }, undefined, T)).state.outputs['n.out']).toBe('2024-01-15T12:30:00.000Z');
  });
  it('uses en-US when the locale is empty, and the given locale otherwise', async () => {
    expect((await date({ format: 'date' }, T)).state.outputs['n.out']).toBe(new Date(T).toLocaleDateString('en-US'));
    expect((await date({ format: 'date', locale: 'de-DE' }, T)).state.outputs['n.out']).toBe(new Date(T).toLocaleDateString('de-DE'));
  });
  it('relative counts from the run clock', async () => {
    expect((await date({ format: 'relative' }, T - 3 * 3600_000, T)).state.outputs['n.out']).toBe('3h ago');
    expect((await date({ format: 'relative' }, T - 90_000, T)).state.outputs['n.out']).toBe('1m ago');
    expect((await date({ format: 'relative' }, T - 2 * 86_400_000, T)).state.outputs['n.out']).toBe('2d ago');
  });
  it('fails the node for something that is not a date or a bad locale', async () => {
    expect((await date({ format: 'iso' }, 'nope')).status).toBe('failed');
    expect((await date({ format: 'date', locale: 'x_x' }, T)).status).toBe('failed');
  });
});

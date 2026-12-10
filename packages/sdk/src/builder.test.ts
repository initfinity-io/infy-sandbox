// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { validateFlow } from '@initfinity/flow-schema';
import { flow } from './builder.js';

const make = () => {
  const f = flow('demo', { name: 'Demo', version: '1.0.0' }).input('n', { type: 'number' });
  const a = f.node('a', 'std.const', { value: 2 });
  const s = f.node('s', 'std.math', { op: 'add' }, { version: 1, timeoutMs: 500, sanitize: true });
  f.connect('$input.n', s.port('a')).connect(a.port('out'), s.port('b'));
  return f.build();
};

describe('flow builder', () => {
  it('builds valid initfinity.flow/1 data, identical on every run', () => {
    const flowData = make();
    expect(flowData).toMatchObject({ format: 'initfinity.flow/1', id: 'demo', name: 'Demo', version: '1.0.0', inputs: { n: { type: 'number' } } });
    expect(flowData.nodes[1]).toEqual({ id: 's', type: 'std.math', version: 1, config: { op: 'add' }, timeoutMs: 500, sanitize: true });
    expect(validateFlow(flowData).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(JSON.stringify(make())).toBe(JSON.stringify(flowData));
  });
  it('edge kinds, triggers and servers are carried; data is the default and left out', () => {
    const f = flow('x');
    const a = f.node('a', 't');
    f.connect(a.port('out'), a.port('in'), 'loop').connect('a.out', 'a.in2', 'data');
    f.trigger({ id: 't1', kind: 'manual', config: {} }).mcpServer('m', { transport: 'http', url: 'https://x.test' });
    expect(f.build()).toMatchObject({ edges: [{ from: 'a.out', to: 'a.in', kind: 'loop' }, { from: 'a.out', to: 'a.in2' }], triggers: [{ id: 't1' }], mcpServers: { m: {} } });
    expect(f.build().edges[1]).not.toHaveProperty('kind');
  });
  it('refuses a repeated id or an id with a dot, and a built flow cannot be changed through the builder afterwards', () => {
    const f = flow('x');
    f.node('a', 't');
    expect(() => f.node('a', 't')).toThrow(/used twice/);
    expect(() => f.node('b.c', 't')).toThrow(/dot/);
    const out = f.build();
    f.node('z', 't');
    expect(out.nodes).toHaveLength(1);
  });
});

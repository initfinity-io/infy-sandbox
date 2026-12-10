// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

describe('std.interval', () => {
  it('emits one wave per tick, so a node wired to index runs once per tick', async () => {
    const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'i', type: 'std.interval', version: 1, config: { interval: 1, count: 3 } }, { id: 'm', type: 'std.math', version: 1, config: { op: 'add' } }], edges: [{ from: 'i.index', to: 'm.a' }] };
    const nh = createNodeHost({ nodes: stdImpls(), permissions: { net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] } });
    const c = compile(flow as never, stdRegistry(), nh.info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const r = await (await runFlow(c.plan!, nh)).done;
    nh.dispose();
    expect(r.status).toBe('succeeded');
    expect(Object.keys(r.state.acts).filter((k) => k.startsWith('m@'))).toHaveLength(3);
    expect(r.state.outputs['m.out']).toBe(2);
  });
});

// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { BEHAVIORS } from '../testing/fixture-nodes.js';
import { testClock } from '../testing/test-clock.js';
import { startRun } from '../driver/index.js';
import { parseActivation, preview, redact } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const flowOf = (nodes: object[], edges: object[] = []) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges });
const plan = (f: object) => { const r = compile(f, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };
const host = () => ({ clock: testClock(), execute: async (inv: { node: { type: string; config: never }; inputs: never }) => ({ kind: 'completed' as const, outputs: BEHAVIORS[inv.node.type.slice(2)]!(inv.inputs, inv.node.config) }) });

describe('trace', () => {
  it('parses activation ids', () => {
    expect(parseActivation('p@0.0/c@2.1.3')).toEqual({ node: 'c', wave: 2, iteration: [1, 3], parent: 'p@0.0' });
  });

  it('builds one record per activation with type, hash, previews and usage', async () => {
    const p = plan(flowOf([{ id: 'a', type: 't.const', config: { value: 1 } }, { id: 'b', type: 't.add', config: { by: 2 } }], [{ from: 'a.out', to: 'b.in' }]));
    const r = await startRun(p, host() as never).done;
    expect(r.trace.map((t) => [t.nodeId, t.status])).toEqual([['a', 'succeeded'], ['b', 'succeeded']]);
    const b = r.trace[1]!;
    expect(b.type).toBe('t.add');
    expect(b.hash).toMatch(/^sha256:/);
    expect(b.inputs.value).toEqual({ in: 1 });
    expect(b.outputs.value).toEqual({ out: 3 });
    expect(b.usage).toMatchObject({ fetches: 0 });
    expect(b.usage!.bytesOut).toBeGreaterThan(0);
  });

  it('redacts secrets and caps large values but keeps the byte count', () => {
    expect(redact({ k: 'bearer s3cr3t' }, ['s3cr3t'])).toEqual({ k: 'bearer [redacted]' });
    expect(preview({ a: 'x'.repeat(5000) })).toMatchObject({ truncated: true, bytes: 5008 });
    expect(preview('s3cr3t', ['s3cr3t']).value).toBe('[redacted]');
  });

  it('keeps the secret out of the trace', async () => {
    const p = plan(flowOf([{ id: 'a', type: 't.const', config: { value: 's3cr3t' } }]));
    const r = await startRun(p, host() as never, { secrets: ['s3cr3t'] }).done;
    expect(JSON.stringify(r.trace)).not.toContain('s3cr3t');
  });
});

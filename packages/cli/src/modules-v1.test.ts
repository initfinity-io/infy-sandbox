// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { stdRegistry } from '@initfinity/nodes-std';
import { writeFlowFdl } from '@initfinity/fdl';
import type { Flow } from '@initfinity/flow-schema';
import { checkV1 } from './check-v1.js';
import { planFlowV1 } from './plan-v1.js';

const triple = { manifest: { type: 'custom.triple', version: 1, inputs: { in: { kind: 'number' } }, outputs: { out: { kind: 'number' } } }, code: 'export default defineNode({ run(i) { return { out: i.in * 3 }; } });' };
const flow = (modules: object | undefined): Flow => ({
  format: 'initfinity.flow/1', id: 'f', name: 'F',
  nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 7 } }, { id: 't', type: 'custom.triple', version: 1, config: {} }],
  edges: [{ from: 'a.out', to: 't.in' }],
  ...(modules ? { modules } : {}),
}) as unknown as Flow;

const errors = (r: { diagnostics: Array<{ severity: string; code: string }> }) => r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

describe('check and plan with the node types a flow carries', () => {
  it('check accepts the module in JSON and FDL, and rejects the type without it', async () => {
    const f = flow({ 'custom.triple': triple });
    expect(errors(await checkV1(JSON.stringify(f), '.json', false))).toEqual([]);
    expect(errors(await checkV1(writeFlowFdl(f).text, '.fdl', false))).toEqual([]);
    expect(errors(await checkV1(JSON.stringify(flow(undefined)), '.json', false))).toContain('IF1001');
  });

  it('check reports a bad manifest', async () => {
    const bad = flow({ 'custom.triple': { ...triple, manifest: { ...triple.manifest, needs: ['exec'] } } });
    expect(errors(await checkV1(JSON.stringify(bad), '.json', false))).toContain('IF1003');
  });

  it('plan orders the nodes and asks for the untrusted executor', async () => {
    const p = await planFlowV1(flow({ 'custom.triple': triple }) as never, stdRegistry());
    expect(p.order).toEqual(['a', 't']);
    expect(p.unknownTypes).toEqual([]);
    expect(p.declaration?.executors).toContain('quickjs');
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { encodeFlowFlob, serializeFlow } from '@initfinity/fdl';
import { createRegistry } from './index.js';
import { testContext } from '../testing.js';

const reg = createRegistry();
const flow = {
  format: 'initfinity.flow/1', id: 't', name: 't',
  modules: { 'custom.triple': { manifest: { type: 'custom.triple', version: 1, inputs: { in: { kind: 'number' } }, outputs: { out: { kind: 'number' } } }, code: 'export default defineNode({ run(i) { return { out: i.in * 3 }; } });' } },
  nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 7 } }, { id: 't', type: 'custom.triple', version: 1, config: {} }],
  edges: [{ from: 'a.out', to: 't.in' }],
};
const bundle = async (file: string, files: Record<string, string | Uint8Array>) => {
  const ctx = testContext(files as never);
  const r = await reg.run(['bundle', file, '--out', 'out.json'], ctx);
  return { ...r, ctx, data: (r.envelope as { data: { ok: boolean; hash?: string; diagnostics: { severity: string }[] } }).data };
};

describe('bundle with a flow\'s own node types', () => {
  it('packs a JSON flow that carries a module', async () => {
    const r = await bundle('t.json', { '/work/t.json': JSON.stringify(flow) });
    expect(r.exit).toBe(0);
    expect(r.data.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(JSON.parse(await r.ctx.fs.readText('/work/out.json')).flow.modules['custom.triple']).toBeDefined();
  });

  it('packs the same flow written as FDL 1, with the same hash', async () => {
    const json = await bundle('t.json', { '/work/t.json': JSON.stringify(flow) });
    const fdl = await bundle('t.fdl', { '/work/t.fdl': serializeFlow(flow as never) });
    expect(fdl.exit).toBe(0);
    expect(fdl.data.hash).toBe(json.data.hash);
  });

  it('packs a FLOB 1 file', async () => {
    const r = await bundle('t.flob', { '/work/t.flob': await encodeFlowFlob(flow as never) });
    expect(r.exit).toBe(0);
    expect(r.data.ok).toBe(true);
  });
});

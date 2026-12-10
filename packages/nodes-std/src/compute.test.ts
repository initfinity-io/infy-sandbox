// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile } from '@initfinity/runtime';
import { FAILING, GOLDEN, type Case } from './compute.cases.js';
import golden from './compute.golden.json' with { type: 'json' };
import { stdImpls, stdRegistry } from './index.js';

const key = (type: string, i: number): string => `${type}#${i}`;
const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

async function runNode(type: string, c: Case) {
  const ins = Object.entries(c.in ?? {});
  const flow = {
    format: 'initfinity.flow/1', id: 'f', name: 'f',
    nodes: [...ins.map(([p, v]) => ({ id: `s_${p}`, type: 'std.const', version: 1, config: { value: v } })), { id: 'n', type: `std.${type}`, version: 1, config: c.fields ?? {} }],
    edges: ins.map(([p]) => ({ from: `s_${p}.out`, to: `n.${p}` })),
  };
  const nh = createNodeHost({ nodes: stdImpls(), permissions: { net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] } });
  const compiled = compile(flow as never, stdRegistry(), nh.info);
  expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const r = await (await runFlow(compiled.plan!, nh)).done;
  nh.dispose();
  return r;
}

describe('data nodes give the golden outputs', () => {
  for (const [type, p] of Object.entries(GOLDEN)) {
    it(type, async () => {
      for (const [i, c] of p.cases.entries()) {
        const r = await runNode(type, c);
        expect(r.status, `${type} ${JSON.stringify(c)}`).toBe('succeeded');
        const got = Object.fromEntries(p.outputs.map((o) => [o, norm(r.state.outputs[`n.${o}`])]));
        expect(got, `${type} ${JSON.stringify(c)}`).toEqual((golden as { [k: string]: unknown })[key(type, i)]);
      }
    });
  }
  it('fails the node on bad input', async () => {
    for (const f of FAILING) expect((await runNode(f.type, f.case)).status, JSON.stringify(f)).toBe('failed');
  });
});

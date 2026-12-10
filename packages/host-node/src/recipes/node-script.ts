// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// Recipe 1: run a flow from a Node script. Two nodes, the Node host, one run.
import { defineNode, port } from '@initfinity/node-api';
import { compile, hashJson, type Permissions, type Registry } from '@initfinity/runtime';
import { createNodeHost, runFlow } from '@initfinity/host-node';

const one = defineNode({ type: 'demo.one', version: 1, inputs: {}, outputs: { out: port.number() }, run: () => ({ out: 1 }) });
const plusOne = defineNode({ type: 'demo.plusOne', version: 1, inputs: { in: port.number() }, outputs: { out: port.number() }, run: ({ in: n }) => ({ out: (n as number) + 1 }) });

/** A registry answers "what is this node type?" for the compiler: its manifest and a hash of it. */
const registryOf = (defs: Array<{ type: string; run?: unknown }>): Registry => ({
  resolve: (type) => {
    const d = defs.find((x) => x.type === type);
    if (!d) return undefined;
    const { run: _run, ...manifest } = d;
    return { manifest: manifest as never, hash: hashJson(manifest as never), executor: 'inline' };
  },
});

const flow = {
  format: 'initfinity.flow/1', id: 'recipe', name: 'recipe',
  nodes: [{ id: 'a', type: 'demo.one', version: 1, config: {} }, { id: 'b', type: 'demo.plusOne', version: 1, config: {} }],
  edges: [{ from: 'a.out', to: 'b.in' }],
};

export async function main(): Promise<number> {
  const permissions: Permissions = { net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] };
  const host = createNodeHost({ nodes: { 'demo.one': { executor: 'inline', def: one }, 'demo.plusOne': { executor: 'inline', def: plusOne } }, permissions });
  const { plan, diagnostics } = compile(flow, registryOf([one, plusOne]), host.info);
  if (!plan) throw new Error(diagnostics.map((d) => d.code).join(', '));
  const run = await runFlow(plan, host);
  const result = await run.done;
  host.dispose();
  return result.state.outputs['b.out'] as number;
}

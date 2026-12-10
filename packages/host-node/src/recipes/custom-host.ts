// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// Recipe 2: your own host. A host is a clock plus `execute`; nothing else is required.
import { compile, startRun, type Host, type HostInfo, type Invocation, type Outcome, type Registry } from '@initfinity/runtime';

const any = { kind: 'any', optional: true } as const;
const registry: Registry = { resolve: (type) => ({ manifest: { type, version: 1, inputs: { in: any }, outputs: { out: any }, config: {} } as never, hash: `sha256:${type}`, executor: 'inline' }) };
const info: HostInfo = { executors: ['inline'], permissions: { net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] } };

export async function main(): Promise<string[]> {
  const calls: string[] = [];
  const host: Host = {
    clock: { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(() => r(true), ms)) },
    // Each node type is handled here: this is where a browser, a worker or a test double plugs in.
    async execute(inv: Invocation): Promise<Outcome> {
      calls.push(inv.node.id);
      const shout = inv.node.type === 'x.shout';
      return { kind: 'completed', outputs: { out: shout ? String(inv.inputs.in).toUpperCase() : 'hello' } };
    },
  };
  const flow = { format: 'initfinity.flow/1', id: 'c', name: 'c', nodes: [{ id: 'a', type: 'x.say', version: 1, config: {} }, { id: 'b', type: 'x.shout', version: 1, config: {} }], edges: [{ from: 'a.out', to: 'b.in' }] };
  const plan = compile(flow, registry, info).plan!;
  const result = await startRun(plan, host).done;
  if (result.state.outputs['b.out'] !== 'HELLO') throw new Error('unexpected output');
  return calls;
}

// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// Recipe 3: a run that waits for a person, stored on disk, then continued with the answer.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineNode, port } from '@initfinity/node-api';
import { compile, hashJson, type Permissions, type Registry } from '@initfinity/runtime';
import { createNodeHost, fileRunStore, runFlow } from '@initfinity/host-node';

const gate = defineNode({ type: 'demo.gate', version: 1, suspends: true, inputs: {}, outputs: { approved: port.any(), rejected: port.any(), timeout: port.any() },
  run: (_i, ctx) => ctx.suspend!({ kind: 'approve', data: { title: 'Ship it?' } }) as never });

export async function main(): Promise<{ first: string; second: string }> {
  const { run: _run, ...manifest } = gate as unknown as { run: unknown };
  const registry: Registry = { resolve: (t) => (t === 'demo.gate' ? { manifest: manifest as never, hash: hashJson(manifest as never), executor: 'inline' } : undefined) };
  const permissions: Permissions = { net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] };
  const host = createNodeHost({ nodes: { 'demo.gate': { executor: 'inline', def: gate } }, permissions });
  const plan = compile({ format: 'initfinity.flow/1', id: 'g', name: 'g', nodes: [{ id: 'ok', type: 'demo.gate', version: 1, config: {} }], edges: [] }, registry, host.info).plan!;
  const store = fileRunStore(mkdtempSync(join(tmpdir(), 'infy-recipe-')));

  const first = await (await runFlow(plan, host, { runId: 'r1', store })).done;      // stops at the gate
  const answer = { activation: first.awaiting![0]!, answer: 'approve' };           // a person decides, possibly days later
  const second = await (await runFlow(plan, host, { runId: 'r1', store, resume: true, answer })).done;
  host.dispose();
  return { first: first.status, second: second.status };
}

// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineNode } from '@initfinity/node-api';
import { compile, startRun, type EgressTransport, type Logged, type Permissions, type Registry } from '@initfinity/runtime';
import { createNodeHost, fileBlobs } from './index.js';

const any = { kind: 'any', optional: true } as const;
const manifest = { type: 'x.get', version: 1, inputs: {}, outputs: { out: any }, config: {}, needs: ['net'] };
const registry: Registry = { resolve: () => ({ manifest: manifest as never, hash: 'sha256:x', executor: 'inline' }) };
const get = defineNode({ ...manifest, run: async (_i: unknown, ctx: { fetch?: (u: string) => Promise<{ text(): Promise<string> }> }) => ({ out: await (await ctx.fetch!('https://api.example.test/x')).text() }) } as never);
const perms: Permissions = { net: { allow: ['api.example.test'] }, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] };
const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'g', type: 'x.get', version: 1, config: {}, needs: { net: ['api.example.test'] } }], edges: [] };

function host(transport: EgressTransport) {
  return createNodeHost({ nodes: { 'x.get': { executor: 'inline', def: get } }, permissions: perms, isolation: 'none', transport, blobs: fileBlobs(mkdtempSync(join(tmpdir(), 'infy-fr-'))) });
}
const resolve = async () => ['93.184.216.34'];

describe('recorded fetch', () => {
  it('records a transport failure and replays it without a network call', async () => {
    let calls = 0;
    const nh = host({ resolve, connect: async () => { calls++; throw new Error('connection refused'); } });
    const plan = compile(flow, registry, nh.info).plan!;
    const first = await startRun(plan, nh.forPlan(plan), {}).done;
    expect(first.error).toMatchObject({ slug: 'net-error' });
    expect(first.events.some((e) => e.type === 'EffectRecorded')).toBe(true);
    const before = calls;
    const replay = await startRun(plan, nh.forPlan(plan), { log: first.events.filter((e: Logged) => e.type !== 'NodeFailed' && e.type !== 'RunFinished') as never }).done;
    expect(replay.error).toMatchObject({ slug: 'net-error' });
    expect(calls).toBe(before);
  });

  it('records a large body as a blob and a small one inline', async () => {
    for (const [size, inline] of [[100, true], [70_000, false]] as const) {
      const nh = host({ resolve, connect: async () => ({ status: 200, body: 'x'.repeat(size) }) });
      const plan = compile(flow, registry, nh.info).plan!;
      const r = await startRun(plan, nh.forPlan(plan), {}).done;
      const rec = r.events.find((e) => e.type === 'EffectRecorded') as unknown as { value: { body?: string; bodyBlob?: unknown } };
      expect(rec.value.body !== undefined).toBe(inline);
      expect(rec.value.bodyBlob !== undefined).toBe(!inline);
      expect(r.state.outputs['g.out']).toHaveLength(size);
    }
  });
});

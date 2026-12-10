// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineNode } from '@initfinity/node-api';
import { createNodeHost, runFlow, type RemoteAdapter } from '@initfinity/host-node';
import { compile, memoryBlobs, type Clock, type Permissions, type Registry } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const DIR = join(__dirname, '../../runtime/corpus/remote');
const any = { kind: 'any', optional: true } as const;
const passDef = defineNode({ type: 't.pass', version: 1, inputs: { in: any }, outputs: { out: any }, run: ({ in: v }) => ({ out: (v ?? null) as never }) });
const registry: Registry = {
  resolve: (t) => t === 't.pass' ? { manifest: { type: t, version: 1, inputs: { in: any }, outputs: { out: any }, config: {} } as never, hash: 'sha256:pass', executor: 'inline' } : stdRegistry().resolve(t === 't.remote' ? 'std.remote.call' : t === 't.const' ? 'std.const' : t),
};
const nodes = () => ({ ...stdImpls(), 't.pass': { executor: 'inline' as const, def: passDef } });
const alias = (s: string) => s.replaceAll('"t.remote"', '"std.remote.call"').replaceAll('"t.const"', '"std.const"');

/** Virtual clock: sleeping advances time and yields, so polling loops finish in no real time. */
function virtualClock(): Clock {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms, signal) => { await new Promise((r) => setTimeout(r, 0)); if (signal?.aborted) return false; t += ms; return true; } };
}

interface Case { host: { remote: { jobId: string; states: string[]; result?: Record<string, unknown>; neverFinishes?: boolean; failSubmitOnce?: boolean; resultBlobBytes?: number }; permissions: { hosts: string[] }; crashAfterEffect?: string; replayServerReachable?: boolean; cancel?: object }; expect: Record<string, any> }

function mock(c: Case, onStatus?: () => void) {
  const r = c.host.remote;
  const log = { submits: [] as string[], polled: new Set<string>(), cancels: 0, reachable: true };
  let i = 0;
  let failed = false;
  const adapter: RemoteAdapter = {
    async submit(req) {
      if (!log.reachable) throw new Error('unreachable');
      log.submits.push(req.idempotencyKey);
      if (r.failSubmitOnce && !failed) { failed = true; throw Object.assign(new Error('submit response lost'), { slug: 'net-error' }); }
      return { jobId: r.jobId };
    },
    async status(jobId) {
      if (!log.reachable) throw new Error('unreachable');
      log.polled.add(jobId);
      onStatus?.();
      const state = r.neverFinishes ? 'running' : r.states[Math.min(i++, r.states.length - 1)];
      return { state: state as never, ...(state === 'running' ? { progress: { fraction: 0.5 } } : {}) };
    },
    async result(_id, ctx) {
      if (r.resultBlobBytes) { await ctx.blob.put(new Uint8Array(Math.floor(r.resultBlobBytes / 1000)), 'application/octet-stream'); }
      return (r.result ?? {}) as never;
    },
    cancel() { log.cancels++; },
  };
  return { adapter, log };
}

describe('remote corpus', () => {
  for (const name of readdirSync(DIR).sort()) {
    it(name, async () => {
      const c: Case = JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8'));
      const flow = JSON.parse(alias(readFileSync(join(DIR, name, 'flow.json'), 'utf8')));
      let cancel: (() => void) | undefined;
      const m = mock(c, () => { if (c.host.cancel) { const f = cancel; cancel = undefined; f?.(); } });
      const permissions: Permissions = { net: { allow: c.host.permissions.hosts }, fs: false, env: false, exec: false, code: true, secrets: true, caps: ['remote'] };
      // The blob budget is scaled with the result size: 600 MB against 512 MB becomes 600 KB against 512 bytes.
      const mk = () => createNodeHost({ nodes: nodes(), permissions, clock: virtualClock(), blobs: memoryBlobs(c.host.remote.resultBlobBytes ? 512 : undefined), remote: { adapters: { 'generic-rest': m.adapter }, pollMs: 1000 } });
      const nh = mk();
      const compiled = compile(flow, registry, nh.info);
      expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const plan = compiled.plan!;
      const want = c.expect;
      if (want.declaration?.hosts) expect(plan.declaration.hosts).toEqual(want.declaration.hosts);
      const handle = await runFlow(plan, nh, { runId: 'r1' });
      cancel = () => handle.cancel('user');
      const run = await handle.done;
      expect(run.status).toBe(want.status);
      if (want.error) expect(run.error).toMatchObject(want.error);
      if (want.outputs) for (const [k, v] of Object.entries(want.outputs)) expect(run.state.outputs[k]).toEqual(v);
      if (want.remoteCancelCalled) expect(m.log.cancels).toBeGreaterThan(0);
      if (want.cancelOutcomeLogged) expect(run.events.some((e) => e.type === 'CancelDelivered' && e.kind === 'remote')).toBe(true);
      if (want.invariant?.includes('different idempotency keys')) expect(new Set(m.log.submits).size).toBe(2);
      if (want.submit?.stableAcrossRetries) { expect(m.log.submits).toHaveLength(2); expect(new Set(m.log.submits).size).toBe(1); }
      if (want.effects) {
        expect(run.events.filter((e) => e.type === 'EffectRecorded').map((e) => ({ kind: (e as { kind: string }).kind }))).toEqual(want.effects);
        m.log.reachable = false;
        const cut = run.events.findIndex((x) => x.type === 'NodeCompleted' && (x as { activation: string }).activation === 'r@0.0');
        const again = await (await runFlow(plan, mk(), { runId: 'r1', log: run.events.slice(0, cut) })).done;
        expect(again.state.outputs).toEqual(run.state.outputs);
      }
      if (want.submits !== undefined && c.host.crashAfterEffect) {
        // Crash right after the submit was recorded, then resume: the node polls the recorded job and does not submit again.
        const first = run.events.findIndex((x) => x.type === 'EffectRecorded');
        m.log.polled.clear();
        const again = await (await runFlow(plan, mk(), { runId: 'r1', log: run.events.slice(0, first + 1) })).done;
        expect(again.status).toBe('succeeded');
        expect(m.log.submits).toHaveLength(want.submits);
        expect([...m.log.polled]).toEqual([want.polledJob]);
        expect(again.state.outputs['after.out']).toBe(7);
      } else if (want.submits !== undefined) expect(m.log.submits).toHaveLength(want.submits);
    });
  }
});

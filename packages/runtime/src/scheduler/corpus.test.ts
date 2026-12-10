// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { BEHAVIORS } from '../testing/fixture-nodes.js';
import type { RunState } from '../scheduler/index.js';
import { runSync } from '../testing/run-sync.js';

const CORPUS = join(__dirname, '../../corpus');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const LIMIT_KEYS: Record<string, string> = { loopIterations: 'loopIterations', activationsPerNode: 'activationsPerNode', concurrency: 'concurrency' };

interface Case { host?: { limits?: Record<string, number>; advanceMsAfterSuspend?: number; cancel?: { after: string }; cancelAfterSuspend?: boolean } & Record<string, unknown>; resume?: Array<{ activation: string; answer?: unknown; by?: string }>; expect: { status: string; canceled?: string[]; forced?: boolean; awaiting?: string[]; skipped?: string[]; afterResume?: { status?: string; outputs?: Record<string, unknown>; skipped?: string[]; error?: { code?: string } }; attempts?: Record<string, number>; retryDelaysMs?: number[]; order?: string[]; outputs?: Record<string, unknown>; error?: { node?: string; slug?: string; code?: string } } }

for (const area of ['activations', 'dpe', 'loops', 'errors', 'limits', 'streams', 'retries', 'suspend', 'approval', 'cancel', 'subflows', 'taint']) {
  describe(`reducer: ${area}`, () => {
    for (const name of readdirSync(join(CORPUS, area))) {
      const dir = join(CORPUS, area, name);
      if (!statSync(dir).isDirectory()) continue;
      const flow = JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')) as { nodes: Array<{ type: string; config?: object }> };
      const c = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as Case;
      const host = c.host ?? {};
      if (!['succeeded', 'failed', 'suspended', 'canceled'].includes(c.expect.status)) continue;
      if (!flow.nodes.every((n) => BEHAVIORS[n.type.slice(2)] || n.type === 't.stream' || n.type === 't.ask' || n.type === 't.approve' || n.type === 't.sub' || n.type === 't.exec' || n.type === 't.failn' || (n.type === 't.hang' && (area === 'cancel' || 'completeOnAttempt' in ((n as { config?: object }).config ?? {}))))) continue;
      if (Object.keys(host).some((k) => k !== 'limits' && k !== 'clock' && k !== 'advanceMsAfterSuspend' && k !== 'cancel' && k !== 'cancelAfterSuspend' && k !== 'interactive' && k !== 'permissions') || Object.keys(host.limits ?? {}).some((k) => !LIMIT_KEYS[k])) continue;
      it(name, () => {
        const { plan, diagnostics } = compile(flow, fixtureRegistry(), HOST);
        expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        const run = runSync(plan!, { limits: host.limits, resume: c.resume as never, advanceMsAfterSuspend: host.advanceMsAfterSuspend, cancelAfter: host.cancel?.after, cancelAfterSuspend: host.cancelAfterSuspend, interactive: host.interactive as boolean | undefined });
        const first = c.resume ? run.firstFinish : run.finish;
        if (c.expect.canceled) {
          expect(canceledIds(run.state).sort()).toEqual([...c.expect.canceled].sort());
          if (c.expect.forced !== undefined) expect(run.events.filter((e) => e.type === 'NodeCanceled').some((e) => e.forced)).toBe(c.expect.forced);
        }
        expect(first?.status).toBe(c.expect.status);
        if (c.expect.awaiting) expect(first?.awaiting).toEqual(c.expect.awaiting);
        const skipped = (ids: string[]) => ids.map((n) => run.state.acts[`${n}@0.0`]?.status);
        if (c.expect.skipped) expect(skipped(c.expect.skipped)).toEqual(c.expect.skipped.map(() => 'skipped'));
        const after = c.expect.afterResume;
        if (after?.error) { expect(run.resumeError?.code).toBe(after.error.code); return; }
        if (after) {
          expect(run.finish?.status).toBe(after.status);
          for (const [k, v] of Object.entries(after.outputs ?? {})) expect(run.state.outputs[k], k).toEqual(v);
          if (after.skipped) expect(skipped(after.skipped)).toEqual(after.skipped.map(() => 'skipped'));
          return;
        }
        if (c.expect.attempts) for (const [k, v] of Object.entries(c.expect.attempts)) expect(run.attempts[k], k).toBe(v);
        if (c.expect.retryDelaysMs) expect(run.retryDelaysMs).toEqual(c.expect.retryDelaysMs);
        if (c.expect.order) expect(run.order).toEqual(c.expect.order);
        for (const [k, v] of Object.entries(c.expect.outputs ?? {})) {
          if (v && typeof v === 'object' && !Array.isArray(v)) expect(run.state.outputs[k], k).toMatchObject(v as object);
          else expect(run.state.outputs[k], k).toEqual(v);
        }
        if (c.expect.error) expect(run.finish?.error).toMatchObject(c.expect.error);
      });
    }
  });
}

/** Ids of canceled activations, including those inside child runs. */
function canceledIds(state: RunState, prefix = ''): string[] {
  return Object.values(state.acts).flatMap((a) => [...(a.status === 'canceled' ? [`${prefix}${a.id}`] : []), ...(a.child ? canceledIds(a.child.state, `${prefix}${a.id}/`) : [])]);
}

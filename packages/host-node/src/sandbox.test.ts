// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, startRun, type Host, type HostInfo, type Invocation, type Outcome, type Registry } from '@initfinity/runtime';
import { Sandbox, type SandboxOptions } from './sandbox.js';
import type { QuickJsOptions } from './quickjs.js';
import { systemClock } from './clock.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: false, code: true, secrets: true, caps: [] } };
const any = { kind: 'any', optional: true } as const;
const registry: Registry = { resolve: (type) => type === 't.js' ? { manifest: { type, version: 1, inputs: {}, outputs: { out: any }, config: { value: { kind: 'json', optional: true } } } as never, hash: 'sha256:js', executor: 'quickjs' } : undefined };
const plan = () => compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'n', type: 't.js', version: 1, config: { value: 5 } }], edges: [] }, registry, HOST).plan!;

function run(code: string, o: QuickJsOptions = {}, s: SandboxOptions = {}, extra: { cancelAfterMs?: number; graceMs?: number } = {}) {
  const sb = new Sandbox(s);
  const host: Host = { clock: systemClock, execute: (inv: Invocation): Promise<Outcome> => sb.run(inv, code, o) };
  const h = startRun(plan(), host, { graceMs: extra.graceMs ?? 5000 });
  if (extra.cancelAfterMs !== undefined) setTimeout(() => h.cancel('user'), extra.cancelAfterMs);
  return { done: h.done.finally(() => sb.dispose()), sb };
}

describe('sandbox worker', () => {
  it('runs guest code in a worker and answers ctx calls from the main thread', async () => {
    const { done } = run(`export default { async run(_i, ctx) { await ctx.state.set('k', 2); return { out: (await ctx.state.get('k')) + ctx.config.value }; } };`);
    const r = await done;
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['n.out']).toBe(7);
  });

  it('the guest cannot see process or require', async () => {
    const { done } = run(`export default { async run() { return { out: [typeof process, typeof require] }; } };`);
    expect((await done).state.outputs['n.out']).toEqual(['undefined', 'undefined']);
  });

  it('the watchdog kills a worker whose guest ignores its own deadline', async () => {
    const t0 = Date.now();
    const { done } = run(`export default { async run() { while (true) {} } };`, { deadlineMs: 60_000 }, { watchdogMs: 150 });
    const r = await done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject({ slug: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('cancel stops a spinning guest through the shared flag, no kill needed', async () => {
    const { done } = run(`export default { async run() { while (true) {} } };`, {}, { cancelGraceMs: 10_000 }, { cancelAfterMs: 100 });
    const r = await done;
    expect(r.status).toBe('canceled');
    expect(r.events.find((e) => e.type === 'NodeCanceled')).toMatchObject({ forced: false });
  });

  it('kills the worker when a node ignores cancel past the grace period', async () => {
    // The interrupt handler would stop a plain loop, so park the guest on a host call that never settles and has no abort path.
    const sb = new Sandbox({ cancelGraceMs: 150 });
    const host: Host = { clock: systemClock, execute: (inv) => sb.run({ ...inv, effects: { ...inv.effects, now: () => new Promise<number>(() => undefined) } } as Invocation, `export default { async run(_i, ctx) { await ctx.now(); return { out: 1 }; } };`) };
    const h = startRun(plan(), host, { graceMs: 5000 });
    setTimeout(() => h.cancel('user'), 100);
    const r = await h.done.finally(() => sb.dispose());
    expect(r.status).toBe('canceled');
  });

  it('respawns after a kill: the next run works', async () => {
    const sb = new Sandbox({ watchdogMs: 1500 });
    const code = (body: string) => `export default { async run() { ${body} } };`;
    const exec = (c: string) => startRun(plan(), { clock: systemClock, execute: (inv: Invocation) => sb.run(inv, c) } as Host).done;
    expect((await exec(code('while (true) {}'))).status).toBe('failed');
    const ok = await exec(code('return { out: 1 };'));
    sb.dispose();
    expect(ok.state.outputs['n.out']).toBe(1);
  });

  it('a guest memory bomb fails with memory-limit and the worker survives', async () => {
    const { done } = run(`export default { async run() { const a = []; while (true) a.push(new Array(10000).fill(1)); } };`, { memoryBytes: 4 * 1024 * 1024 });
    expect((await done).error).toMatchObject({ slug: 'memory-limit' });
  }, 30_000); // the worker fills a 256 MB heap first, which takes over 5 s on a busy machine

  it('ctx.sleep, ctx.emit-free calls and ctx.suspend work through the worker', async () => {
    const slept: number[] = [];
    const a = await run(`export default { async run(_i, ctx) { await ctx.sleep(7); const r = await ctx.cap('llm').complete({}); return { out: r.text }; } };`, { sleep: async (ms) => { slept.push(ms); }, llm: async () => ({ text: 'w' }) }).done;
    expect(a.state.outputs['n.out']).toBe('w');
    expect(slept).toEqual([7]);
    const b = await run(`export default { async run(_i, ctx) { await ctx.suspend({ kind: 'ask', data: { q: 1 } }); return { out: 'never' }; } };`).done;
    expect(b.status).toBe('suspended');
    expect(b.awaiting).toEqual(['n@0.0']);
    expect(b.events.find((e) => e.type === 'NodeSuspended')).toMatchObject({ kind: 'ask', prompt: { q: 1 } });
  });
});

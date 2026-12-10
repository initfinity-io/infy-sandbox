// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, startRun, type Host, type HostInfo, type Invocation, type Outcome, type Registry } from '@initfinity/runtime';
import { runQuickJs, type QuickJsOptions } from './quickjs.js';
import { systemClock } from './clock.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'n', type: 't.js', version: 1, config: { value: 5 } }], edges: [] };
const any = { kind: 'any', optional: true } as const;
const registry: Registry = { resolve: (type) => type === 't.js' ? { manifest: { type, version: 1, inputs: {}, outputs: { out: any }, config: { value: { kind: 'json', optional: true } } } as never, hash: 'sha256:js', executor: 'quickjs' } : undefined };
const plan = () => { const r = compile(flow, registry, HOST); return r.plan!; };
const run = (code: string, o?: QuickJsOptions) => {
  const host: Host = { clock: systemClock, execute: (inv: Invocation): Promise<Outcome> => runQuickJs(inv, code, o) };
  return startRun(plan(), host, { seed: 3 }).done;
};

describe('quickjs executor', () => {
  it('runs a module and returns outputs, with async state through the host', async () => {
    const r = await run(`export default defineNode({ async run(_i, ctx) { await ctx.state.set('k', 7); return { out: (await ctx.state.get('k')) + ctx.config.value }; } });`);
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['n.out']).toBe(12);
  });

  it('removes nondeterministic globals; new Date(ms) still works', async () => {
    const r = await run(`export default { async run() { let e = []; try { new Date(); } catch { e.push('date'); }
      return { out: [typeof Date.now, typeof Math.random, typeof setTimeout, typeof WeakRef, typeof fetch, new Date(86400000).toISOString(), e.join()] }; } };`);
    expect(r.state.outputs['n.out']).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined', '1970-01-02T00:00:00.000Z', 'date']);
  });

  it('now and random are recorded, so a resumed attempt sees the same values', async () => {
    const code = `export default { async run(_i, ctx) { return { out: [await ctx.now(), await ctx.random()] }; } };`;
    const host: Host = { clock: systemClock, execute: (inv) => runQuickJs(inv, code) };
    const first = await startRun(plan(), host, { seed: 9 }).done;
    const cut = first.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished');
    const second = await startRun(plan(), host, { seed: 1, log: cut }).done;
    expect(second.state.outputs['n.out']).toEqual(first.state.outputs['n.out']);
  });

  it('sleep and the llm capability reach the host; both are denied when the host does not grant them', async () => {
    const code = `export default { async run(_i, ctx) { await ctx.sleep(25); const r = await ctx.cap('llm').complete({ model: 'm', messages: [] }); return { out: r.text }; } };`;
    const slept: number[] = [];
    const r = await run(code, { sleep: async (ms) => { slept.push(ms); }, llm: async () => ({ text: 'hi' }) });
    expect(r.state.outputs['n.out']).toBe('hi');
    expect(slept).toEqual([25]);
    expect((await run(code)).status).toBe('failed');
    const other = await run(`export default { async run(_i, ctx) { return { out: ctx.cap('remote') }; } };`);
    expect(other.status).toBe('failed');
  });

  it('fetch is absent unless the host grants it, and is recorded when granted', async () => {
    const code = `export default { async run(_i, ctx) { if (!ctx.fetch) return { out: 'none' }; const r = await ctx.fetch('https://x.test/'); return { out: [r.status, await r.text()] }; } };`;
    expect((await run(code)).state.outputs['n.out']).toBe('none');
    const r = await run(code, { fetch: async () => ({ status: 200, body: 'hi' }) });
    expect(r.state.outputs['n.out']).toEqual([200, 'hi']);
    expect(r.events.some((e) => e.type === 'EffectRecorded' && e.kind === 'fetch')).toBe(true);
    expect(r.state.acts['n@0.0']?.taint?.labels).toEqual(['http']);
  });

  it('a runaway loop fails with timeout; an allocation bomb with memory-limit', async () => {
    const spin = await run(`export default { async run() { while (true) {} } };`, { deadlineMs: 50 });
    expect(spin.error).toMatchObject({ slug: 'timeout' });
    const bomb = await run(`export default { async run() { const a = []; while (true) a.push(new Array(10000).fill(1)); } };`, { memoryBytes: 4 * 1024 * 1024 });
    expect(bomb.error).toMatchObject({ slug: 'memory-limit' });
  }, 30_000);

  it('a thrown guest error fails the node with its message', async () => {
    const r = await run(`export default { async run() { throw new Error('boom'); } };`);
    expect(r.status).toBe('failed');
    expect(r.error?.message).toContain('boom');
  });

  it('no host globals leak into the guest', async () => {
    const r = await run(`export default { async run() { return { out: [typeof process, typeof require, typeof globalThis.__call, typeof globalThis.__boot, typeof globalThis.__ctx] }; } };`);
    expect(r.state.outputs['n.out']).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  });
});

describe('quickjs executor blobs and previews', () => {
  it('stores and reads bytes as base64 and shows a preview', async () => {
    const seen: unknown[] = [];
    const store = new Map<string, Uint8Array>();
    const inv = { activation: { node: 'n' }, node: { config: {} }, attempt: 1, inputs: {}, signal: new AbortController().signal, log: () => undefined, progress: () => undefined,
      effects: { now: async () => 1, random: async () => 0.5, call: async () => undefined },
      state: { get: () => undefined, set: () => undefined, node: { get: () => undefined, set: () => undefined } },
      blob: { put: async (d: Uint8Array, mime: string) => { const ref = { id: 'b1', mime, size: d.length }; store.set('b1', d); return ref; }, read: async () => store.get('b1')! },
      preview: (r: unknown) => { seen.push(r); } } as unknown as Invocation;
    const out = await runQuickJs(inv, `export default { async run(_i, ctx) { const ref = await ctx.blob.put('aGk=', 'text/plain'); ctx.preview(ref); return { out: [ref.size, await ctx.blob.read(ref)] }; } };`);
    expect(out).toEqual({ kind: 'completed', outputs: { out: [2, 'aGk='] } });
    expect(Buffer.from(store.get('b1')!).toString()).toBe('hi');
    expect(seen).toHaveLength(1);
  });
});

describe('quickjs executor cancel', () => {
  it('a host call that never settles is stopped on abort and disposed', async () => {
    const c = new AbortController();
    const inv = { activation: { node: 'n' }, node: { config: {} }, attempt: 1, signal: c.signal, log: () => undefined, progress: () => undefined,
      effects: { now: async () => 1, random: async () => 0.5, call: () => new Promise(() => undefined) },
      state: { get: () => undefined, set: () => undefined, node: { get: () => undefined, set: () => undefined } } } as unknown as Invocation;
    const p = runQuickJs(inv, `export default { async run(_i, ctx) { await ctx.fetch('x'); } };`, { fetch: async () => ({ status: 200 }) });
    setTimeout(() => c.abort(), 20);
    await expect(p).rejects.toMatchObject({ slug: 'canceled' });
  });
});

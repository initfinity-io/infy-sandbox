// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { request } from 'node:http';
import { describe, expect, it } from 'vitest';
import type { Logged } from '@initfinity/runtime';
import { createRegistry } from './index.js';
import { testContext } from '../testing.js';

const reg = createRegistry();
const FLOW = JSON.stringify({
  format: 'initfinity.flow/1', id: 'f', name: 'f', inputs: { a: { type: 'number' }, b: { type: 'number' } },
  triggers: [{ id: 'hook', kind: 'webhook', config: { method: 'POST', path: '/x' }, input: { a: '$.x', b: '$.y' }, idempotency: { key: '$.id' } }],
  nodes: [{ id: 's', type: 'std.math', version: 1, config: { op: 'add' } }], edges: [{ from: '$input.a', to: 's.a' }, { from: '$input.b', to: 's.b' }],
});
const memStore = () => { const logs = new Map<string, Logged[]>(); return { append: async (id: string, e: Logged) => void logs.set(id, [...(logs.get(id) ?? []), e]), load: async (id: string) => logs.get(id) ?? [], list: async () => [...logs.keys()] }; };

async function withDev(files: Record<string, string>, body: (c: { url: URL; get: (p: string, h?: Record<string, string>) => Promise<Response>; post: (p: string, b: unknown) => Promise<Response>; ctx: ReturnType<typeof testContext> }) => Promise<void>) {
  const lines: string[] = [];
  const abort = new AbortController();
  const ctx = Object.assign(testContext(files), { runStore: memStore(), signal: abort.signal, stdio: { lines: (async function* () {})(), write: (l: string) => void lines.push(l) } }) as ReturnType<typeof testContext>;
  const done = reg.run(['dev', 'f.json', '--port', '0', '--debounce', '5'], ctx);
  for (let i = 0; i < 200 && !lines.some((l) => l.startsWith('dev: http')); i++) await new Promise((r) => setTimeout(r, 10));
  const url = new URL(lines.find((l) => l.startsWith('dev: http'))!.slice(5));
  const token = url.searchParams.get('token')!;
  const api = (p: string, init?: RequestInit) => fetch(new URL(p, url.origin), { ...init, headers: { 'x-infy-token': token, 'content-type': 'application/json', ...(init?.headers as object) } });
  try {
    await body({ url, ctx, get: (p, h) => api(p, { headers: h }), post: (p, b) => api(p, { method: 'POST', body: JSON.stringify(b) }) });
  } finally {
    abort.abort();
    const r = await done;
    expect(r.exit).toBe(0);
  }
}

describe('dev', () => {
  it('serves the page and state only with the token and a local host', async () => {
    await withDev({ '/work/f.json': FLOW }, async ({ url, get }) => {
      expect((await fetch(new URL('/api/state', url.origin))).status).toBe(401);
      expect((await fetch(new URL('/api/state', url.origin), { headers: { 'x-infy-token': 'wrong' } })).status).toBe(401);
      const rebound = await new Promise<number>((resolve) => {
        const r = request({ host: '127.0.0.1', port: url.port, path: '/api/state', headers: { host: 'evil.test', 'x-infy-token': url.searchParams.get('token')! } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
        r.end();
      });
      expect(rebound).toBe(403);
      const state = await (await get('/api/state')).json() as any;
      expect(state).toMatchObject({ file: 'f.json', diagnostics: [], triggers: [{ id: 'hook', kind: 'webhook' }] });
      expect(await (await get('/')).text()).toContain('infy dev');
    });
  });

  it('a fired trigger starts a run with the mapped inputs; a repeated idempotency key is deduped', async () => {
    await withDev({ '/work/f.json': FLOW }, async ({ post, get }) => {
      const first = await (await post('/api/fire/hook', { id: 'k1', x: 4, y: 5 })).json() as any;
      expect(first).toMatchObject({ decision: 'started' });
      expect(await (await post('/hook/hook', { id: 'k1', x: 4, y: 5 })).json()).toMatchObject({ decision: 'deduped' });
      let run: any;
      for (let i = 0; i < 100 && run?.status !== 'succeeded'; i++) { await new Promise((r) => setTimeout(r, 20)); run = await (await get('/api/runs/dev-1')).json().catch(() => undefined); }
      expect(run).toMatchObject({ status: 'succeeded', outputs: { 's.out': 9 } });
      expect(run.trace.map((t: { nodeId: string }) => t.nodeId)).toContain('s');
      const page = await (await get('/')).text();
      expect(page).toContain('data-trace');
      expect(() => new Function(/<script>([\s\S]*)<\/script>/.exec(page)![1]!)).not.toThrow();
      expect((await post('/api/fire/nope', {})).status).toBe(404);
      expect((await get('/api/runs/zzz')).status).toBe(404);
    });
  });

  it('re-checks when the file changes and reports the findings', async () => {
    await withDev({ '/work/f.json': FLOW }, async ({ ctx, get }) => {
      await ctx.fs.writeFile('/work/f.json', JSON.stringify({ ...JSON.parse(FLOW), nodes: [{ id: 's', type: 'std.nope', version: 1, config: {} }] }));
      let state: any;
      for (let i = 0; i < 100 && !state?.diagnostics?.length; i++) { await new Promise((r) => setTimeout(r, 20)); state = await (await get('/api/state')).json(); }
      expect(state.diagnostics.some((d: any) => d.severity === 'error')).toBe(true);
      expect((await (await get('/api/state')).json() as any).triggers).toEqual([]);
    });
  });

  it('a run that waits on a person can be answered', async () => {
    const ask = JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', triggers: [{ id: 'go', kind: 'manual', config: {} }], nodes: [{ id: 'ok', type: 'std.approve', version: 1, config: { title: 'Ship?' } }], edges: [] });
    await withDev({ '/work/f.json': ask }, async ({ post, get }) => {
      await post('/api/fire/go', {});
      let run: any;
      for (let i = 0; i < 100 && run?.status !== 'suspended'; i++) { await new Promise((r) => setTimeout(r, 20)); run = await (await get('/api/runs/dev-1')).json().catch(() => undefined); }
      expect(run).toMatchObject({ status: 'suspended', awaiting: ['ok@0.0'] });
      const after = await (await post('/api/runs/dev-1/answer', { activation: 'ok@0.0', value: 'approve' })).json() as any;
      expect(after.status).toBe('succeeded');
    });
  });

  it('runs a custom.* node the flow carries, and a reload that edits the module runs the new code', async () => {
    const make = (factor: number) => JSON.stringify({
      format: 'initfinity.flow/1', id: 'f', name: 'f', triggers: [{ id: 'go', kind: 'manual', config: {} }],
      modules: { 'custom.scale': { manifest: { type: 'custom.scale', version: 1, inputs: { in: { kind: 'number' } }, outputs: { out: { kind: 'number' } } }, code: `export default defineNode({ run(i) { return { out: i.in * ${factor} }; } });` } },
      nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 7 } }, { id: 't', type: 'custom.scale', version: 1, config: {} }], edges: [{ from: 'a.out', to: 't.in' }],
    });
    const finished = async (get: (p: string) => Promise<Response>, id: string) => {
      let run: { status?: string; outputs?: Record<string, unknown> } | undefined;
      for (let i = 0; i < 150 && run?.status !== 'succeeded'; i++) { await new Promise((r) => setTimeout(r, 20)); run = await (await get(`/api/runs/${id}`)).json().catch(() => undefined); }
      return run;
    };
    await withDev({ '/work/f.json': make(3) }, async ({ post, get, ctx }) => {
      await post('/api/fire/go', {});
      expect((await finished(get, 'dev-1'))?.outputs).toMatchObject({ 't.out': 21 });
      await ctx.fs.writeFile('/work/f.json', new TextEncoder().encode(make(5)));
      // The reload is debounced, so fire until the edited module answers.
      let out: Record<string, unknown> | undefined;
      for (let n = 2; n < 40 && out?.['t.out'] !== 35; n++) {
        await new Promise((r) => setTimeout(r, 40));
        await post('/api/fire/go', {});
        out = (await finished(get, `dev-${n}`))?.outputs;
      }
      expect(out).toMatchObject({ 't.out': 35 });
    });
  });
});

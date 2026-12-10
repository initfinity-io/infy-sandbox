// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineNode } from '@initfinity/node-api';
import { compile, type Permissions, type Registry } from '@initfinity/runtime';
import { createNodeHost, fileRunStore, runFlow, type NodeHostOptions } from './index.js';

const any = { kind: 'any', optional: true } as const;
const man = (type: string, over: object = {}) => ({ type, version: 1, inputs: { in: any }, outputs: { out: any }, config: {}, ...over });
const registry: Registry = { resolve: (type) => ({ manifest: man(type, type === 'x.get' ? { needs: ['net'] } : {}) as never, hash: `sha256:${type}`, executor: type === 'x.js' ? 'quickjs' : 'inline' }) };
const perms = (over: Partial<Permissions> = {}): Permissions => ({ net: {}, fs: false, env: false, exec: false, code: true, secrets: true, caps: [], ...over });
const flow = (nodes: object[], edges: object[] = []) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges });

const add = defineNode({ type: 'x.add', version: 1, inputs: { in: any }, outputs: { out: any }, run: (i) => ({ out: (i.in as number) + 1 }) });
const zero = defineNode({ type: 'x.zero', version: 1, inputs: {}, outputs: { out: any }, run: () => ({ out: 0 }) });
const base = (extra: Partial<NodeHostOptions> = {}): NodeHostOptions => ({
  nodes: {
    'x.add': { executor: 'inline', def: add },
    'x.zero': { executor: 'inline', def: zero },
    'x.js': { executor: 'quickjs', code: `export default { async run(i, ctx) { return { out: i.in * 10 }; } };` },
  },
  permissions: perms(), ...extra,
});
const plan = (nh: ReturnType<typeof createNodeHost>, f: object) => { const r = compile(f, registry, nh.info); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };
const two = flow([{ id: 'a', type: 'x.add' }, { id: 'b', type: 'x.js' }, { id: 'c', type: 'x.add' }], [{ from: 'a.out', to: 'b.in' }, { from: 'b.out', to: 'c.in' }]);
const seedFlow = { ...two, nodes: [{ version: 1, id: 's', type: 'x.zero', config: {} }, ...two.nodes], edges: [{ from: 's.out', to: 'a.in' }, ...two.edges] };

describe('createNodeHost and runFlow', () => {
  it('runs inline and QuickJS nodes in one flow and persists the log', async () => {
    const nh = createNodeHost(base());
    const dir = mkdtempSync(join(tmpdir(), 'infy-run-'));
    const store = fileRunStore(dir);
    const r = await (await runFlow(plan(nh, seedFlow), nh, { runId: 'r1', store })).done;
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['c.out']).toBe(11);
    expect((await store.load('r1')).length).toBe(r.events.length);
  });

  it('resumes a stored run without re-appending its events', async () => {
    const nh = createNodeHost(base());
    const store = fileRunStore(mkdtempSync(join(tmpdir(), 'infy-run-')));
    const p = plan(nh, seedFlow);
    const first = await (await runFlow(p, nh, { runId: 'r2', store })).done;
    const again = await (await runFlow(p, nh, { runId: 'r2', store, resume: true })).done;
    expect(again.status).toBe('succeeded');
    expect(again.state.outputs).toEqual(first.state.outputs);
    expect((await store.load('r2')).length).toBe(first.events.length);
  });

  it('refuses QuickJS code when code is not granted, naming the permission and no flag', async () => {
    const nh = createNodeHost(base({ permissions: perms({ code: false }) }));
    const r = await (await runFlow(plan(nh, flow([{ id: 'b', type: 'x.js' }])), nh)).done;
    expect(r.error).toMatchObject({ slug: 'permission-denied' });
    expect(r.error?.message).not.toMatch(/--/);
    // The grant rides on the node's own failure event, for hosts that want to say how to allow it.
    expect(r.events.find((e) => e.type === 'NodeFailed')).toMatchObject({ error: { data: { grant: 'code' } } });
  });

  it('suspends an inline node through ctx.suspend', async () => {
    const ask = defineNode({ type: 'x.ask', version: 1, suspends: true, inputs: { in: any }, outputs: { out: any }, run: (_i, ctx) => ctx.suspend!({ kind: 'approve', data: 'ok?' }) as never });
    const nh = createNodeHost(base({ nodes: { 'x.ask': { executor: 'inline', def: ask } } }));
    const r = await (await runFlow(plan(nh, flow([{ id: 'q', type: 'x.ask' }])), nh)).done;
    expect(r).toMatchObject({ status: 'suspended', awaiting: ['q@0.0'] });
  });

  it('records now and random only when a node calls them', async () => {
    const clocky = defineNode({ type: 'x.add', version: 1, inputs: { in: any }, outputs: { out: any }, run: async (_i, ctx) => ({ out: [await ctx.now(), await ctx.random()] }) });
    const nh = createNodeHost(base({ nodes: { 'x.add': { executor: 'inline', def: clocky }, 'x.zero': { executor: 'inline', def: zero } } }));
    const r = await (await runFlow(plan(nh, flow([{ id: 'z', type: 'x.zero' }, { id: 'a', type: 'x.add' }])), nh)).done;
    expect(r.events.filter((e) => e.type === 'EffectRecorded').map((e) => (e as { activation: string }).activation)).toEqual(['a@0.0', 'a@0.0']);
  });

  describe('fetch', () => {
    const serve = async () => {
      const seen: string[] = [];
      const server = http.createServer((req, res) => { seen.push(String(req.headers.authorization)); res.end('pong'); });
      await new Promise<void>((r) => server.listen(0, r));
      return { port: (server.address() as { port: number }).port, seen, close: () => server.close() };
    };
    const getter = (port: number, auth?: string) => defineNode({ type: 'x.get', version: 1, needs: ['net'], inputs: { in: any }, outputs: { out: any }, run: async (_i, ctx) => ({ out: await (await ctx.fetch!(`http://localhost:${port}/`, auth ? { auth: { $credential: auth } } : {})).text() }) });
    const f = (port: number) => flow([{ id: 'g', type: 'x.get', needs: { net: ['localhost'] } }]);

    it('goes through the guard, injects the credential late and taints http', async () => {
      const s = await serve();
      try {
        const nh = createNodeHost(base({ nodes: { 'x.get': { executor: 'inline', def: getter(s.port, 'api') } }, allowPrivate: true, credentials: { resolve: (n) => (n === 'api' ? 'sek' : undefined) } }));
        const r = await (await runFlow(plan(nh, f(s.port)), nh)).done;
        expect(r.state.outputs['g.out']).toBe('pong');
        expect(s.seen).toEqual(['Bearer sek']);
        expect(JSON.stringify(r.events)).not.toContain('sek');
        expect(r.state.acts['g@0.0']?.taint?.labels).toEqual(['http']);
      } finally { s.close(); }
    });

    it('sandboxed code can fetch but cannot attach a credential', async () => {
      const s = await serve();
      try {
        const code = `export default { async run(_i, ctx) { const r = await ctx.fetch('http://localhost:${s.port}/', { auth: { $credential: 'api' } }); return { out: await r.text() }; } };`;
        const nh = createNodeHost(base({ nodes: { 'x.js': { executor: 'quickjs', code } }, allowPrivate: true, credentials: { resolve: (n) => (n === 'api' ? 'sek' : undefined) } }));
        const r = await (await runFlow(plan(nh, flow([{ id: 'g', type: 'x.js', needs: { net: ['localhost'] } }])), nh)).done;
        expect(r.state.outputs['g.out']).toBe('pong');
        expect(s.seen).toEqual(['undefined']);
      } finally { s.close(); }
    });

    it('refuses to send a credential to a host that is not saved for it, before any request', async () => {
      const to = (url: string, scheme?: object) => defineNode({ type: 'x.get', version: 1, needs: ['net'], inputs: { in: any }, outputs: { out: any }, run: async (_i, ctx) => ({ out: await (await ctx.fetch!(url, { auth: { $credential: 'api', ...(scheme ? { scheme } : {}) } as never })).text() }) });
      const run = async (url: string, host: string, credentials: object, scheme?: object) => {
        const nh = createNodeHost(base({ nodes: { 'x.get': { executor: 'inline', def: to(url, scheme) } }, credentials: { resolve: () => 'sek', ...credentials } as never }));
        return (await runFlow(plan(nh, flow([{ id: 'g', type: 'x.get', needs: { net: [host] } }])), nh)).done;
      };
      const denied = await run('https://evil.example.test/', 'evil.example.test', { hosts: () => ['api.example.com'] });
      expect(denied.status).toBe('failed');
      expect(denied.error).toMatchObject({ slug: 'permission-denied' });
      expect(JSON.stringify(denied.events)).not.toContain('sek');
    });

    it('asks the owner once for an unsaved host, and does not ask when the credential is the URL', async () => {
      const asked: string[] = [];
      const to = (scheme?: object) => defineNode({ type: 'x.get', version: 1, needs: ['net'], inputs: { in: any }, outputs: { out: any }, run: async (_i, ctx) => ({ out: await (await ctx.fetch!('https://hook.example.test/x', { auth: { $credential: 'api', ...(scheme ? { scheme } : {}) } as never })).text() }) });
      for (const scheme of [undefined, { type: 'url' }]) {
        const nh = createNodeHost(base({ nodes: { 'x.get': { executor: 'inline', def: to(scheme) } }, credentials: { resolve: () => (scheme ? 'https://hooks.example.test/s' : 'sek'), approveHost: (n: string, h: string) => { asked.push(`${n}@${h}`); return false; } } }));
        await (await runFlow(plan(nh, flow([{ id: 'g', type: 'x.get', needs: { net: ['hook.example.test', 'hooks.example.test'] } }])), nh)).done;
      }
      expect(asked).toEqual(['api@hook.example.test']);
    });

    it('places the credential per its scheme', async () => {
      const seen: string[] = [];
      const server = http.createServer((req, res) => { seen.push(`${req.headers.authorization ?? ''}|${req.headers['x-key'] ?? ''}|${req.url}`); res.end('ok'); });
      await new Promise<void>((r) => server.listen(0, r));
      const port = (server.address() as { port: number }).port;
      try {
        const via = (scheme?: object) => defineNode({ type: 'x.get', version: 1, needs: ['net'], inputs: { in: any }, outputs: { out: any }, run: async (_i, ctx) => ({ out: await (await ctx.fetch!(`http://localhost:${port}/p`, { auth: { $credential: 'c', scheme } as never })).text() }) });
        for (const scheme of [{ type: 'basic' }, { type: 'header', name: 'X-Key' }, { type: 'query', name: 'k' }]) {
          const nh = createNodeHost(base({ nodes: { 'x.get': { executor: 'inline', def: via(scheme) } }, allowPrivate: true, credentials: { resolve: () => 'u:p' } }));
          await (await runFlow(plan(nh, f(port)), nh)).done;
        }
        expect(seen).toEqual([`Basic ${Buffer.from('u:p').toString('base64')}||/p`, '|u:p|/p', '||/p?k=u%3Ap']);
      } finally { server.close(); }
    });

    it('blocks private addresses unless allowed, and a missing credential fails without a call', async () => {
      const s = await serve();
      try {
        const blocked = createNodeHost(base({ nodes: { 'x.get': { executor: 'inline', def: getter(s.port) } } }));
        expect((await (await runFlow(plan(blocked, f(s.port)), blocked)).done).error).toMatchObject({ slug: 'egress-blocked' });
        const noCred = createNodeHost(base({ nodes: { 'x.get': { executor: 'inline', def: getter(s.port, 'gone') } }, allowPrivate: true }));
        expect((await (await runFlow(plan(noCred, f(s.port)), noCred)).done).error).toMatchObject({ slug: 'credential-unavailable' });
        expect(s.seen).toEqual([]);
      } finally { s.close(); }
    });
  });
});

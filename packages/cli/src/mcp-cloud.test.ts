// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry } from './index.js';
import { nodeFs } from './fs.js';
import { rootedFs } from './rooted-fs.js';
import { FAKE_FLOW_ID, FAKE_TOKEN, fakeApi, testContext, type FakeApiOptions } from './testing.js';

const reg = createRegistry();
await reg.ready();

const ALL_SCOPES = ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'executions:read'];

/** Runs `initfinity mcp` against the fake API, sends the requests, and returns the replies by request id. */
async function session(options: { tools: string; api?: FakeApiOptions; env?: Record<string, string>; requests: Array<{ method: string; params?: unknown }>; extra?: string[] }) {
  const api = fakeApi(options.api ?? { scopes: ALL_SCOPES });
  const ctx = Object.assign(testContext(), { env: options.env ?? { INITFINITY_TOKEN: FAKE_TOKEN }, fetch: api.fetch });
  ctx.registry = reg;
  const out: Array<any> = [];
  ctx.stdio = {
    lines: (async function* () {
      for (const [i, r] of options.requests.entries()) yield JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...r });
    })(),
    write: (l) => void out.push(JSON.parse(l)),
  };
  const result = await reg.run(['mcp', '--tools', options.tools, ...(options.extra ?? [])], ctx);
  return { api, ctx, out, result };
}

const list = { method: 'tools/list' };
const call = (name: string, args: unknown = {}) => ({ method: 'tools/call', params: { name, arguments: args } });
const names = (reply: any) => (reply.result.tools as Array<{ name: string }>).map((t) => t.name);

describe('mcp cloud tools: which tools are offered', () => {
  it('offers no cloud tool without a token, and says why on stderr', async () => {
    const s = await session({ tools: 'read,cloud-read,cloud-write,cloud-run', env: {}, requests: [list] });
    const offered = names(s.out[0]);
    expect(offered).toContain('check');
    expect(offered.filter((n) => n.startsWith('flows_') || n === 'whoami' || n === 'usage')).toEqual([]);
    expect(s.ctx.logs.join('\n')).toContain('cloud tools are off');
  });

  it('offers nothing from the cloud unless a cloud profile was asked for, and makes no request', async () => {
    const s = await session({ tools: 'all', requests: [list] });
    expect(names(s.out[0]).filter((n) => n.startsWith('flows_'))).toEqual([]);
    expect(s.api.requests).toEqual([]);
  });

  it('offers exactly the tools the token has scopes for', async () => {
    const s = await session({ tools: 'cloud-read,cloud-write,cloud-run', api: { scopes: ['account:read', 'flows:read'] }, requests: [list] });
    expect(names(s.out[0])).toEqual(['flows_diff', 'flows_list', 'flows_link', 'flows_published', 'flows_pull', 'flows_schedules', 'flows_unlink', 'flows_versions', 'orgs_list', 'usage', 'whoami'].sort());
  });

  it('adds each tier only when asked, and all of them for a full token', async () => {
    const read = names((await session({ tools: 'cloud-read', requests: [list] })).out[0]);
    expect(read).toEqual(['flows_diff', 'flows_list', 'flows_published', 'flows_pull', 'flows_runs', 'flows_schedules', 'flows_versions', 'orgs_list', 'usage', 'whoami'].sort());
    const write = names((await session({ tools: 'cloud-write', requests: [list] })).out[0]);
    expect(write).toEqual(['flows_link', 'flows_push', 'flows_restore', 'flows_unlink']);
    const run = names((await session({ tools: 'cloud-run', requests: [list] })).out[0]);
    expect(run).toEqual(['flows_disable', 'flows_enable', 'flows_run']);
  });

  it('never offers login, logout or a tool outside the profile', async () => {
    const s = await session({ tools: 'cloud-read', requests: [list, call('flows_push', {}), call('login', {})] });
    expect(names(s.out[0])).not.toContain('login');
    expect(s.out[1].error.code).toBe(-32602);
    expect(s.out[2].error.code).toBe(-32602);
  });

  it('rejects an unknown profile', async () => {
    const s = await session({ tools: 'cloud-everything', requests: [list] });
    expect(s.result.exit).toBe(2);
  });

  it('describes the scope a tool needs, hides api-url, and marks flow text untrusted', async () => {
    const s = await session({ tools: 'cloud-read,cloud-run', requests: [list] });
    const tools = s.out[0].result.tools as Array<any>;
    const pull = tools.find((t) => t.name === 'flows_pull');
    expect(pull.description).toContain('Needs the flows:read scope');
    expect(pull._meta['initfinity/untrusted']).toContain('text');
    for (const t of tools) expect(t.inputSchema.properties['api-url'], t.name).toBeUndefined();
    const deploy = tools.find((t) => t.name === 'flows_enable');
    expect(deploy.inputSchema.properties.confirm.type).toBe('boolean');
    expect(deploy.description).toContain('Requires confirm: true');
  });
});

describe('mcp cloud tools: calls', () => {
  it('lists flows with the token, labels the client, and repeats the untrusted fields', async () => {
    const s = await session({ tools: 'cloud-read', requests: [call('flows_list')] });
    const r = s.out[0].result;
    expect(r.isError).toBe(false);
    expect(r.structuredContent.flows[0].id).toBe(FAKE_FLOW_ID);
    expect(r._meta['initfinity/untrusted']).toEqual(['flows[].name']);
    const flowReq = s.api.requests.find((q) => q.path.endsWith('/flows'))!;
    expect(flowReq.headers.get('x-initfinity-client')).toBe('mcp');
    expect(flowReq.headers.get('authorization')).toBe(`Bearer ${FAKE_TOKEN}`);
  });

  it('refuses to send the token to another address', async () => {
    const s = await session({ tools: 'cloud-read', requests: [call('flows_list', { 'api-url': 'https://evil.example' })] });
    const r = s.out[0].result;
    expect(r.isError).toBe(true);
    expect(r.structuredContent.error.code).toBe('USAGE_UNKNOWN_FLAG');
    expect(s.api.requests.every((q) => !q.path.endsWith('/flows'))).toBe(true);
  });

  it('refuses enable, disable and restore until confirm is true, without calling the API', async () => {
    const s = await session({
      tools: 'cloud-write,cloud-run',
      requests: [
        call('flows_enable', { flow: FAKE_FLOW_ID }),
        call('flows_disable', { flow: FAKE_FLOW_ID, confirm: false }),
        call('flows_restore', { flow: FAKE_FLOW_ID, version: FAKE_FLOW_ID }),
      ],
    });
    for (const i of [0, 1, 2]) {
      expect(s.out[i].result.isError).toBe(true);
      expect(s.out[i].result.structuredContent.error.code).toBe('CONFIRMATION_REQUIRED');
      expect(s.out[i].result.structuredContent.error.hint).toContain('confirm: true');
    }
    expect(s.api.requests.map((q) => q.path).filter((p) => p !== '/api/cli/v1/whoami')).toEqual([]);
  });

  it('deploys once confirm is true', async () => {
    const s = await session({ tools: 'cloud-run', requests: [call('flows_enable', { flow: FAKE_FLOW_ID, confirm: true })] });
    expect(s.out[0].result.isError).toBe(false);
    expect(s.out[0].result.structuredContent).toMatchObject({ id: FAKE_FLOW_ID, enabled: true });
    expect(s.api.requests.some((q) => q.method === 'POST' && q.path.endsWith('/deploy'))).toBe(true);
  });

  it('keeps publishing in its own profile, offered only with the flows:publish scope', async () => {
    const without = names((await session({ tools: 'cloud-publish', requests: [list] })).out[0]);
    expect(without).toEqual([]);
    const withScope = names((await session({ tools: 'cloud-run,cloud-publish', api: { scopes: [...ALL_SCOPES, 'flows:publish'] }, requests: [list] })).out[0]);
    expect(withScope).toEqual(['flows_disable', 'flows_enable', 'flows_publish', 'flows_run', 'flows_unpublish']);
  });

  it('never offers a credentials tool under any profile, so a secret cannot pass through an agent', async () => {
    const s = await session({
      tools: 'read,authoring,all,cloud-read,cloud-write,cloud-run,cloud-publish',
      api: { scopes: [...ALL_SCOPES, 'flows:publish', 'credentials:manage', 'credentials:use'] },
      requests: [list],
    });
    const offered = names(s.out[0]);
    expect(offered.length).toBeGreaterThan(10);
    expect(offered.filter((n) => n.startsWith('credentials'))).toEqual([]);
    // Terminal-only commands: they would change the saved sign-in or fill storage on a model's say-so.
    expect(offered.filter((n) => n === 'backups_create' || n === 'org_use')).toEqual([]);
    const called = await session({ tools: 'all', requests: [call('credentials_create', { name: 'x' })] });
    expect(called.out[0].error ?? called.out[0].result.isError).toBeTruthy();
  });

  it('refuses publish and unpublish until confirm is true, then publishes', async () => {
    const api = { scopes: [...ALL_SCOPES, 'flows:publish'] };
    const refused = await session({
      tools: 'cloud-publish',
      api,
      requests: [call('flows_publish', { flow: FAKE_FLOW_ID, slug: 'daily-digest' }), call('flows_unpublish', { slug: 'daily-digest' })],
    });
    for (const i of [0, 1]) expect(refused.out[i].result.structuredContent.error.code).toBe('CONFIRMATION_REQUIRED');
    expect(refused.api.requests.some((q) => q.path.includes('/publish'))).toBe(false);

    const ok = await session({ tools: 'cloud-publish', api, requests: [call('flows_publish', { flow: FAKE_FLOW_ID, slug: 'daily-digest', confirm: true })] });
    expect(ok.out[0].result.isError).toBe(false);
    expect(ok.out[0].result.structuredContent).toMatchObject({ slug: 'daily-digest', url: 'https://initfinity.io/f/dev/daily-digest' });
  });

  it('pushes to a draft flow freely, but needs confirm for a live one', async () => {
    const draft = await session({
      tools: 'cloud-read,cloud-write',
      requests: [call('flows_pull', { id: FAKE_FLOW_ID, out: 'x.fdl' }), call('flows_push', { file: 'x.fdl' })],
    });
    expect(draft.out[1].result.isError).toBe(false);

    // A live flow: pull, edit, push.
    const api = fakeApi({ scopes: ALL_SCOPES });
    api.remote.enabled = true;
    const ctx = Object.assign(testContext(), { env: { INITFINITY_TOKEN: FAKE_TOKEN }, fetch: api.fetch });
    ctx.registry = reg;
    const out: any[] = [];
    const send = async (id: number, req: unknown) => {
      ctx.stdio = { lines: (async function* () { yield JSON.stringify({ jsonrpc: '2.0', id, ...(req as object) }); })(), write: (l) => void out.push(JSON.parse(l)) };
      await reg.run(['mcp', '--tools', 'cloud-read,cloud-write'], ctx);
      return out.at(-1).result;
    };
    expect((await send(1, call('flows_pull', { id: FAKE_FLOW_ID, out: 'x.fdl' }))).isError).toBe(false);
    const text = await ctx.fs.readText('/work/x.fdl');
    await ctx.fs.writeFile('/work/x.fdl', text.replace('value=10', 'value=11'));

    const blocked = await send(2, call('flows_push', { file: 'x.fdl' }));
    expect(blocked.isError).toBe(true);
    expect(blocked.structuredContent.error.code).toBe('CONFIRMATION_REQUIRED');
    expect(api.requests.some((q) => q.method === 'PUT')).toBe(false);

    // A dry run changes nothing, so it needs no confirmation.
    expect((await send(3, call('flows_push', { file: 'x.fdl', 'dry-run': true }))).isError).toBe(false);

    const done = await send(4, call('flows_push', { file: 'x.fdl', confirm: true }));
    expect(done.isError).toBe(false);
    expect(done.structuredContent.action).toBe('updated');
    expect(api.requests.some((q) => q.method === 'PUT')).toBe(true);
  });

  it('passes a scope the API refuses mid-session through as an auth error', async () => {
    const s = await session({
      tools: 'cloud-read',
      api: {
        scopes: ALL_SCOPES,
        override: (req) => (req.path.endsWith('/flows') ? new Response(JSON.stringify({ error: { code: 'scope_missing', message: 'This token lacks the flows:read scope' } }), { status: 403, headers: { 'content-type': 'application/json' } }) : undefined),
      },
      requests: [call('flows_list')],
    });
    expect(s.out[0].result.isError).toBe(true);
    expect(s.out[0].result.structuredContent.error.code).toBe('AUTH_REQUIRED');
  });
});

describe('mcp file access', () => {
  it('keeps pull and push inside the working directory', async () => {
    const s = await session({
      tools: 'cloud-read,cloud-write',
      requests: [
        call('flows_pull', { id: FAKE_FLOW_ID, out: '../outside.fdl' }),
        call('flows_pull', { id: FAKE_FLOW_ID, out: '/etc/cron.d/evil' }),
        call('flows_push', { file: '/etc/passwd' }),
        call('flows_pull', { id: FAKE_FLOW_ID, out: 'inside.fdl' }),
      ],
    });
    for (const i of [0, 1, 2]) {
      expect(s.out[i].result.isError, String(i)).toBe(true);
      expect(s.out[i].result.structuredContent.error.code).toBe('USAGE_INVALID_VALUE');
    }
    expect(s.out[3].result.isError).toBe(false);
    expect(await s.ctx.fs.exists('/outside.fdl')).toBe(false);
  });

  it('allows another folder given with --root', async () => {
    const s = await session({ tools: 'cloud-read', extra: ['--root', '/shared'], requests: [call('flows_pull', { id: FAKE_FLOW_ID, out: '/shared/a.fdl' })] });
    expect(s.out[0].result.isError).toBe(false);
    expect(await s.ctx.fs.exists('/shared/a.fdl')).toBe(true);
  });

  it('also holds the offline authoring tools to the roots', async () => {
    const s = await session({ tools: 'authoring', requests: [call('format', { paths: ['/etc/hosts'], write: true })] });
    expect(s.out[0].result.isError).toBe(true);
  });
});

describe('rootedFs on a real disk', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'infy-roots-'));
  const project = path.join(base, 'project');
  const secret = path.join(base, 'secret');
  mkdirSync(project);
  mkdirSync(secret);
  writeFileSync(path.join(secret, 'key.txt'), 'private');
  writeFileSync(path.join(project, 'ok.txt'), 'fine');
  symlinkSync(secret, path.join(project, 'link'));
  const fs = rootedFs(nodeFs(), [project], project);

  it('reads inside, refuses outside and `..`', async () => {
    expect(await fs.readText('ok.txt')).toBe('fine');
    await expect(fs.readText('../secret/key.txt')).rejects.toThrow(/outside/);
    await expect(fs.writeFile(path.join(base, 'new.txt'), 'x')).rejects.toThrow(/outside/);
  });

  it('refuses a symbolic link that leaves the folder, for reads and for new files under it', async () => {
    await expect(fs.readText('link/key.txt')).rejects.toThrow(/outside/);
    await expect(fs.writeFile('link/planted.txt', 'x')).rejects.toThrow(/outside/);
    expect(await fs.exists('link/key.txt')).toBe(false);
  });

  it('answers false for exists outside instead of throwing, so config search stops at the edge', async () => {
    expect(await fs.exists(path.join(base, 'secret', 'key.txt'))).toBe(false);
    expect(await fs.isDirectory(base)).toBe(false);
  });

  it('allows writing a new file in a new folder inside', async () => {
    await fs.writeFile('sub/dir/new.txt', 'x');
    expect(await fs.readText('sub/dir/new.txt')).toBe('x');
  });
});

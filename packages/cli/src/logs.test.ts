// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createRegistry } from './index.js';
import { FAKE_FLOW_ID, FAKE_TOKEN, fakeApi, testContext, type FakeApiOptions, type FakeRequest } from './testing.js';

const reg = createRegistry();
const ID = FAKE_FLOW_ID;
const EXEC = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const run = (n: number, status: string, over: Record<string, unknown> = {}) => ({
  id: EXEC(n), status, error: status === 'failed' ? 'Node failed' : null, durationMs: status === 'completed' || status === 'failed' ? 40 + n : null,
  createdAt: `2026-01-05T10:00:0${n}.000Z`, updatedAt: `2026-01-05T10:00:0${n}.500Z`, ...over,
});
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The list endpoint answers `script[poll]` (the last entry repeats); a function entry may throw a Response instead. */
function setup(script: Array<ReturnType<typeof run>[] | Response>, extra: FakeApiOptions = {}, machine = true) {
  let polls = 0;
  const listCalls: FakeRequest[] = [];
  const api = fakeApi({
    scopes: ['account:read', 'flows:read', 'executions:read'],
    ...extra,
    override: (req) => {
      if (req.path !== `/api/cli/v1/flows/${ID}/executions`) return undefined;
      listCalls.push(req);
      const next = script[Math.min(polls++, script.length - 1)]!;
      return next instanceof Response ? next.clone() : jsonRes({ executions: next });
    },
  });
  let clock = Date.parse('2026-01-05T10:00:00Z');
  const sleeps: number[] = [];
  const lines: string[] = [];
  const logs: string[] = [];
  const ctx = Object.assign(testContext(), {
    env: { INITFINITY_TOKEN: FAKE_TOKEN },
    fetch: api.fetch,
    now: () => clock,
    sleep: async (ms: number) => { sleeps.push(ms); clock += ms; },
    machine,
    stdio: { lines: (async function* () {})(), write: (l: string) => void lines.push(l) },
  });
  ctx.log = (m: string) => void logs.push(m);
  return { ctx, lines, logs, sleeps, listCalls, api };
}
const events = (lines: string[]) => lines.map((l) => JSON.parse(l) as { event: string; execution?: { id: string; status: string }; reason?: string; events?: number; flowId?: string; untrusted?: string[] });

describe('flows logs', () => {
  it('prints the latest runs oldest first and stops', async () => {
    const s = setup([[run(3, 'completed'), run(2, 'failed'), run(1, 'completed')]]);
    const r = await reg.run(['flows', 'logs', ID], s.ctx);
    expect(r.envelope.ok).toBe(true);
    const e = events(s.lines);
    expect(e.map((x) => x.execution?.id ?? x.event)).toEqual([EXEC(1), EXEC(2), EXEC(3), 'end']);
    expect(e[0]).toMatchObject({ event: 'run', flowId: ID, untrusted: ['execution.error'] });
    expect(e.at(-1)).toMatchObject({ event: 'end', reason: 'done', events: 3 });
    expect(s.listCalls).toHaveLength(1);
    expect(s.listCalls[0]!.query.get('limit')).toBe('10');
    expect(s.sleeps).toEqual([]);
  });

  it('prints readable lines in a terminal, errors flattened and clipped', async () => {
    const s = setup([[run(1, 'failed', { error: 'line one\nline two ' + 'x'.repeat(300) })]], {}, false);
    await reg.run(['flows', 'logs', ID], s.ctx);
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toContain(`${EXEC(1)}  failed`);
    expect(s.lines[0]).toContain('line one line two');
    expect(s.lines[0]!.length).toBeLessThan(260);
    expect(s.lines[0]).not.toContain('\n');
  });

  it('follows: prints only new runs and status changes, backing off while idle and resetting on activity', async () => {
    const s = setup([
      [run(1, 'completed')],
      [run(1, 'completed')], // nothing new
      [run(1, 'completed')], // nothing new
      [run(2, 'queued'), run(1, 'completed')], // a run starts
      [run(2, 'running'), run(1, 'completed')],
      [run(2, 'completed'), run(1, 'completed')],
      [run(2, 'completed'), run(1, 'completed')],
    ]);
    const r = await reg.run(['flows', 'logs', ID, '--follow', '--timeout', '30'], s.ctx);
    expect(r.envelope.ok).toBe(true);
    const runs = events(s.lines).filter((x) => x.event === 'run').map((x) => `${x.execution!.id.slice(-1)}:${x.execution!.status}`);
    expect(runs).toEqual(['1:completed', '2:queued', '2:running', '2:completed']);
    expect(events(s.lines).at(-1)).toMatchObject({ event: 'end', reason: 'timeout', events: 4 });
    // 2s, then 3s, 4.5s while idle; back to 2s after a change.
    expect(s.sleeps.slice(0, 3)).toEqual([2000, 3000, 4500]);
    expect(s.sleeps[3]).toBe(2000);
    expect(s.sleeps[4]).toBe(2000);
    expect(Math.max(...s.sleeps)).toBeLessThanOrEqual(15_000);
    expect(s.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(30_000);
    // Polls ask for the full window, the first read for --limit.
    expect(s.listCalls[0]!.query.get('limit')).toBe('10');
    expect(s.listCalls[1]!.query.get('limit')).toBe('50');
  });

  it('never waits past the timeout', async () => {
    const s = setup([[run(1, 'completed')]]);
    await reg.run(['flows', 'logs', ID, '--follow', '--timeout', '5'], s.ctx);
    expect(s.sleeps.reduce((a, b) => a + b, 0)).toBe(5000);
    expect(events(s.lines).at(-1)!.reason).toBe('timeout');
  });

  it('stops at once when interrupted', async () => {
    const s = setup([[run(1, 'completed')]]);
    const abort = new AbortController();
    s.ctx.sleep = async () => abort.abort();
    Object.assign(s.ctx, { signal: abort.signal });
    const r = await reg.run(['flows', 'logs', ID, '--follow'], s.ctx);
    expect(r.envelope.ok).toBe(true);
    expect(events(s.lines).at(-1)).toMatchObject({ event: 'end', reason: 'interrupted' });
  });

  it('rides out a few dropped connections and rate limits', async () => {
    const down = new Response(JSON.stringify({ error: { code: 'unavailable', message: 'down' } }), { status: 503 });
    const limited = new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'slow down' } }), { status: 429, headers: { 'retry-after': '5' } });
    const s = setup([[run(1, 'completed')], down, limited, [run(2, 'completed'), run(1, 'completed')]]);
    await reg.run(['flows', 'logs', ID, '--follow', '--timeout', '60'], s.ctx);
    expect(events(s.lines).filter((x) => x.event === 'run').map((x) => x.execution!.id.slice(-1))).toEqual(['1', '2']);
    expect(s.logs.filter((m) => m.startsWith('warning')).length).toBe(2);
    expect(s.sleeps.slice(0, 3)).toEqual([2000, 4000, 8000]);
  });

  it('gives up after repeated failures, and at once for a sign-in or missing-flow problem', async () => {
    const down = new Response(JSON.stringify({ error: { code: 'unavailable', message: 'down' } }), { status: 503 });
    const s = setup([[run(1, 'completed')], down]);
    const r = await reg.run(['flows', 'logs', ID, '--follow', '--timeout', '600'], s.ctx);
    expect(r.envelope.ok).toBe(false);
    expect((r.envelope as { error: { code: string } }).error.code).toBe('NETWORK');
    expect(s.listCalls).toHaveLength(1 + 5);

    const gone = setup([[run(1, 'completed')], new Response(JSON.stringify({ error: { code: 'not_found', message: 'Flow not found' } }), { status: 404 })]);
    const r2 = await reg.run(['flows', 'logs', ID, '--follow'], gone.ctx);
    expect((r2.envelope as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    expect(gone.listCalls).toHaveLength(2);
  });

  it('needs the executions:read scope and checks its numbers', async () => {
    // No override here, so the fake server enforces the scope itself.
    const api = fakeApi({ scopes: ['account:read', 'flows:read'] });
    const ctx = Object.assign(testContext(), { env: { INITFINITY_TOKEN: FAKE_TOKEN }, fetch: api.fetch });
    const r = await reg.run(['flows', 'logs', ID], ctx);
    expect((r.envelope as { error: { code: string } }).error.code).toBe('AUTH_REQUIRED');
    for (const bad of [['--limit', '0'], ['--limit', '51'], ['--timeout', '0'], ['--timeout', '3601']]) {
      const x = await reg.run(['flows', 'logs', ID, ...bad], setup([[]]).ctx);
      expect(x.envelope.ok, bad.join(' ')).toBe(false);
    }
  });

  it('is not offered over MCP, which answers once per call', async () => {
    const { mcpTools } = await import('./mcp.js');
    await reg.ready();
    for (const profile of ['read', 'all', 'cloud-read'] as const) {
      expect(mcpTools(reg, profile, ['executions:read', 'flows:read', 'account:read']).map((t) => t.tool.name)).not.toContain('flows_logs');
    }
  });
});

describe('flows schedules', () => {
  const ctxFor = (enabled: boolean, scopes?: string[]) => {
    const api = fakeApi({ scopes: scopes ?? ['account:read', 'flows:read'] });
    api.remote.enabled = enabled;
    const ctx = Object.assign(testContext(), { env: { INITFINITY_TOKEN: FAKE_TOKEN }, fetch: api.fetch });
    return { api, ctx };
  };

  it('lists a live flow\'s schedule with its next run, and marks flow text untrusted', async () => {
    const { ctx, api } = ctxFor(true);
    const r = await reg.run(['flows', 'schedules'], ctx);
    expect(r.envelope).toMatchObject({ ok: true, data: { schedules: [{ flowId: ID, cron: '0 9 * * *', nextRunAt: '2026-01-06T09:00:00.000Z', lastRunAt: null }] } });
    expect((r.envelope as unknown as { untrusted: string[] }).untrusted).toEqual(['schedules[].flowName', 'schedules[].nodeId']);
    expect(api.requests.at(-1)!.query.get('limit')).toBe('50');
    expect(api.requests.at(-1)!.query.has('flow')).toBe(false);
  });

  it('narrows to one flow by id', async () => {
    const { ctx, api } = ctxFor(true);
    await reg.run(['flows', 'schedules', ID], ctx);
    expect(api.requests.at(-1)!.query.get('flow')).toBe(ID);
  });

  it('says why there is nothing when the flow is switched off', async () => {
    const { ctx } = ctxFor(false);
    const r = await reg.run(['flows', 'schedules'], ctx);
    expect(r.envelope).toMatchObject({ ok: true, data: { schedules: [] } });
    const cmd = r.command!;
    expect(cmd.render!({ apiUrl: 'x', schedules: [] } as never, ctx)).toMatch(/switched on/);
  });

  it('needs the flows:read scope', async () => {
    const { ctx } = ctxFor(true, ['account:read']);
    const r = await reg.run(['flows', 'schedules'], ctx);
    expect((r.envelope as { error: { code: string } }).error.code).toBe('AUTH_REQUIRED');
  });

  it('is a cloud-read MCP tool', async () => {
    const { mcpTools } = await import('./mcp.js');
    await reg.ready();
    expect(mcpTools(reg, 'cloud-read', ['flows:read', 'account:read']).map((t) => t.tool.name)).toContain('flows_schedules');
    expect(mcpTools(reg, 'cloud-read', ['account:read']).map((t) => t.tool.name)).not.toContain('flows_schedules');
    expect(mcpTools(reg, 'read').map((t) => t.tool.name)).not.toContain('flows_schedules');
  });
});

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/* eslint-disable @typescript-eslint/no-explicit-any */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import { createRegistry } from './index.js';
import { defineCommand } from './define.js';
import { Registry } from './registry.js';
import { createMcpHandler } from './mcp.js';
import { capResult, MAX_RESULT_BYTES } from './mcp-cap.js';
import { clientRootPaths } from './mcp-roots.js';
import { FAKE_FLOW_ID, FAKE_TOKEN, fakeApi, testContext } from './testing.js';

const reg = createRegistry();
await reg.ready();
const SCOPES = ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'executions:read'];
const HOME = '/home/me';

type Msg = Record<string, any>;
/**
 * Runs `initfinity mcp` as an editor would: `script` is called with the replies so far and returns the next
 * message to send (or undefined to hang up), so the client can answer the server's own `roots/list` request.
 */
async function converse(extra: string[], script: (out: Msg[], step: number) => Msg | undefined) {
  const api = fakeApi({ scopes: SCOPES });
  const ctx = Object.assign(testContext(), { env: { INITFINITY_TOKEN: FAKE_TOKEN, HOME }, fetch: api.fetch });
  ctx.registry = reg;
  const out: Msg[] = [];
  ctx.stdio = {
    lines: (async function* () {
      for (let step = 0; ; step++) {
        const next = script(out, step);
        if (!next) return;
        yield JSON.stringify({ jsonrpc: '2.0', ...next });
      }
    })(),
    write: (l) => void out.push(JSON.parse(l)),
  };
  await reg.run(['mcp', '--tools', 'cloud-read', ...extra], ctx);
  return { out, ctx };
}

/** A `file:` URI for a path, with the drive letter Windows needs. */
const uri = (p: string) => pathToFileURL(path.resolve(p)).href;
const pull = (id: number, to: string) => ({ id, method: 'tools/call', params: { name: 'flows_pull', arguments: { id: FAKE_FLOW_ID, out: to } } });
const roots = (...uris: string[]) => (out: Msg[]) => ({ id: out.find((m) => m.method === 'roots/list')!.id, result: { roots: uris.map((u) => ({ uri: u })) } });

/** initialize, initialized, (answer roots/list), then one pull to `to`. Returns the pull's reply. */
async function pullAfterRoots(extra: string[], declared: string[] | null, to: string, capabilities: Msg = { roots: {} }) {
  const { out } = await converse(extra, (o, step) => {
    if (step === 0) return { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities, clientInfo: { name: 't', version: '1' } } };
    if (step === 1) return { method: 'notifications/initialized' };
    if (step === 2) return declared && o.some((m) => m.method === 'roots/list') ? roots(...declared)(o) : { id: 90, method: 'ping' };
    if (step === 3) return pull(2, to);
    return undefined;
  });
  return { out, reply: out.find((m) => m.id === 2)! };
}

describe('client-declared roots', () => {
  it('are ignored unless the server was started with --roots-from-client, and no request is sent', async () => {
    const { out, reply } = await pullAfterRoots([], [uri('/proj')], '/proj/a.fdl');
    expect(out.some((m) => m.method === 'roots/list')).toBe(false);
    expect(reply.result.isError).toBe(true);
  });

  it('are allowed when asked for, and everything else stays refused', async () => {
    const ok = await pullAfterRoots(['--roots-from-client'], [uri('/proj')], '/proj/a.fdl');
    expect(ok.out.filter((m) => m.method === 'roots/list')).toHaveLength(1);
    expect(ok.reply.result.isError).toBe(false);
    const no = await pullAfterRoots(['--roots-from-client'], [uri('/proj')], '/elsewhere/a.fdl');
    expect(no.reply.result.isError).toBe(true);
  });

  it('are not asked for when the client does not support them', async () => {
    const { out, reply } = await pullAfterRoots(['--roots-from-client'], null, '/proj/a.fdl', {});
    expect(out.some((m) => m.method === 'roots/list')).toBe(false);
    expect(reply.result.isError).toBe(true);
  });

  it('never include /, the home directory, or a folder above it', async () => {
    for (const bad of [uri('/'), uri(HOME), uri('/home'), 'http://example.com/proj', 'file://otherhost/proj', 'not a uri']) {
      const r = await pullAfterRoots(['--roots-from-client'], [bad], '/home/me/.ssh/x.fdl');
      expect(r.reply.result.isError, bad).toBe(true);
    }
    const inside = await pullAfterRoots(['--roots-from-client'], [uri(`${HOME}/project`)], `${HOME}/project/a.fdl`);
    expect(inside.reply.result.isError).toBe(false);
  });

  it('are replaced when the client says they changed', async () => {
    const { out } = await converse(['--roots-from-client'], (o, step) => {
      if (step === 0) return { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { roots: { listChanged: true } } } };
      if (step === 1) return { method: 'notifications/initialized' };
      if (step === 2) return roots(uri('/one'))(o);
      if (step === 3) return pull(2, '/one/a.fdl');
      if (step === 4) return { method: 'notifications/roots/list_changed' };
      if (step === 5) return { id: o.filter((m) => m.method === 'roots/list').at(-1)!.id, result: { roots: [{ uri: uri('/two') }] } };
      if (step === 6) return pull(3, '/one/b.fdl');
      if (step === 7) return pull(4, '/two/b.fdl');
      return undefined;
    });
    expect(out.filter((m) => m.method === 'roots/list')).toHaveLength(2);
    expect(out.find((m) => m.id === 2)!.result.isError).toBe(false);
    expect(out.find((m) => m.id === 3)!.result.isError).toBe(true);
    expect(out.find((m) => m.id === 4)!.result.isError).toBe(false);
  });

  it('survive a client that answers with an error or junk', async () => {
    const { out } = await converse(['--roots-from-client'], (o, step) => {
      if (step === 0) return { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { roots: {} } } };
      if (step === 1) return { method: 'notifications/initialized' };
      if (step === 2) return { id: o.find((m) => m.method === 'roots/list')!.id, error: { code: -32601, message: 'no' } };
      if (step === 3) return { id: 'unrelated', result: { roots: [{ uri: uri('/x') }] } };
      if (step === 4) return pull(2, '/x/a.fdl');
      return undefined;
    });
    expect(out.find((m) => m.id === 2)!.result.isError).toBe(true);
  });
});

describe('clientRootPaths', () => {
  it('keeps local project folders and drops the rest', () => {
    expect(clientRootPaths([{ uri: uri('/a/b') }, { uri: uri('/a/b') }, { uri: uri('/c').replace('file://', 'file://localhost') }, { uri: 5 }, null], HOME)).toEqual([path.resolve('/a/b'), path.resolve('/c')]);
    expect(clientRootPaths('nope')).toEqual([]);
    expect(clientRootPaths(Array.from({ length: 200 }, (_, i) => ({ uri: uri(`/p${i}`) }))).length).toBe(64);
  });
  it('decodes escapes and resolves dot segments', () => {
    expect(clientRootPaths([{ uri: `${uri('/')}my%20proj/../real` }])).toEqual([path.resolve('/real')]);
  });
});

describe('result size cap', () => {
  const big = (n: number) => 'x'.repeat(n);

  it('leaves a small result alone', () => {
    const data = { a: 'hi', list: [1, 2, 3] };
    expect(capResult(data, 40)).toEqual({ data });
  });

  it('cuts the longest text, keeps the shape, and says what was dropped', () => {
    const data = { id: 'f1', definition: big(500_000), note: 'short' };
    const r = capResult(data, 60);
    expect(Object.keys(r.data)).toEqual(['id', 'definition', 'note']);
    expect(r.data.note).toBe('short');
    expect(r.data.definition).toMatch(/\[truncated: \d+ of 500000 characters shown\]$/);
    expect(JSON.stringify(r.data).length + 60).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(r.truncated!.bytes).toBeGreaterThan(500_000);
    expect(r.truncated!.shown).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(data.definition.length).toBe(500_000); // the original is untouched
  });

  it('counts bytes, not characters, and never splits a character in half', () => {
    const r = capResult({ t: '😀'.repeat(60_000) }, 20);
    expect(new TextEncoder().encode(JSON.stringify(r.data)).length + 20).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(r.data.t).not.toMatch(/[\ud800-\udbff]\n\[truncated/);
    expect(() => encodeURIComponent(r.data.t)).not.toThrow();
  });

  it('drops list items from the end when there is no long text', () => {
    const r = capResult({ runs: Array.from({ length: 5000 }, (_, i) => ({ id: `run-${i}`, status: 'completed' })) }, 20);
    expect(r.data.runs.length).toBeLessThan(5000);
    expect(r.data.runs[0]).toEqual({ id: 'run-0', status: 'completed' });
    expect(r.truncated).toBeDefined();
    expect(JSON.stringify(r.data).length + 20).toBeLessThanOrEqual(MAX_RESULT_BYTES);
  });

  it('is applied to every tool result an MCP client receives, without turning it into an error', async () => {
    const r = new Registry().register(
      defineCommand({
        path: ['huge'], summary: 's', examples: [], input: z.object({}), output: z.object({ text: z.string(), n: z.number() }),
        errors: [], scopes: [], effect: 'read', idempotent: true, untrusted: ['text'],
        handler: () => ({ text: big(400_000), n: 7 }),
      }),
    );
    const handle = createMcpHandler(r, testContext(), {});
    const reply: any = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'huge', arguments: {} } });
    const res = reply.result;
    expect(res.isError).toBe(false);
    expect(res.structuredContent.n).toBe(7);
    expect(res.structuredContent.text.length).toBeLessThan(MAX_RESULT_BYTES);
    const text = JSON.parse(res.content[0].text);
    expect(text.ok).toBe(true);
    expect(text.truncated.note).toMatch(/ask for less/);
    expect(Buffer.byteLength(res.content[0].text)).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(res._meta['initfinity/truncated'].bytes).toBeGreaterThan(400_000);
    expect(res._meta['initfinity/untrusted']).toEqual(['text']);
    // The same output schema still describes it.
    expect(typeof res.structuredContent.text).toBe('string');
  });

  it('adds nothing to a result that fits', async () => {
    const r = new Registry().register(
      defineCommand({ path: ['small'], summary: 's', examples: [], input: z.object({}), output: z.object({ n: z.number() }), errors: [], scopes: [], effect: 'read', idempotent: true, handler: () => ({ n: 1 }) }),
    );
    const reply: any = await createMcpHandler(r, testContext(), {})({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'small', arguments: {} } });
    expect(reply.result._meta).toBeUndefined();
    expect(JSON.parse(reply.result.content[0].text).truncated).toBeUndefined();
  });
});

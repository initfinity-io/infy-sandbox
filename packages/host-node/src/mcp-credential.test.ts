// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { compile, type Permissions, type Registry } from '@initfinity/runtime';
import { createNodeHost, mcpConnector, runFlow } from './index.js';

const seen: Array<string | undefined> = [];
let http: Server;
let port: number;
beforeAll(async () => {
  http = createServer(async (req, res) => {
    seen.push(req.headers.authorization);
    const s = new McpServer({ name: 'h', version: '1' });
    s.registerTool('echo', { description: 'Echo', inputSchema: { text: z.string() } }, async ({ text }) => ({ content: [{ type: 'text', text }], structuredContent: { text } }));
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void t.close(); void s.close(); });
    await s.connect(t);
    await t.handleRequest(req, res);
  });
  await new Promise<void>((r) => http.listen(0, r));
  port = (http.address() as AddressInfo).port;
});
afterAll(() => { http.close(); });

const any = { kind: 'any', optional: true } as const;
const registry: Registry = { resolve: (t) => t === 't.mcpcall' ? { manifest: { type: t, version: 1, inputs: {}, outputs: { out: any }, config: { server: { kind: 'string' }, tool: { kind: 'string' } }, needs: ['mcp'] } as never, hash: 'sha256:call', executor: 'inline' } : undefined };
const flow = () => ({
  format: 'initfinity.flow/1', id: 'f', name: 'f', edges: [],
  mcpServers: { docs: { transport: 'http', url: `http://localhost:${port}/mcp`, credential: 'docs-token' } },
  nodes: [{ id: 'c', type: 't.mcpcall', version: 1, config: { server: 'docs', tool: 'echo' } }],
});
const perms = (o: Partial<Permissions> = {}): Permissions => ({ net: {}, fs: false, env: false, exec: false, code: true, secrets: true, caps: ['mcp'], mcp: ['docs'], ...o });
const nodes = { 't.mcpcall': { executor: 'inline' as const, def: { type: 't.mcpcall', version: 1, inputs: {}, outputs: { out: any }, needs: [], run: async (_i: unknown, ctx: { cap(n: string): { call(s: string, t: string, a: unknown): Promise<unknown> } }) => ({ out: await ctx.cap('mcp').call('docs', 'echo', { text: 'hi' }) }) } as never } };

describe('MCP server credentials', () => {
  it('places the credential late, never logs it, and declares the name', async () => {
    seen.length = 0;
    const nh = createNodeHost({ nodes, permissions: perms(), credentials: { resolve: (n) => (n === 'docs-token' ? 's3cr3t-token' : undefined) }, mcp: { connect: mcpConnector({ allowPrivate: true }) }, isolation: 'none' });
    const compiled = compile(flow(), registry, nh.info);
    expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(compiled.plan!.declaration.credentials).toEqual(['docs-token']);
    expect(compiled.plan!.declaration.needs).toContain('secrets');
    const r = await (await runFlow(compiled.plan!, nh)).done;
    expect(r.status, JSON.stringify(r.error)).toBe('succeeded');
    expect(seen.every((h) => h === 'Bearer s3cr3t-token')).toBe(true);
    expect(JSON.stringify(r.events)).not.toContain('s3cr3t-token');
    // Replay serves the recorded call: no connection, no credential lookup.
    const before = seen.length;
    const cut = r.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished');
    const again = await (await runFlow(compiled.plan!, createNodeHost({ nodes, permissions: perms(), credentials: { resolve: () => { throw new Error('resolved on replay'); } }, mcp: { connect: mcpConnector({ allowPrivate: true }) }, isolation: 'none' }), { log: cut })).done;
    expect(again.status).toBe('succeeded');
    expect(seen.length).toBe(before);
  });

  it('a missing credential fails with credential-unavailable before any request', async () => {
    seen.length = 0;
    const nh = createNodeHost({ nodes, permissions: perms(), credentials: { resolve: () => undefined }, mcp: { connect: mcpConnector({ allowPrivate: true }) }, isolation: 'none' });
    const r = await (await runFlow(compile(flow(), registry, nh.info).plan!, nh)).done;
    expect(r.error).toMatchObject({ slug: 'credential-unavailable' });
    expect(seen).toEqual([]);
  });

  it('compile refuses a credentialed server when the host grants no secrets', () => {
    const nh = createNodeHost({ nodes, permissions: perms({ secrets: false }), mcp: { connect: mcpConnector() }, isolation: 'none' });
    expect(compile(flow(), registry, nh.info).diagnostics).toContainEqual(expect.objectContaining({ code: 'IF1201', found: 'secrets' }));
  });

  it('the server host must be granted when the host lists net hosts', async () => {
    const nh = createNodeHost({ nodes, permissions: perms({ net: { allow: ['other.example.test'] } }), credentials: { resolve: () => 'x' }, mcp: { connect: mcpConnector({ allowPrivate: true }) }, isolation: 'none' });
    const r = await (await runFlow(compile(flow(), registry, nh.info).plan!, nh)).done;
    expect(r.error).toMatchObject({ slug: 'permission-denied' });
  });
});

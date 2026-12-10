// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { guardedFetch, mcpConnector } from './mcp-client.js';
import { schemaHash } from './mcp.js';

let http: Server;
let url: string;
beforeAll(async () => {
  http = createServer(async (req, res) => {
    const s = new McpServer({ name: 'h', version: '1' });
    s.registerTool('echo', { description: 'Echo text', inputSchema: { text: z.string() } }, async ({ text }) => ({ content: [{ type: 'text', text }], structuredContent: { text } }));
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void t.close(); void s.close(); });
    await s.connect(t);
    await t.handleRequest(req, res);
  });
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://localhost:${(http.address() as AddressInfo).port}/mcp`;
});
afterAll(() => { http.close(); });

const sig = () => new AbortController().signal;

describe('mcpConnector', () => {
  it('lists and calls tools over http', async () => {
    const c = await mcpConnector({ allowPrivate: true })({ transport: 'http', url }, 'h');
    const tools = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual(['echo']);
    expect(schemaHash(tools[0]!)).toMatch(/^sha256:/);
    expect(await c.callTool('echo', { text: 'hi' }, sig())).toMatchObject({ isError: false, structured: { text: 'hi' } });
    await c.close?.();
  });

  it('lists and calls tools over stdio, and reports isError', async () => {
    const script = join(__dirname, '../test-fixtures/mcp-echo-server.mjs');
    const c = await mcpConnector()({ transport: 'stdio', command: process.execPath, args: [script] }, 's');
    expect((await c.listTools()).map((t) => t.name).sort()).toEqual(['boom', 'echo']);
    expect(await c.callTool('boom', {}, sig())).toMatchObject({ isError: true });
    await c.close?.();
  });

  it('refuses a private address and redirects', async () => {
    await expect(mcpConnector()({ transport: 'http', url }, 'h')).rejects.toMatchObject({ slug: 'mcp-connect-failed' });
    const f = guardedFetch({ allowPrivate: true });
    const redirect = createServer((_q, r) => { r.statusCode = 302; r.setHeader('location', 'http://example.com/'); r.end(); });
    await new Promise<void>((r) => redirect.listen(0, r));
    await expect(f(`http://localhost:${(redirect.address() as AddressInfo).port}/`)).rejects.toMatchObject({ slug: 'egress-blocked' });
    redirect.close();
  });

  it('a failed connect gives mcp-connect-failed', async () => {
    await expect(mcpConnector()({ transport: 'stdio', command: '/nonexistent/bin' }, 'x')).rejects.toMatchObject({ slug: 'mcp-connect-failed' });
  });
});

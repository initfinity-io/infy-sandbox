// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { lookup } from 'node:dns/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Json } from '@initfinity/node-api';
import { CapError, isBlockedAddress, isIpLiteral } from '@initfinity/runtime';
import { Agent } from 'undici';
import { McpError, type McpClient, type McpOptions, type McpResult, type McpServerSpec, type McpTool } from './mcp.js';

export interface McpClientOptions {
  /** Local development only: allow servers on private addresses. */
  allowPrivate?: boolean;
  /** Headers added to every http request, such as a resolved credential. */
  headers?: (server: string) => Promise<{ [name: string]: string }> | { [name: string]: string };
  /** Environment passed to a stdio server on top of the SDK's safe defaults. */
  env?: { [name: string]: string };
  /** Test seam: replaces DNS. */
  resolve?: (host: string) => Promise<string[]>;
}

/** fetch for MCP http: DNS check, connect pinned to the checked address, no redirects. */
export function guardedFetch(o: Pick<McpClientOptions, 'allowPrivate' | 'resolve'> = {}): typeof fetch {
  const resolve = o.resolve ?? (async (h: string) => (await lookup(h, { all: true, verbatim: true })).map((a) => a.address));
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const addresses = isIpLiteral(host) ? [host] : await resolve(host);
    // Every checked address stays a candidate, so a name with both an IPv6 and an IPv4 record reaches whichever one listens.
    const usable = (o.allowPrivate ? addresses : addresses.filter((a) => !isBlockedAddress(a))).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    const first = usable[0];
    if (first === undefined) throw new CapError('egress-blocked', `${host} resolves to a private or reserved address.`);
    const dispatcher = new Agent({
      connect: { autoSelectFamily: true, lookup: ((_h: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => (opts?.all ? cb(null, usable) : cb(null, first.address, first.family))) as never },
    });
    const res = await fetch(url, { ...init, redirect: 'manual', dispatcher } as RequestInit);
    if (res.status >= 300 && res.status < 400) throw new CapError('egress-blocked', 'An MCP server may not redirect.');
    // Close the one-shot agent once the body is done or abandoned.
    const done = () => void dispatcher.close().catch(() => undefined);
    if (!res.body) { done(); return res; }
    const reader = res.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(c) { const r = await reader.read(); if (r.done) { c.close(); done(); } else c.enqueue(r.value); },
      cancel(reason) { done(); return reader.cancel(reason); },
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  }) as typeof fetch;
}

/** Wraps an SDK `Client` as the host's `McpClient`. */
function wrap(client: Client): McpClient {
  let inflight: AbortController | undefined;
  return {
    async listTools() {
      const out: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        for (const t of page.tools) out.push({ name: t.name, ...(t.description !== undefined ? { description: t.description } : {}), inputSchema: t.inputSchema as Json, ...(t.outputSchema ? { outputSchema: t.outputSchema as Json } : {}) });
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    },
    async callTool(name, args, signal): Promise<McpResult> {
      const ac = new AbortController();
      inflight = ac;
      const onAbort = () => ac.abort(signal.reason);
      if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
      try {
        const r = await client.callTool({ name, arguments: (args ?? {}) as { [k: string]: unknown } }, undefined, { signal: ac.signal });
        return { content: (r.content ?? []) as Json[], ...(r.structuredContent !== undefined ? { structured: r.structuredContent as Json } : {}), isError: r.isError === true };
      } finally { signal.removeEventListener('abort', onAbort); if (inflight === ac) inflight = undefined; }
    },
    cancel() { inflight?.abort(new Error('canceled')); },
    async close() { await client.close(); },
  };
}

/** The real `connect` for `createNodeHost({ mcp })`: http and stdio servers on the MCP SDK. */
export function mcpConnector(o: McpClientOptions = {}): McpOptions['connect'] {
  return async (spec: McpServerSpec, server: string, auth?: { headers: { [name: string]: string }; url: string }) => {
    const client = new Client({ name: 'initfinity', version: '1' }, { capabilities: {} });
    try {
      if (spec.transport === 'http') {
        const extra = { ...(o.headers ? await o.headers(server) : {}), ...(auth?.headers ?? {}) };
        await client.connect(new StreamableHTTPClientTransport(new URL(auth?.url ?? spec.url), { fetch: guardedFetch(o), requestInit: { headers: extra } }));
      } else if (spec.transport === 'stdio') {
        await client.connect(new StdioClientTransport({ command: spec.command, args: spec.args ?? [], env: { ...getDefaultEnvironment(), ...(o.env ?? {}) }, stderr: 'ignore' }));
      } else {
        throw new McpError('mcp-transport-unsupported', `Unsupported MCP transport on ${server}.`);
      }
    } catch (e) {
      await client.close().catch(() => undefined);
      throw e instanceof McpError ? e : new McpError('mcp-connect-failed', `Could not connect to the MCP server ${server}: ${(e as Error).message}`);
    }
    return wrap(client);
  };
}

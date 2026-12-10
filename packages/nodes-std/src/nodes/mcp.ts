// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

export interface McpCallResult { content: Json[]; structured?: Json; isError: boolean }

/** What the host provides behind `ctx.cap('mcp')`: approval, pin check and the recorded call. */
export interface McpCapability { call(server: string, tool: string, args: Json): Promise<McpCallResult> }

declare module '@initfinity/node-api' {
  interface Capabilities { mcp: McpCapability }
}

const textOf = (content: Json[]): string =>
  content.map((c) => (c && typeof c === 'object' && !Array.isArray(c) && typeof c.text === 'string' ? c.text : '')).filter(Boolean).join('\n');

/** Calls one tool on a server the flow declares in `mcpServers`. The arguments come from `args` when wired, else from config. `isError` results fail the node (IF2006). */
export const mcpCall = defineNode({
  type: 'mcp.call', version: 1, needs: ['cap:mcp'],
  inputs: { in: port.any({ optional: true }), args: port.any({ optional: true }) },
  outputs: { out: port.any(), error: port.any() },
  config: { server: field.string(), tool: field.string(), args: field.json({ optional: true }) },
  run: async ({ args }, ctx) => {
    // An `args` input (for example the arguments a model chose) replaces the configured ones.
    const res = await ctx.cap('mcp').call(String(ctx.config.server), String(ctx.config.tool), (args ?? ctx.config.args ?? {}) as Json);
    if (res.isError) throw new NodeError('mcp-tool-error', textOf(res.content) || 'The MCP tool reported an error.', { data: res.content });
    return { out: { content: res.content, ...(res.structured === undefined ? {} : { structured: res.structured }), isError: false } };
  },
});

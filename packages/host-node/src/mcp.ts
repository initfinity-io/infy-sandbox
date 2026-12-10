// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '@initfinity/node-api';
import { canonicalJson, sha256Hex, type Plan } from '@initfinity/runtime';

export interface McpTool { name: string; description?: string; inputSchema?: Json; outputSchema?: Json }
export interface McpResult { content: Json[]; structured?: Json; isError: boolean }
export type McpServerSpec = NonNullable<Plan['mcpServers']>[string];

/** A connection to one MCP server. Real clients (http, stdio) implement this; tests use a mock. */
export interface McpClient {
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Json, signal: AbortSignal): Promise<McpResult>;
  /** Best-effort cancel of the call in flight. */
  cancel?(): Promise<void> | void;
  close?(): Promise<void> | void;
}

export interface McpOptions {
  /** `auth` carries the placed credential for an http server that declares one; the value is resolved late, inside the recorded effect. */
  connect(spec: McpServerSpec, server: string, auth?: { headers: { [name: string]: string }; url: string }): Promise<McpClient>;
  /** `server -> tool -> schemaHash` from the approval. A listed tool whose hash differs fails with IF5201; absent means unpinned. */
  pins?: { [server: string]: { [tool: string]: string } };
}

export class McpError extends Error { constructor(public slug: string, message: string) { super(message); } }

/** SHA-256 over canonical JSON of name, description, input schema and, when present, output schema. */
export function schemaHash(t: McpTool): string {
  const body = { name: t.name, description: t.description ?? '', inputSchema: t.inputSchema ?? null, ...(t.outputSchema === undefined ? {} : { outputSchema: t.outputSchema }) };
  return `sha256:${sha256Hex(new TextEncoder().encode(canonicalJson(body)))}`;
}

/** Lists each declared server's tools and returns the pins to store with the approval (`infy approve`). */
export async function pinTools(plan: Plan, connect: McpOptions['connect']): Promise<{ [server: string]: { [tool: string]: string } }> {
  const pins: { [server: string]: { [tool: string]: string } } = {};
  for (const d of plan.declaration.mcp) {
    const client = await connect(plan.mcpServers![d.server]!, d.server);
    try {
      const listed = await client.listTools();
      pins[d.server] = {};
      for (const { name } of d.tools) {
        const t = listed.find((x) => x.name === name);
        if (!t) throw new McpError('mcp-tool-not-found', `The server ${d.server} has no tool ${name}.`);
        pins[d.server]![name] = schemaHash(t);
      }
    } finally { await client.close?.(); }
  }
  return pins;
}

/** The declaration with each tool's schema hash filled in. */
export function pinnedDeclaration(plan: Plan, pins: { [server: string]: { [tool: string]: string } }): Plan['declaration']['mcp'] {
  return plan.declaration.mcp.map((d) => ({ ...d, tools: d.tools.map((t) => ({ ...t, ...(pins[d.server]?.[t.name] ? { schemaHash: pins[d.server]![t.name] } : {}) })) }));
}

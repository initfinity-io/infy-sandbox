// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** The official `initfinity.flow/1` starters. Each is a corpus test: it compiles clean, runs on a fake host, and declares exactly what its nodes need. */
export interface Template { id: string; summary: string; flow: Record<string, unknown>; /** Needs a model key to run for real. */ needsKey?: boolean }

const base = (id: string, nodes: object[], edges: object[] = [], extra: object = {}) => ({ format: 'initfinity.flow/1', id, name: id, nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges, ...extra });

export const TEMPLATES_V1: readonly Template[] = [
  { id: 'hello', summary: 'One constant, no network, no keys', flow: base('hello', [{ id: 'greeting', type: 'std.const', config: { value: 'hello' } }]) },
  { id: 'http-fetch', summary: 'Fetch one URL', flow: base('http-fetch', [{ id: 'fetch', type: 'std.http', config: { url: 'https://api.example.test/status', method: 'GET' }, needs: { net: ['api.example.test'] } }]) },
  {
    id: 'llm-summarize', summary: 'Summarize a text with a model (needs a key)', needsKey: true,
    flow: base('llm-summarize', [{ id: 'text', type: 'std.const', config: { value: 'Paste the text to summarize here.' } }, { id: 'summarize', type: 'std.llm', config: { model: 'your-model' } }], [{ from: 'text.out', to: 'summarize.prompt' }]),
  },
  {
    id: 'mcp-tool', summary: 'Call one tool on an MCP server',
    flow: base('mcp-tool', [{ id: 'call', type: 'std.mcp.call', config: { server: 'tools', tool: 'echo', args: { text: 'hello' } } }], [], { mcpServers: { tools: { transport: 'stdio', command: 'node', args: ['tools-server.js'] } } }),
  },
  {
    id: 'approval-gate', summary: 'Pause for a person to approve before continuing',
    flow: base('approval-gate', [{ id: 'draft', type: 'std.const', config: { value: 'ready to ship' } }, { id: 'gate', type: 'std.approve', config: { title: 'Ship it?' } }], [{ from: 'draft.out', to: 'gate.in' }]),
  },
];

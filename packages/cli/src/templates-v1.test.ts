// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, type Permissions } from '@initfinity/runtime';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { stdImpls, stdNodes, stdRegistry } from '@initfinity/nodes-std';
import { TEMPLATES_V1 } from './templates-v1.js';

/** The `templates` corpus area: every official template compiles, runs on a fake host and declares what it uses. */
const perms: Permissions = { net: { allow: ['api.example.test'] }, fs: false, env: false, exec: true, code: true, secrets: true, caps: ['llm', 'mcp'], mcp: ['tools'] };
const fake = () => createNodeHost({
  nodes: stdImpls(), permissions: perms,
  transport: { resolve: async () => ['93.184.216.34'], connect: async () => ({ status: 200, body: '{"ok":true}' }) },
  llm: { complete: async () => ({ text: 'a summary' }) },
  mcp: { connect: async () => ({ listTools: async () => [{ name: 'echo' }], callTool: async () => ({ content: [{ type: 'text', text: 'hi' }], isError: false }) }) },
});
/** Node needs, plus `exec` for a stdio MCP server: the declaration lists what the flow uses, not only what nodes say. */
const needsOf = (flow: { nodes: Array<{ type: string; config?: object }>; mcpServers?: Record<string, { transport: string }> }): string[] => [...new Set([
  ...flow.nodes.flatMap((n) => { const t = stdRegistry().resolve(n.type); return (t?.needsFor?.((n.config ?? {}) as never).needs ?? stdNodes.find((d) => `std.${d.type}` === n.type)?.needs ?? []) as string[]; }),
  ...Object.values(flow.mcpServers ?? {}).filter((s) => s.transport === 'stdio').map(() => 'exec'),
])].sort();

describe('official templates', () => {
  it('there are five, with unique ids', () => { expect(TEMPLATES_V1.map((t) => t.id)).toEqual(['hello', 'http-fetch', 'llm-summarize', 'mcp-tool', 'approval-gate']); });
  for (const t of TEMPLATES_V1) {
    it(`${t.id}: compiles clean, runs on the fake host, and declares exactly its nodes' needs`, async () => {
      const nh = fake();
      const c = compile(t.flow, stdRegistry(), nh.info);
      expect(c.diagnostics.filter((d) => d.severity === 'error'), JSON.stringify(c.diagnostics)).toEqual([]);
      expect([...c.plan!.declaration.needs].sort()).toEqual(needsOf(t.flow as never));
      const r = await (await runFlow(c.plan!, nh, { runId: t.id })).done;
      if (t.id === 'approval-gate') {
        expect(r.status).toBe('suspended');
        const again = await (await runFlow(c.plan!, nh, { runId: t.id, resume: true, store: { load: async () => r.events, append: async () => undefined, list: async () => [] }, answer: { activation: r.awaiting![0]!, answer: 'approve' } })).done;
        expect(again.status).toBe('succeeded');
      } else expect(r.status, JSON.stringify(r.error)).toBe('succeeded');
      nh.dispose();
    });
  }
});

describe('templates in FDL 1', () => {
  it('every template survives a trip through FDL 1 unchanged', async () => {
    const { serializeFlow, parseFlowFdl } = await import('@initfinity/fdl');
    for (const t of TEMPLATES_V1) {
      const r = parseFlowFdl(serializeFlow(t.flow as never), { strict: true });
      expect(r.diagnostics, t.id).toEqual([]);
      expect(r.flow, t.id).toEqual(t.flow);
    }
  });
});

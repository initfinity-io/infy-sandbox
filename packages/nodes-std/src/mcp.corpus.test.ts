// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineNode } from '@initfinity/node-api';
import { createNodeHost, pinTools, pinnedDeclaration, runFlow, type McpClient, type McpOptions, type McpTool } from '@initfinity/host-node';
import { compile, type Permissions, type Registry } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const DIR = join(__dirname, '../../runtime/corpus/mcp');
const any = { kind: 'any', optional: true } as const;
const extra: Registry = {
  resolve: (t) => t === 't.pass'
    ? { manifest: { type: t, version: 1, inputs: { in: any }, outputs: { out: any }, config: {} } as never, hash: 'sha256:pass', executor: 'inline' }
    : t === 't.llm' ? { manifest: { type: t, version: 1, inputs: { system: any, prompt: any }, outputs: { out: any }, config: {} } as never, hash: 'sha256:llm', executor: 'inline' } : undefined,
};
const registry: Registry = { resolve: (t) => stdRegistry().resolve(t === 't.mcpcall' ? 'std.mcp.call' : t === 't.const' ? 'std.const' : t) ?? extra.resolve(t) };
const passDef = defineNode({ type: 't.pass', version: 1, inputs: { in: any }, outputs: { out: any }, run: ({ in: v }) => ({ out: (v ?? null) as never }) });
const llmDef = defineNode({ type: 't.llm', version: 1, inputs: { system: any, prompt: any }, outputs: { out: any }, run: () => ({ out: null }) });
const nodes = () => ({ ...stdImpls(), 't.pass': { executor: 'inline' as const, def: passDef }, 't.llm': { executor: 'inline' as const, def: llmDef } });
const alias = (s: string) => s.replaceAll('"t.mcpcall"', '"std.mcp.call"').replaceAll('"t.const"', '"std.const"');

interface Case { host: { mcp: { [s: string]: { tools: { [t: string]: { description?: string; inputSchema?: object; outputSchema?: object; result: { content: object[]; isError: boolean } } } } }; permissions?: { mcp?: string[]; exec?: unknown }; mcpDriftAfterPin?: { [k: string]: { [k: string]: object } }; hostKind?: string; replayServerReachable?: boolean }; expect: Record<string, any> }

function load(name: string): { c: Case; flow: any } {
  return { c: JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8')), flow: JSON.parse(alias(readFileSync(join(DIR, name, 'flow.json'), 'utf8'))) };
}

function setup(c: Case) {
  const calls = { n: 0 };
  const tools = (server: string): McpTool[] => Object.entries(c.host.mcp[server]!.tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema as never, outputSchema: t.outputSchema as never }));
  const state = { drifted: false, reachable: true };
  const connect: McpOptions['connect'] = async (_spec, server) => {
    if (!state.reachable) throw new Error('server unreachable');
    const client: McpClient = {
      async listTools() {
        const list = tools(server);
        if (!state.drifted || !c.host.mcpDriftAfterPin) return list;
        const d = c.host.mcpDriftAfterPin!;
        return list.map((t) => ({ ...t, ...(d[server]?.[t.name] ?? (d as { [k: string]: object })[t.name] ?? {}) }));
      },
      async callTool(name) { calls.n++; return c.host.mcp[server]!.tools[name]!.result as never; },
    };
    return client;
  };
  const exec = Boolean(c.host.permissions?.exec);
  const permissions: Permissions = { net: {}, fs: false, env: false, exec, code: true, secrets: true, caps: ['mcp'], mcp: c.host.permissions?.mcp ?? [] };
  return { calls, state, connect, permissions };
}

describe('mcp corpus', () => {
  for (const name of readdirSync(DIR).sort()) {
    it(name, async () => {
      const { c, flow } = load(name);
      const s = setup(c);
      const nh = createNodeHost({ nodes: nodes(), permissions: s.permissions, mcp: { connect: s.connect } });
      const info = { ...nh.info, ...(c.host.hostKind === 'browser' ? { mcpTransports: ['http' as const] } : {}) };
      // stdio is the only transport a case with an exec grant and no host list can mean; the browser case flips the flow to stdio.
      if (name.startsWith('stdio')) flow.mcpServers.docs = { transport: 'stdio', command: 'node', args: ['server.js'] };
      const compiled = compile(flow, registry, info);
      const want = c.expect;
      if (want.status === 'not-runnable') {
        expect(compiled.plan).toBeUndefined();
        for (const d of want.diagnostics) expect(compiled.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining(d)]));
        return;
      }
      expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const plan = compiled.plan!;
      for (const d of want.diagnostics ?? []) expect(compiled.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining(d)]));
      const pins = await pinTools(plan, s.connect);
      s.state.drifted = true;
      const host = createNodeHost({ nodes: nodes(), permissions: s.permissions, mcp: { connect: s.connect, pins } });
      const run = await (await runFlow(plan, host)).done;
      expect(run.status).toBe(want.status);
      if (want.error) expect(run.error).toMatchObject(want.error);
      if (want.toolCalls !== undefined) expect(s.calls.n).toBe(want.toolCalls);
      if (want.skipped) for (const id of want.skipped) expect(run.state.acts[`${id}@0.0`]?.status ?? 'skipped').toBe('skipped');
      if (want.order) {
        const started = run.events.filter((e) => e.type === 'NodeStarted').map((e) => (e as { activation: string }).activation);
        expect(started.map((a) => `${a} ${run.state.acts[a]?.status}`)).toEqual(want.order);
      }
      if (want.declaration?.mcp) expect(pinnedDeclaration(plan, pins)).toMatchObject(want.declaration.mcp.map((d: any) => ({ ...d, tools: d.tools.map(({ schemaHashPresent, ...t }: any) => ({ ...t, ...(schemaHashPresent ? { schemaHash: expect.stringMatching(/^sha256:/) } : {}) })) })));
      if (want.declaration?.needs) expect(plan.declaration.needs).toEqual(expect.arrayContaining(want.declaration.needs));
      if (want.effects) {
        expect(run.events.filter((e) => e.type === 'EffectRecorded').map((e) => ({ kind: (e as { kind: string }).kind }))).toEqual(want.effects);
        s.state.reachable = false;
        // Cut the log just before the node completes: the recorded mcp effect is served and no server is contacted.
        const done = run.events.findIndex((x) => x.type === 'NodeCompleted' && (x as { activation: string }).activation === 'm@0.0');
        const again = await (await runFlow(plan, createNodeHost({ nodes: nodes(), permissions: s.permissions, mcp: { connect: s.connect } }), { log: run.events.slice(0, done) })).done;
        expect(again.status).toBe('succeeded');
        expect(again.state.outputs).toEqual(run.state.outputs);
      }
    });
  }
});

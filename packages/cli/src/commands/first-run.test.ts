// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry } from './index.js';
import { testContext } from '../testing.js';

const reg = createRegistry();
const exec = async (argv: string[], files: Record<string, string> = {}) => {
  const ctx = testContext(files);
  const r = await reg.run(argv, ctx);
  return { ...r, data: (r.envelope as { data?: any }).data, error: (r.envelope as { error?: any }).error, ctx };
};

describe('first run', () => {
  it('new writes to flows/ even when it does not exist yet, and test then works on that FDL file', async () => {
    const made = await exec(['new', 'My flow', '--template', 'hello']);
    expect(made.data.path).toBe(path.join('flows', 'my-flow.fdl'));
    const text = await made.ctx.fs.readText('/work/flows/my-flow.fdl');
    const recorded = await (async () => { const c = testContext({ '/work/flows/my-flow.fdl': text }); return reg.run(['test', 'flows/my-flow.fdl', '--record'], c).then(async (r) => ({ r, c })); })();
    expect((recorded.r.envelope as any).data.result).toBe('recorded');
    expect(await recorded.c.fs.exists('/work/flows/my-flow.test.json')).toBe(true);
    const replay = await reg.run(['test', 'flows/my-flow.fdl'], recorded.c);
    expect((replay.envelope as any).data.result).toBe('pass');
  });

  it('help spells flags the way they are typed', async () => {
    const help = reg.helpFor(reg.resolve(['run'])!.command as never);
    expect(help).toContain('--allow-net');
    expect(help).toContain('--allow-llm');
    expect(help).not.toContain('--allowNet');
  });

  it('an unknown node type suggests the nearest one', async () => {
    const bad = JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'n', type: 'std.cnst', version: 1, config: {} }], edges: [] });
    const r = await exec(['check', 'f.json'], { '/work/f.json': bad });
    expect(JSON.stringify(r.envelope)).toContain('Did you mean \\"std.const\\"?');
  });

  it('a model node says it needs --allow-llm, and a run with --allow-mcp reaches an MCP node past the permission check', async () => {
    const flow = JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'call', type: 'std.mcp.call', version: 1, config: { server: 'tools', tool: 'echo', args: {} } }], edges: [], mcpServers: { tools: { transport: 'stdio', command: 'node', args: ['missing.js'] } } });
    const denied = await exec(['run', 'f.json'], { '/work/f.json': flow });
    expect(denied.data.status).toBe('permission-needed');
    expect(JSON.stringify(denied.data.diagnostics)).toContain('--allow-mcp');
    const allowed = await exec(['run', 'f.json', '--allow-mcp', 'tools'], { '/work/f.json': flow });
    expect(allowed.data.status).not.toBe('permission-needed');
  });

  it('nodes describe marks optional fields and says how a model node is set up', async () => {
    const ctx = testContext();
    const base = await ctx.loadCatalog();
    ctx.loadCatalog = async () => ({ ...base, nodes: [...base.nodes, { typeKey: 'std.llm', label: 'Llm', category: 'processor', runsIn: ['cloud'], keywords: [], fields: [{ key: 'model', label: 'Model', type: 'string' }], ports: [], credentials: [] }] });
    const out = await reg.run(['nodes', 'describe', 'std.llm'], ctx);
    const r = { data: (out.envelope as { data?: any }).data };
    expect(r.data.details.optional).toContain('model');
    expect(r.data.details.notes.join(' ')).toContain('--allow-llm');
  });
});

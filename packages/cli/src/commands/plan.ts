// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { planFlowV1 } from '../plan-v1.js';
import { isFlowV1Bytes, isFlowV1Text, loadFlowV1, oldFormatError } from '../v1-flow.js';

export default defineCommand({
  path: ['plan'],
  summary: 'Show how a flow would run, without running it',
  description: 'Static plan: execution order and parallel groups, triggers, cycles, unconnected input ports, credentials needed, and whether every node can run headless in the cloud.',
  keywords: ['execution', 'order', 'unconnected', 'connection', 'orphan', 'cloud', 'headless', 'dependencies', 'sequence'],
  examples: [{ cmd: 'initfinity plan flows/hello.fdl', why: 'See order, parallel groups and cloud readiness' }],
  input: z.object({ file: z.string().meta({ positional: true, description: 'Flow file' }) }),
  output: z.object({
    groups: z.array(z.array(z.string())),
    order: z.array(z.string()),
    triggers: z.array(z.string()),
    sinks: z.array(z.string()),
    cycles: z.array(z.array(z.string())),
    unconnected: z.array(z.object({ node: z.string(), port: z.string() })),
    credentials: z.array(z.string()),
    unknownTypes: z.array(z.string()),
    notCloud: z.array(z.object({ node: z.string(), typeKey: z.string(), runsIn: z.array(z.string()) })),
    cloudReady: z.boolean(),
    /** flow/1 files only: loops, what the flow asks of a host, and the compile findings. */
    loops: z.array(z.object({ edge: z.number(), source: z.string(), target: z.string(), body: z.array(z.string()) })).optional(),
    declaration: z.object({ needs: z.array(z.string()), hosts: z.array(z.string()), executors: z.array(z.string()), mcp: z.array(z.string()) }).optional(),
    diagnostics: z.array(z.object({ code: z.string(), severity: z.string(), message: z.string(), node: z.string().optional() })).optional(),
  }),
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  exitCode: (d) => (d.cycles.length || d.diagnostics?.some((x) => x.severity === 'error') ? 3 : 0),
  handler: async (input, ctx) => {
    const abs = path.resolve(ctx.cwd, input.file);
    if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${input.file}`, { pointer: abs });
    if (!(path.extname(abs).toLowerCase() === '.flob' ? isFlowV1Bytes(await ctx.fs.readFile(abs)) : isFlowV1Text(await ctx.fs.readText(abs)))) throw oldFormatError(input.file);
    // Compile with the standard nodes and describe the plan; no catalog is needed.
    const { flow } = await loadFlowV1(ctx, input.file);
    const std = await import('@initfinity/nodes-std');
    const p = await planFlowV1(flow as never, std.stdRegistry());
    return { ...p, notCloud: [], cloudReady: !p.diagnostics.some((d) => d.severity === 'error') };
  },
  render: (p) => {
    const lines = ['Execution groups (nodes in a group can run in parallel):', ...p.groups.map((g, i) => `  ${i + 1}. ${g.join(', ')}`)];
    if (p.triggers.length) lines.push(`Triggers: ${p.triggers.join(', ')}`);
    if (p.cycles.length) lines.push(`Cycles: ${p.cycles.map((c) => c.join(' <-> ')).join('; ')}`);
    if (p.loops?.length) lines.push(`Loops: ${p.loops.map((l) => `${l.source} -> ${l.target} (${l.body.join(', ')})`).join('; ')}`);
    if (p.declaration) lines.push(`Needs: ${p.declaration.needs.join(', ') || 'nothing'}${p.declaration.hosts.length ? `; hosts: ${p.declaration.hosts.join(', ')}` : ''}${p.declaration.mcp.length ? `; MCP: ${p.declaration.mcp.join(' | ')}` : ''}`);
    for (const d of p.diagnostics ?? []) lines.push(`${d.severity} ${d.code}${d.node ? ` (${d.node})` : ''}: ${d.message}`);
    if (p.unconnected.length) lines.push(`Unconnected inputs: ${p.unconnected.map((u) => `${u.node}.${u.port}`).join(', ')}`);
    if (p.credentials.length) lines.push(`Credentials needed: ${p.credentials.join(', ')}`);
    if (p.unknownTypes.length) lines.push(`Unknown node types: ${p.unknownTypes.join(', ')}`);
    if (p.declaration) return lines.join('\n');
    lines.push(p.cloudReady ? 'Cloud: all nodes can run headless' : `Cloud: not ready${p.notCloud.length ? ` (${p.notCloud.map((n) => `${n.node}:${n.typeKey}`).join(', ')})` : ''}`);
    return lines.join('\n');
  },
});

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Plan, Registry } from '@initfinity/runtime';

export interface PlanV1 {
  groups: string[][];
  order: string[];
  triggers: string[];
  sinks: string[];
  cycles: string[][];
  loops: Array<{ edge: number; source: string; target: string; body: string[] }>;
  unconnected: Array<{ node: string; port: string }>;
  credentials: string[];
  unknownTypes: string[];
  declaration?: { needs: string[]; hosts: string[]; executors: string[]; mcp: string[] };
  diagnostics: Array<{ code: string; severity: string; message: string; node?: string }>;
}

/** A host that grants everything, so compile reports what the flow needs instead of what one host denies. */
const OPEN_HOST = { permissions: { net: {}, fs: { read: [], write: [] }, env: [], exec: true, code: true, secrets: true, caps: ['llm', 'mcp', 'remote'] }, executors: ['inline', 'quickjs'] };

/** What the engine would do with an `initfinity.flow/1` flow: compile it, then describe the plan without running anything. */
export async function planFlowV1(flow: { triggers?: Array<{ id: string }>; mcpServers?: Record<string, unknown> }, own: Registry): Promise<PlanV1> {
  const rt = await import('@initfinity/runtime');
  const host = { ...OPEN_HOST, permissions: { ...OPEN_HOST.permissions, mcp: Object.keys(flow.mcpServers ?? {}) } };
  const layer = (flow as { modules?: unknown }).modules ? rt.moduleLayer(flow as never) : undefined;
  const registry: Registry = layer ? { resolve: (t) => own.resolve(t) ?? layer.registry.resolve(t), keys: () => [...(own.keys?.() ?? []), ...(layer.registry.keys?.() ?? [])] } : own;
  const compiled = rt.compile(flow, registry, host as never);
  const diagnostics = [...(layer?.diagnostics ?? []), ...compiled.diagnostics].map((d) => ({ code: d.code, severity: d.severity, message: d.message, ...(d.node ? { node: d.node } : {}) }));
  const unknownTypes = [...new Set(compiled.diagnostics.filter((d) => d.code === 'IF1001' && typeof d.found === 'string').map((d) => d.found as string))].sort();
  const base: PlanV1 = { groups: [], order: [], triggers: (flow.triggers ?? []).map((t) => t.id), sinks: [], cycles: compiled.diagnostics.filter((d) => d.code === 'IF1101').map((d) => (d.found as string[]) ?? []), loops: [], unconnected: [], credentials: [], unknownTypes, diagnostics };
  const plan: Plan | undefined = compiled.plan;
  if (!plan) return base;
  const forward = plan.edges.filter((e) => e.kind !== 'loop');
  const level = new Map<string, number>();
  for (const n of [...plan.nodes].sort((a, b) => a.rank - b.rank)) {
    level.set(n.id, Math.max(0, ...forward.filter((e) => e.to.node === n.id).map((e) => (level.get(e.from.node) ?? 0) + 1)));
  }
  const groups: string[][] = [];
  for (const n of [...plan.nodes].sort((a, b) => a.rank - b.rank)) (groups[level.get(n.id)!] ??= []).push(n.id);
  const fed = new Set(plan.edges.map((e) => `${e.to.node}.${e.to.port}`));
  return {
    ...base,
    groups: groups.filter(Boolean),
    order: [...plan.nodes].sort((a, b) => a.rank - b.rank).map((n) => n.id),
    sinks: plan.nodes.filter((n) => n.sinks?.length).map((n) => n.id),
    loops: plan.loops.map((l) => ({ edge: l.edge, source: l.source, target: l.target, body: l.body })),
    unconnected: plan.nodes.flatMap((n) => Object.entries(n.inputs).filter(([port, t]) => !t.optional && !fed.has(`${n.id}.${port}`)).map(([port]) => ({ node: n.id, port }))),
    credentials: plan.declaration.credentials,
    declaration: { needs: plan.declaration.needs, hosts: plan.declaration.hosts, executors: plan.declaration.executors, mcp: plan.declaration.mcp.map((m) => `${m.server}: ${m.tools.map((t) => t.name).join(', ')}`) },
  };
}

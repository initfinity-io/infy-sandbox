// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow, JsonValue } from '@initfinity/flow-schema';
import { parsePortRef } from '@initfinity/flow-schema';
import type { PortType } from '@initfinity/node-api';
import type { Resolved } from './resolve.js';
import type { CompileResult, Declaration, HostInfo, Plan, Registry, ResolvedType } from './types.js';

export const MAX_SUBFLOW_DEPTH = 3;
export const MAX_SUBFLOW_NODES = 1000;
/** Pseudo nodes that carry a callee's inputs in and its outputs out. */
export const INPUT_NODE = '__input';
export const OUTPUT_NODE = '__output';

export interface Child {
  plan: Plan;
  inputs: string[];
  outputs: string[];
}

export interface Callee { name?: string; inputs?: { [k: string]: unknown }; outputs?: { [k: string]: unknown }; nodes?: Flow['nodes']; edges?: Flow['edges'] }

const any: PortType = { kind: 'any', optional: true };
const portsOf = (names: string[]): Record<string, PortType> => Object.fromEntries(names.map((n) => [n, any]));

/** Port names a subflow node gets from its inline callee: one per callee input and output, same names. */
export function subflowPorts(config: { [key: string]: JsonValue }): { inputs: Record<string, PortType>; outputs: Record<string, PortType> } {
  const flow = config.flow as Callee | undefined;
  return { inputs: portsOf(Object.keys(flow?.inputs ?? {})), outputs: portsOf(Object.keys(flow?.outputs ?? {})) };
}

/** Parent registry plus the two boundary pseudo types of one callee. */
export function withBoundary(registry: Registry, host: HostInfo, callee: Callee): Registry {
  const executor = host.executors[0] ?? 'quickjs';
  const internal = (type: string, side: 'in' | 'out'): ResolvedType => ({
    manifest: { type, version: 1, inputs: {}, outputs: {} }, hash: `sha256:internal-${type}`, executor,
    ports: () => (side === 'in' ? { outputs: portsOf(Object.keys(callee.inputs ?? {})) } : { inputs: portsOf(Object.keys(callee.outputs ?? {})) }),
  });
  return { resolve: (type) => (type === '$input' ? internal(type, 'in') : type === '$output' ? internal(type, 'out') : registry.resolve(type)), ...(registry.keys ? { keys: () => registry.keys!() } : {}) };
}

const rename = (ref: string): string => (ref.startsWith('$input.') ? `${INPUT_NODE}.${ref.slice(7)}` : ref.startsWith('$output.') ? `${OUTPUT_NODE}.${ref.slice(8)}` : ref);
const nodeCount = (p: Plan): number => p.nodes.reduce((n, x) => n + 1 + (x.child ? nodeCount(x.child.plan) : 0), 0);

/** Compiles each inline callee into a child plan and checks wiring and limits (IF1308, IF1309, IF1310). */
export function compileChildren(
  flow: Flow, resolved: Map<string, Resolved>, registry: Registry, host: HostInfo, depth: number,
  compile: (input: unknown, registry: Registry, host: HostInfo, depth: number) => CompileResult,
): { children: Map<string, Child>; diagnostics: Diagnostic[] } {
  const children = new Map<string, Child>();
  const diagnostics: Diagnostic[] = [];
  flow.nodes.forEach((node, i) => {
    if (!resolved.get(node.id)?.type.subflow) return;
    const base = { node: node.id, severity: 'error' as const };
    for (const key of ['retry', 'cache'] as const) {
      if (node[key] !== undefined) diagnostics.push({ ...base, code: 'IF1310', slug: 'invalid-subflow-option', path: `/nodes/${i}/${key}`, message: `Subflow node ${node.id} cannot set ${key}; set it on the nodes inside the callee.` });
    }
    const config = resolved.get(node.id)!.config;
    const callee = config.flow as Callee | undefined;
    if (config.ref === 'self' || depth + 1 > MAX_SUBFLOW_DEPTH) {
      diagnostics.push({ ...base, code: 'IF1309', slug: 'subflow-depth', path: `/nodes/${i}/config`, message: `Subflows can nest at most ${MAX_SUBFLOW_DEPTH} levels deep.`, expected: MAX_SUBFLOW_DEPTH });
      return;
    }
    const ref = config.ref as { name?: string; range?: string } | string | undefined;
    if (ref && typeof ref === 'object' && ref.range !== undefined && (ref.name === undefined || host.lock?.[ref.name] === undefined)) {
      diagnostics.push({ ...base, code: 'IF1311', slug: 'range-not-locked', path: `/nodes/${i}/config/ref`, message: `The subflow ${ref.name ?? ''} is referenced by range ${ref.range}, which has no entry in the project lock. A run never resolves a range; lock it first.`, found: ref.range });
      return;
    }
    if (!callee?.nodes || !callee.edges) return;
    const wired = (names: string[], pick: 'from' | 'to', prefix: string): string[] => names.filter((n) => !callee.edges!.some((e) => parsePortRef(e[pick]) && e[pick] === `${prefix}.${n}`));
    const unfed = wired(Object.keys(callee.inputs ?? {}), 'from', '$input');
    const unproduced = wired(Object.keys(callee.outputs ?? {}), 'to', '$output');
    for (const n of unfed) diagnostics.push({ ...base, code: 'IF1308', slug: 'subflow-wiring', path: `/nodes/${i}/config/flow`, message: `Callee input "${n}" of ${node.id} has no consumer.`, found: n });
    for (const n of unproduced) diagnostics.push({ ...base, code: 'IF1308', slug: 'subflow-wiring', path: `/nodes/${i}/config/flow`, message: `Callee output "${n}" of ${node.id} has no producer.`, found: n });
    const childFlow = {
      format: flow.format, id: `${flow.id}/${node.id}`, name: callee.name ?? node.id,
      nodes: [...callee.nodes, { id: INPUT_NODE, type: '$input', version: 1, config: {} }, { id: OUTPUT_NODE, type: '$output', version: 1, config: {} }],
      edges: callee.edges.map((e) => ({ ...e, from: rename(e.from), to: rename(e.to) })),
    };
    const r = compile(childFlow, withBoundary(registry, host, callee), host, depth + 1);
    diagnostics.push(...r.diagnostics.map((d) => ({ ...d, path: `/nodes/${i}/config/flow${d.path ?? ''}` })));
    if (r.plan) {
      if (nodeCount(r.plan) > MAX_SUBFLOW_NODES) diagnostics.push({ ...base, code: 'IF1309', slug: 'subflow-nodes', path: `/nodes/${i}/config/flow`, message: `A subflow can hold at most ${MAX_SUBFLOW_NODES} nodes.`, expected: MAX_SUBFLOW_NODES });
      children.set(node.id, { plan: r.plan, inputs: Object.keys(callee.inputs ?? {}), outputs: Object.keys(callee.outputs ?? {}) });
    }
  });
  return { children, diagnostics };
}

/** The declaration of a parent is the union over itself and every child. */
export function unionDeclaration(own: Declaration, children: Iterable<Child>): Declaration {
  const out = { ...own };
  for (const { plan } of children) {
    for (const k of ['needs', 'hosts', 'credentials', 'executors', 'triggers', 'sanitize'] as const) out[k] = [...new Set([...out[k], ...plan.declaration[k]])].sort();
  }
  const seen = new Map(out.mcp.map((m) => [`${m.server}|${m.endpoint}`, m]));
  for (const { plan } of children) for (const m of plan.declaration.mcp) {
    const key = `${m.server}|${m.endpoint}`;
    const have = seen.get(key);
    seen.set(key, { ...m, tools: [...new Map([...(have?.tools ?? []), ...m.tools].map((t) => [t.name, t])).values()].sort((a, b) => a.name.localeCompare(b.name)) });
  }
  out.mcp = [...seen.values()].sort((a, b) => a.server.localeCompare(b.server));
  return out;
}

/** The node at a child path such as `s/inner` and the plan that holds it. */
export function nodeAt(plan: Plan, path: string): { node: Plan['nodes'][number]; plan: Plan } | undefined {
  const [head, ...rest] = path.split('/');
  const node = plan.nodes.find((n) => n.id === head);
  if (!node) return undefined;
  return rest.length === 0 ? { node, plan } : node.child ? nodeAt(node.child.plan, rest.join('/')) : undefined;
}

/** `s@0.0/t@1.0/x@0.0` to the node path `s/t/x`. */
export const nodePathOf = (activation: string): string => activation.split('/').map((s) => s.split('@')[0]).join('/');

/**
 * A top-level flow reads its run inputs the way a callee does: edges from `$input.<name>` come from one `__input`
 * pseudo node, which the driver completes with the inputs the run started with. Flows that never name `$input` are untouched.
 */
export function withRunInputs(flow: Flow, registry: Registry, host: HostInfo): { flow: Flow; registry: Registry; diagnostics: Diagnostic[] } {
  const reads = flow.edges.filter((e) => e.from.startsWith('$input.'));
  if (reads.length === 0) return { flow, registry, diagnostics: [] };
  const declared = new Set(Object.keys(flow.inputs ?? {}));
  const diagnostics: Diagnostic[] = reads
    .filter((e) => !declared.has(e.from.slice(7)))
    .map((e) => ({ code: 'IF1302', slug: 'edge-missing-node', severity: 'error' as const, message: `Edge ${e.from} reads a flow input that is not declared in "inputs"`, found: e.from }));
  const edges = flow.edges.map((e) => (e.from.startsWith('$input.') ? { ...e, from: `${INPUT_NODE}.${e.from.slice(7)}` } : e));
  return { flow: { ...flow, nodes: [...flow.nodes, { id: INPUT_NODE, type: '$input', version: 1, config: {} }], edges }, registry: withBoundary(registry, host, { inputs: flow.inputs }), diagnostics };
}

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Flow } from '@initfinity/flow-schema';

export interface FieldChange {
  key: string;
  before?: unknown;
  after?: unknown;
}

export interface FlowDiff {
  identical: boolean;
  nodes: {
    added: Array<{ id: string; typeKey: string }>;
    removed: Array<{ id: string; typeKey: string }>;
    changed: Array<{ id: string; typeKey: string; fields: FieldChange[] }>;
    /** Nodes whose only change is position. Not part of `identical` unless `layout` is set. */
    moved: string[];
  };
  edges: { added: string[]; removed: string[] };
  flow: { renamed?: { before: string; after: string } };
}

export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

type Edge = { from: string; to: string; kind?: string };
const edgeKey = (e: Edge) => `${e.from} ${e.kind && e.kind !== 'data' ? `-${e.kind}->` : '->'} ${e.to}`;

/** What a node is, apart from where it sits: its type, version, needs and each config key, one change per key. */
function nodeFields(n: Flow['nodes'][number]): Record<string, unknown> {
  const { id: _id, config, ...rest } = n as unknown as Record<string, unknown> & { config?: Record<string, unknown> };
  return { ...rest, ...Object.fromEntries(Object.entries(config ?? {}).map(([k, v]) => [`config.${k}`, v])) };
}

const pos = (f: Flow, id: string) => (f.layout?.nodes?.[id] as { x?: number; y?: number } | undefined);

/** Compares two flow/1 flows by node id and edge. Triggers, inputs and the other top-level sections count as changes to the flow's own fields. */
export function diffFlows(a: Flow, b: Flow, options: { layout?: boolean } = {}): FlowDiff {
  const an = new Map(a.nodes.map((n) => [n.id, n]));
  const bn = new Map(b.nodes.map((n) => [n.id, n]));
  const added = b.nodes.filter((n) => !an.has(n.id)).map((n) => ({ id: n.id, typeKey: n.type }));
  const removed = a.nodes.filter((n) => !bn.has(n.id)).map((n) => ({ id: n.id, typeKey: n.type }));
  const changed: FlowDiff['nodes']['changed'] = [];
  const moved: string[] = [];

  for (const [id, before] of an) {
    const after = bn.get(id);
    if (!after) continue;
    const x = nodeFields(before);
    const y = nodeFields(after);
    const fields: FieldChange[] = [];
    for (const key of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
      if (stable(x[key]) !== stable(y[key])) fields.push({ key, ...(x[key] !== undefined ? { before: x[key] } : {}), ...(y[key] !== undefined ? { after: y[key] } : {}) });
    }
    if (fields.length) changed.push({ id, typeKey: after.type, fields });
    const p = pos(a, id);
    const q = pos(b, id);
    if (p?.x !== q?.x || p?.y !== q?.y) moved.push(id);
  }

  const ae = new Set(a.edges.map(edgeKey));
  const be = new Set(b.edges.map(edgeKey));
  const edgesAdded = [...be].filter((k) => !ae.has(k)).sort();
  const edgesRemoved = [...ae].filter((k) => !be.has(k)).sort();
  const renamed = a.name !== b.name ? { before: a.name, after: b.name } : undefined;

  const identical =
    !added.length && !removed.length && !changed.length && !edgesAdded.length && !edgesRemoved.length && !renamed && (!options.layout || !moved.length);
  return { identical, nodes: { added, removed, changed, moved }, edges: { added: edgesAdded, removed: edgesRemoved }, flow: renamed ? { renamed } : {} };
}

const show = (v: unknown) => (v === undefined ? '(unset)' : JSON.stringify(v));

export function renderDiff(d: FlowDiff, style: 'text' | 'markdown'): string {
  if (d.identical) return 'No differences';
  const md = style === 'markdown';
  const bullet = (s: string) => (md ? `- ${s}` : `  ${s}`);
  const head = (s: string) => (md ? `### ${s}` : s);
  const out: string[] = [];
  if (d.flow.renamed) out.push(head('Flow'), bullet(`renamed ${show(d.flow.renamed.before)} -> ${show(d.flow.renamed.after)}`));
  const n = d.nodes;
  if (n.added.length || n.removed.length || n.changed.length) {
    out.push(head('Nodes'));
    for (const x of n.added) out.push(bullet(`+ ${x.id} (${x.typeKey})`));
    for (const x of n.removed) out.push(bullet(`- ${x.id} (${x.typeKey})`));
    for (const x of n.changed) {
      out.push(bullet(`~ ${x.id} (${x.typeKey})`));
      for (const f of x.fields) out.push(`${md ? '  ' : '    '}${md ? '- ' : ''}${f.key}: ${show(f.before)} -> ${show(f.after)}`);
    }
  }
  if (d.edges.added.length || d.edges.removed.length) {
    out.push(head('Edges'));
    for (const e of d.edges.added) out.push(bullet(`+ ${e}`));
    for (const e of d.edges.removed) out.push(bullet(`- ${e}`));
  }
  if (n.moved.length) out.push(head('Layout'), bullet(`${n.moved.length} node(s) moved`));
  return out.join('\n');
}

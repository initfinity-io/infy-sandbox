// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { parsePortRef } from '@initfinity/flow-schema';
import { needsOf, type Resolved } from './resolve.js';

/** Labels a node's own effects put on its outputs: explicit on the type, else derived from `needs`. */
export function effectLabels(r: Resolved): string[] {
  if (r.type.effects) return r.type.effects;
  const out: string[] = [];
  for (const need of needsOf(r).needs) {
    if (need === 'net') out.push('http');
    else if (need === 'cap:llm') out.push('llm');
    else if (need === 'cap:mcp') out.push('mcp');
    else if (need === 'cap:remote') out.push('remote');
  }
  return out;
}

/** IF1403 (warning) for each static path from a tainted source to a gated sink with no approve or sanitize node on it. */
export function lintTaint(flow: Flow, resolved: Map<string, Resolved>): Diagnostic[] {
  const next = new Map<string, string[]>();
  for (const e of flow.edges) {
    if (e.kind === 'loop') continue;
    const from = parsePortRef(e.from);
    const to = parsePortRef(e.to);
    if (from && to) next.set(from.node, [...(next.get(from.node) ?? []), to.node]);
  }
  const index = new Map(flow.nodes.map((n, i) => [n.id, i]));
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const out: Diagnostic[] = [];
  const report = (path: string[]): void => {
    const sink = path[path.length - 1]!;
    out.push({
      code: 'IF1403', slug: 'tainted-sink', severity: 'warning', node: sink, path: `/nodes/${index.get(sink)}`,
      message: `Node ${sink} runs a gated sink on data that can come from ${path[0]} (${path.join(' to ')}). Add a std.approve or a sanitize node on the path.`,
      found: path,
    });
  };
  for (const [id, r] of resolved) {
    if (effectLabels(r).length === 0) continue;
    const seen = new Set<string>([id]);
    const walk = (at: string, path: string[]): void => {
      for (const to of next.get(at) ?? []) {
        const node = byId.get(to);
        const target = resolved.get(to);
        if (!node || !target || seen.has(to)) continue;
        if (node.sanitize || node.type.endsWith('.approve')) continue;
        seen.add(to);
        if (target.type.manifest.sinks?.length) report([...path, to]);
        walk(to, [...path, to]);
      }
    };
    walk(id, [id]);
  }
  return out;
}

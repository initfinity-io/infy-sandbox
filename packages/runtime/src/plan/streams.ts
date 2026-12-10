// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { parsePortRef } from '@initfinity/flow-schema';
import type { Resolved } from './resolve.js';

/** Slice of each stream node: every node reachable by forward edges. Sorted ids. */
export function slicesOf(flow: Flow, resolved: Map<string, Resolved>): { [stream: string]: string[] } {
  const adj = new Map<string, string[]>();
  for (const e of flow.edges) {
    if (e.kind === 'loop') continue;
    const f = parsePortRef(e.from);
    const t = parsePortRef(e.to);
    if (f && t) adj.set(f.node, [...(adj.get(f.node) ?? []), t.node]);
  }
  const out: { [stream: string]: string[] } = {};
  for (const n of flow.nodes) {
    if (!resolved.get(n.id)?.type.manifest.stream) continue;
    const seen = new Set<string>();
    const stack = [...(adj.get(n.id) ?? [])];
    while (stack.length > 0) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...(adj.get(x) ?? []));
    }
    out[n.id] = [...seen].sort();
  }
  return out;
}

/** IF1313: streams may not overlap. */
export function checkStreams(slices: { [stream: string]: string[] }): Diagnostic[] {
  const out: Diagnostic[] = [];
  const owner = new Map<string, string>();
  for (const [s, slice] of Object.entries(slices).sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const n of slice) {
      const prev = owner.get(n);
      if (prev !== undefined) {
        out.push({ code: 'IF1313', slug: 'overlapping-streams', severity: 'error', node: n, message: `Node ${n} is reachable from streams ${prev} and ${s}. Streams must not overlap.`, found: [prev, s] });
      } else owner.set(n, s);
      if (n in slices) out.push({ code: 'IF1313', slug: 'overlapping-streams', severity: 'error', node: n, message: `Stream node ${n} sits inside the slice of stream ${s}. Streams must not nest.`, found: [s, n] });
    }
  }
  return out;
}

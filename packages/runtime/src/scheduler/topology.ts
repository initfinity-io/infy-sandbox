// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Plan, PlanNode } from '../plan/index.js';

export interface TopoLoop {
  idx: number;
  /** Plan edge index of the loop edge. */
  edge: number;
  source: string;
  target: string;
  body: Set<string>;
  /** Number of loops strictly containing this one: its position in every member's chain. */
  depth: number;
}

export interface TopoEdge {
  index: number;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
  kind: 'data' | 'loop' | 'error';
  /** Loops shared by both ends, counted from the outermost. */
  common: number;
  /** For a forward edge leaving loops: the outermost loop it leaves; delivered when that loop ends. */
  exitLoop?: number;
  /** For a loop edge: its loop. */
  loop?: number;
}

export interface TopoNode {
  id: string;
  rank: number;
  plan: PlanNode;
  /** Indexes of the loops whose body holds this node, outermost first. */
  chain: number[];
  inEdges: number[];
  outEdges: number[];
}

export interface Topology {
  nodes: Map<string, TopoNode>;
  /** Node ids by rank. */
  order: string[];
  edges: TopoEdge[];
  loops: TopoLoop[];
  loopBySource: Map<string, number[]>;
  /** Slice node to its stream node. */
  sliceOf: Map<string, string>;
}

const cache = new WeakMap<Plan, Topology>();

export function topologyOf(plan: Plan): Topology {
  let t = cache.get(plan);
  if (!t) { t = build(plan); cache.set(plan, t); }
  return t;
}

function build(plan: Plan): Topology {
  const nodes = new Map<string, TopoNode>();
  for (const n of plan.nodes) nodes.set(n.id, { id: n.id, rank: n.rank, plan: n, chain: [], inEdges: [], outEdges: [] });
  const loops: TopoLoop[] = plan.loops.map((l, idx) => ({ idx, edge: l.edge, source: l.source, target: l.target, body: new Set(l.body), depth: 0 }));
  for (const l of loops) l.depth = loops.filter((o) => o !== l && o.body.size > l.body.size && [...l.body].every((b) => o.body.has(b))).length;
  for (const n of nodes.values()) {
    n.chain = loops.filter((l) => l.body.has(n.id)).sort((a, b) => b.body.size - a.body.size).map((l) => l.idx);
  }
  const edges: TopoEdge[] = plan.edges.map((e) => {
    const from = nodes.get(e.from.node)!;
    const to = nodes.get(e.to.node)!;
    let common = 0;
    while (common < from.chain.length && common < to.chain.length && from.chain[common] === to.chain[common]) common++;
    const te: TopoEdge = { index: e.index, from: e.from.node, fromPort: e.from.port, to: e.to.node, toPort: e.to.port, kind: e.kind, common };
    if (e.kind === 'loop') te.loop = loops.findIndex((l) => l.edge === e.index);
    else if (from.chain.length > common) te.exitLoop = from.chain[common];
    from.outEdges.push(e.index);
    to.inEdges.push(e.index);
    return te;
  });
  const loopBySource = new Map<string, number[]>();
  for (const l of loops) loopBySource.set(l.source, [...(loopBySource.get(l.source) ?? []), l.idx]);
  const sliceOf = new Map<string, string>();
  for (const [stream, slice] of Object.entries(plan.slices)) for (const n of slice) sliceOf.set(n, stream);
  return { nodes, order: plan.nodes.map((n) => n.id), edges, loops, loopBySource, sliceOf };
}

/** Wave of the source delivery a target activation reads: its own inside a slice, else the shared wave 0. */
export function sourceWave(topo: Topology, e: TopoEdge, targetWave: number): number {
  const slice = topo.sliceOf.get(e.to);
  return slice !== undefined && (e.from === slice || topo.sliceOf.get(e.from) === slice) ? targetWave : 0;
}

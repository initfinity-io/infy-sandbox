// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';
import { edgeKey, type Act, type Delivery, type RunState, type Taint } from './state.js';
import { sourceWave, type Topology, type TopoNode } from './topology.js';

export type Readiness = 'wait' | 'skip' | { inputs: { [port: string]: Json | Json[] | undefined }; taint?: Taint };

/** An activation is ready when every relevant input edge holds a value or a skip. */
export function readiness(topo: Topology, state: RunState, act: Act): Readiness {
  const node = topo.nodes.get(act.node)!;
  const byPort = new Map<string, number[]>();
  for (const ei of node.inEdges) byPort.set(topo.edges[ei]!.toPort, [...(byPort.get(topo.edges[ei]!.toPort) ?? []), ei]);
  const inputs: { [port: string]: Json | Json[] | undefined } = {};
  const taints: Taint[] = [];
  let total = 0;
  let skips = 0;
  for (const [port, edgeIdx] of byPort) {
    const collected = collect(topo, state, node, act, edgeIdx);
    if (collected === undefined) return 'wait';
    total += collected.length;
    skips += collected.filter((d) => d.skip).length;
    for (const d of collected) if (!d.skip && d.taint) taints.push(d.taint);
    const values = collected.flatMap((d) => (d.skip ? [] : [d.value]));
    inputs[port] = node.plan.inputs[port]?.kind === 'array' ? values : values[0];
  }
  if (total > 0 && skips === total) return 'skip';
  const labels = [...new Set(taints.flatMap((t) => t.labels))].sort();
  return { inputs, ...(labels.length > 0 ? { taint: { labels, path: taints[0]!.path } } : {}) };
}

/** Deliveries for one port in edge order, or undefined while any is still missing. */
function collect(topo: Topology, state: RunState, node: TopoNode, act: Act, edgeIdx: number[]): Delivery[] | undefined {
  const loopFed = edgeIdx.filter((i) => topo.edges[i]!.kind === 'loop' && act.iteration[topo.loops[topo.edges[i]!.loop!]!.depth]! >= 1);
  const scalar = node.plan.inputs[topo.edges[edgeIdx[0]!]!.toPort]?.kind !== 'array';
  const out: Delivery[] = [];
  for (const i of edgeIdx) {
    const e = topo.edges[i]!;
    if (e.kind === 'loop') {
      if (!loopFed.includes(i)) continue;
      const d = state.loopIn[edgeKey(i, act.wave, act.iteration)];
      if (!d) return undefined;
      out.push(d);
    } else {
      if (scalar && loopFed.length > 0) continue;
      const d = state.fwd[edgeKey(i, sourceWave(topo, e, act.wave), act.iteration.slice(0, e.common))];
      if (!d) return undefined;
      out.push(d);
    }
  }
  return out;
}

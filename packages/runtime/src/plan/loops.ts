// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { parsePortRef } from '@initfinity/flow-schema';
import { analyze, type GraphAnalysis, type GraphEdge } from './graph.js';

/** Graph diagnostics IF1101 to IF1103, identical whatever the declaration order. */
export function checkGraph(flow: Flow): { analysis: GraphAnalysis; diagnostics: Diagnostic[] } {
  const edges: GraphEdge[] = [];
  const ids = new Set(flow.nodes.map((n) => n.id));
  flow.edges.forEach((e, index) => {
    const from = parsePortRef(e.from);
    const to = parsePortRef(e.to);
    // Edges to or from a `$output` or other pseudo node are not graph edges, so they cannot crash the analysis.
    if (from && to && ids.has(from.node) && ids.has(to.node)) edges.push({ index, from: from.node, to: to.node, loop: e.kind === 'loop' });
  });
  const analysis = analyze(flow.nodes.map((n) => n.id), edges);
  const diagnostics: Diagnostic[] = [];
  for (const cycle of analysis.cycles) {
    diagnostics.push({
      code: 'IF1101', slug: 'cycle-without-loop-edge', severity: 'error', node: cycle[0],
      message: `Nodes ${cycle.join(', ')} form a cycle. Mark the edge that feeds the next iteration with kind "loop".`,
      found: cycle,
    });
  }
  for (const index of analysis.danglingLoops) {
    diagnostics.push({
      code: 'IF1102', slug: 'loop-edge-closes-no-cycle', severity: 'error', path: `/edges/${index}/kind`,
      message: `Edge ${flow.edges[index]!.from} to ${flow.edges[index]!.to} is marked "loop" but closes no cycle.`,
      fixes: [{ title: 'Make it an ordinary edge', safe: true, patch: [{ op: 'remove', path: `/edges/${index}/kind` }] }],
    });
  }
  for (const [a, b] of analysis.badNesting) {
    diagnostics.push({
      code: 'IF1103', slug: 'loop-nesting', severity: 'error', path: `/edges/${b}/kind`,
      message: `Loop edges ${a} and ${b} share a cycle or overlap without one containing the other.`,
      found: [a, b],
    });
  }
  return { analysis, diagnostics };
}

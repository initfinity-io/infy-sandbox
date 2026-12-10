// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
/** Pure graph analysis for compile: ranks, forward cycles, loop bodies and nesting. */

export interface GraphEdge {
  index: number;
  from: string;
  to: string;
  loop: boolean;
}

export interface LoopBody {
  edge: number;
  source: string;
  target: string;
  /** Sorted node ids on forward paths from target to source. */
  body: string[];
}

export interface GraphAnalysis {
  /** Position in the smallest-id-first topological order; absent for nodes on a forward cycle. */
  rank: Map<string, number>;
  /** Strongly connected sets of the forward graph, each sorted, ordered by first id. */
  cycles: string[][];
  loops: LoopBody[];
  /** Loop edges that close no cycle. */
  danglingLoops: number[];
  /** Pairs of loop edge indexes whose cycles are the same or overlap without nesting. */
  badNesting: Array<[number, number]>;
}

const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function analyze(ids: string[], edges: GraphEdge[]): GraphAnalysis {
  const sorted = [...ids].sort(byteOrder);
  const fwd = new Map<string, string[]>(sorted.map((id) => [id, []]));
  const rev = new Map<string, string[]>(sorted.map((id) => [id, []]));
  for (const e of edges) {
    if (e.loop) continue;
    fwd.get(e.from)!.push(e.to);
    rev.get(e.to)!.push(e.from);
  }
  const cycles = stronglyConnected(sorted, fwd).filter((c) => c.length > 1 || fwd.get(c[0]!)!.includes(c[0]!));
  cycles.forEach((c) => c.sort(byteOrder));
  cycles.sort((a, b) => byteOrder(a[0]!, b[0]!));
  const inCycle = new Set(cycles.flat());

  const rank = new Map<string, number>();
  const indeg = new Map(sorted.map((id) => [id, 0]));
  for (const [, tos] of fwd) for (const t of tos) indeg.set(t, indeg.get(t)! + 1);
  const ready = sorted.filter((id) => indeg.get(id) === 0);
  while (ready.length > 0) {
    ready.sort(byteOrder);
    const id = ready.shift()!;
    rank.set(id, rank.size);
    for (const t of fwd.get(id)!) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) ready.push(t);
    }
  }
  for (const id of inCycle) rank.delete(id);

  const loops: LoopBody[] = [];
  const danglingLoops: number[] = [];
  for (const e of edges) {
    if (!e.loop) continue;
    // The loop edge runs source -> target; the body is forward-reachable from target and reaches source.
    const down = reach(e.to, fwd);
    if (!down.has(e.from)) { danglingLoops.push(e.index); continue; }
    const up = reach(e.from, rev);
    loops.push({ edge: e.index, source: e.from, target: e.to, body: [...down].filter((n) => up.has(n)).sort(byteOrder) });
  }
  const badNesting: Array<[number, number]> = [];
  for (let i = 0; i < loops.length; i++) {
    for (let j = i + 1; j < loops.length; j++) {
      if (loops[i]!.target === loops[j]!.target) { badNesting.push([loops[i]!.edge, loops[j]!.edge]); continue; }
      const a = new Set(loops[i]!.body);
      const b = new Set(loops[j]!.body);
      const common = [...a].filter((n) => b.has(n)).length;
      if (common === 0) continue;
      const nested = (common === a.size) !== (common === b.size);
      if (!nested) badNesting.push([loops[i]!.edge, loops[j]!.edge]);
    }
  }
  return { rank, cycles, loops, danglingLoops, badNesting };
}

function reach(start: string, adj: Map<string, string[]>): Set<string> {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length > 0) {
    for (const n of adj.get(stack.pop()!)!) if (!seen.has(n)) { seen.add(n); stack.push(n); }
  }
  return seen;
}

/** Iterative Tarjan so deep flows cannot overflow the stack. */
function stronglyConnected(ids: string[], adj: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;
  for (const root of ids) {
    if (index.has(root)) continue;
    const work: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
    index.set(root, counter); low.set(root, counter++); stack.push(root); onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const tos = adj.get(frame.id)!;
      if (frame.next < tos.length) {
        const t = tos[frame.next++]!;
        if (!index.has(t)) {
          index.set(t, counter); low.set(t, counter++); stack.push(t); onStack.add(t);
          work.push({ id: t, next: 0 });
        } else if (onStack.has(t)) low.set(frame.id, Math.min(low.get(frame.id)!, index.get(t)!));
      } else {
        work.pop();
        if (low.get(frame.id) === index.get(frame.id)) {
          const comp: string[] = [];
          let n: string;
          do { n = stack.pop()!; onStack.delete(n); comp.push(n); } while (n !== frame.id);
          out.push(comp);
        }
        const parent = work[work.length - 1];
        if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
      }
    }
  }
  return out;
}

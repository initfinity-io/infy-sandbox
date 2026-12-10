// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { ErrorInfo, Json, RunEvent } from '../events/index.js';
import { SLUG_CODES } from './limits.js';
import { actId, edgeKey, type Act, type Delivery, type RunState } from './state.js';
import type { Topology, TopoEdge } from './topology.js';

/** Mutable working set for one reducer step; `state` is already a private copy. */
export interface Ctx {
  topo: Topology;
  state: RunState;
  events: RunEvent[];
}

export const errorOf = (slug: string, message: string, data?: Json): ErrorInfo => ({ slug, code: SLUG_CODES[slug] ?? 'IF2001', message, ...(data === undefined ? {} : { data }) });

/** Creates the activation if new, enforcing the per-node activation limit. */
export function open(cx: Ctx, node: string, iteration: number[], wave = 0): void {
  const id = actId(node, wave, iteration);
  if (cx.state.acts[id]) return;
  const act: Act = { id, node, wave, iteration, status: 'pending' };
  cx.state.acts[id] = act;
  markPending(cx.state, act);
  const n = (cx.state.counts[node] = (cx.state.counts[node] ?? 0) + 1);
  if (n > cx.state.limits.activationsPerNode) {
    const error = errorOf('activation-limit', `Node ${node} reached the limit of ${cx.state.limits.activationsPerNode} activations.`);
    cx.events.push({ type: 'NodeFailed', activation: id, error });
    settle(cx, act, 'failed', undefined, error);
  }
}

/** Records that `act` is pending, so the next pass looks at its node. */
export function markPending(state: RunState, act: Act): void {
  (state.pendingBy[act.node] ??= []).push(act.id);
  state.dirty[act.node] = true;
}

/** Writes a delivery and marks the target node for a readiness check. */
function put(cx: Ctx, table: 'fwd' | 'loopIn', edge: number, key: string, d: Delivery): void {
  cx.state[table][key] = d;
  cx.state.dirty[cx.topo.edges[edge]!.to] = true;
}

function deliveryFor(cx: Ctx, e: TopoEdge, act: Act): Delivery {
  if (act.status === 'failed') {
    return e.kind === 'error' ? { value: { code: act.error!.slug, message: act.error!.message, ...(act.error!.data === undefined ? {} : { data: act.error!.data }), nodeId: act.node } } : { skip: true };
  }
  if (act.status !== 'completed' || e.kind === 'error') return { skip: true };
  const v = act.out?.[e.fromPort];
  if (v === undefined) return { skip: true };
  const type = cx.topo.nodes.get(act.node)!.plan.outputs[e.fromPort];
  if (type?.kind === 'trigger' && (v === null || v === false)) return { skip: true };
  return { value: v, ...(act.taint ? { taint: act.taint } : {}) };
}

/** Moves an activation to a terminal state and delivers its edges. */
export function settle(cx: Ctx, act: Act, status: 'completed' | 'failed' | 'skipped', out?: { [port: string]: Json | undefined }, error?: ErrorInfo): void {
  const { topo, state } = cx;
  const node = topo.nodes.get(act.node)!;
  if (status === 'completed') {
    const limited = loopLimit(cx, act, out ?? {});
    if (limited) { status = 'failed'; error = limited; cx.events.push({ type: 'NodeFailed', activation: act.id, error, supersedes: true }); }
  }
  act.status = status;
  if (node.plan.stream) openFinalSlice(cx, act, status, out);
  if (status === 'completed') {
    act.out = {};
    for (const [port, v] of Object.entries(out ?? {})) if (v !== undefined) { act.out[port] = v; state.outputs[`${act.node}.${port}`] = v; }
  }
  if (status === 'failed') {
    act.error = error;
    const handled = node.outEdges.some((i) => topo.edges[i]!.kind === 'error');
    state.failures.push({ ...error!, node: act.node, activation: act.id, handled });
  }
  for (const i of node.outEdges) {
    const e = topo.edges[i]!;
    if (e.kind === 'loop' || e.exitLoop !== undefined) continue;
    put(cx, 'fwd', i, edgeKey(i, act.wave, act.iteration.slice(0, e.common)), deliveryFor(cx, e, act));
  }
  for (const li of topo.loopBySource.get(act.node) ?? []) advanceLoop(cx, li, act);
}

/** A source whose loop edge would start iteration `limit` fails with loop-limit instead. */
function loopLimit(cx: Ctx, act: Act, out: { [port: string]: Json | undefined }): ErrorInfo | undefined {
  for (const li of cx.topo.loopBySource.get(act.node) ?? []) {
    const loop = cx.topo.loops[li]!;
    const e = cx.topo.edges[loop.edge]!;
    if (out[e.fromPort] === undefined) continue;
    if (act.iteration[loop.depth]! + 1 >= cx.state.limits.loopIterations) {
      return errorOf('loop-limit', `Loop at ${act.node} reached ${cx.state.limits.loopIterations} iterations.`);
    }
  }
  return undefined;
}

function advanceLoop(cx: Ctx, li: number, src: Act): void {
  const { topo } = cx;
  const loop = topo.loops[li]!;
  const e = topo.edges[loop.edge]!;
  const d = deliveryFor(cx, e, src);
  const p = loop.depth;
  if (d.skip) {
    for (const x of topo.edges) {
      if (x.exitLoop !== li) continue;
      const last = lastActivation(cx, x.from, src.iteration.slice(0, p + 1), src.wave);
      put(cx, 'fwd', x.index, edgeKey(x.index, src.wave, src.iteration.slice(0, x.common)), last ? deliveryFor(cx, x, last) : { skip: true });
    }
    return;
  }
  const next = [...src.iteration.slice(0, p), src.iteration[p]! + 1];
  const target = topo.nodes.get(loop.target)!;
  put(cx, 'loopIn', loop.edge, edgeKey(loop.edge, src.wave, [...next, ...target.chain.slice(p + 1).map(() => 0)]), d);
  for (const id of topo.order) {
    if (!loop.body.has(id)) continue;
    if (!topo.sliceOf.has(id)) open(cx, id, [...next, ...topo.nodes.get(id)!.chain.slice(p + 1).map(() => 0)], src.wave);
  }
}

/** The settled activation of `node` under `prefix` with the greatest remaining counters. */
function lastActivation(cx: Ctx, node: string, prefix: number[], wave: number): Act | undefined {
  let best: Act | undefined;
  for (const a of Object.values(cx.state.acts)) {
    if (a.node !== node || a.wave !== wave || prefix.some((x, i) => a.iteration[i] !== x)) continue;
    if (!best || compare(a.iteration, best.iteration) > 0) best = a;
  }
  return best;
}

export function compare(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
}

/** Opens every slice node of a stream for one wave; they start pending and become ready as values arrive. */
export function openSlice(cx: Ctx, stream: Act, wave: number): void {
  const chain = cx.topo.nodes.get(stream.node)!.chain;
  for (const id of cx.topo.order) {
    if (cx.topo.sliceOf.get(id) !== stream.node) continue;
    const mine = cx.topo.nodes.get(id)!.chain;
    let k = 0;
    while (k < chain.length && k < mine.length && chain[k] === mine[k]) k++;
    open(cx, id, [...stream.iteration.slice(0, k), ...mine.slice(k).map(() => 0)], wave);
  }
}

/** Wave 0 of the slice runs after the final return when it carries a value, or the stream skipped or failed into an error edge. */
function openFinalSlice(cx: Ctx, act: Act, status: string, out?: { [port: string]: Json | undefined }): void {
  const hasValue = Object.values(out ?? {}).some((v) => v !== undefined);
  const errorEdge = cx.topo.nodes.get(act.node)!.outEdges.some((i) => cx.topo.edges[i]!.kind === 'error');
  if (status === 'skipped' || (status === 'completed' && hasValue) || (status === 'failed' && errorEdge)) openSlice(cx, act, 0);
}

/** Admits one emit: delivers its outputs on the stream's edges in a new wave and opens the slice. */
export function admitEmit(cx: Ctx, stream: Act, outputs: { [port: string]: Json | undefined }): number {
  const wave = (cx.state.waves[stream.node] = (cx.state.waves[stream.node] ?? 0) + 1);
  const shadow: Act = { ...stream, wave, status: 'completed', out: Object.fromEntries(Object.entries(outputs).filter(([, v]) => v !== undefined)) as { [port: string]: Json } };
  for (const i of cx.topo.nodes.get(stream.node)!.outEdges) {
    const e = cx.topo.edges[i]!;
    if (e.kind === 'loop' || e.exitLoop !== undefined) continue;
    put(cx, 'fwd', i, edgeKey(i, wave, stream.iteration.slice(0, e.common)), deliveryFor(cx, e, shadow));
  }
  openSlice(cx, stream, wave);
  return wave;
}

/** Waves of a stream that still have unsettled activations. */
export function activeWaves(cx: Ctx, stream: string): number {
  const live = new Set<number>();
  for (const a of Object.values(cx.state.acts)) {
    if (a.wave > 0 && (a.status === 'pending' || a.status === 'running') && cx.topo.sliceOf.get(a.node) === stream) live.add(a.wave);
  }
  return live.size;
}

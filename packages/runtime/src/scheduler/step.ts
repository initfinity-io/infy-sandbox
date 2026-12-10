// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Command, ErrorInfo, RunEvent } from '../events/index.js';
import type { Plan } from '../plan/index.js';
import { NEVER_RETRIED_TYPES, cacheKey, isRetryable, retryDelay } from '../plan/index.js';
import { pump, route, startChild } from './subflow.js';
import { readiness } from './ready.js';
import { activeWaves, admitEmit, compare, errorOf, markPending, open, settle, type Ctx } from './settle.js';
import { type Act, type RunState, type Taint } from './state.js';
import { topologyOf } from './topology.js';

export interface StepResult {
  state: RunState;
  commands: Command[];
  /** Events the reducer authored (skips, limit failures, the end of the run); the driver appends them to the log. */
  events: RunEvent[];
}

/**
 * The reducer: pure, deterministic, no clock, no I/O. `state` is never mutated.
 * A caller that drops the old state may pass `consume` to skip the copy; `state` is then taken over
 * and must not be read again (the driver does this, so a run costs O(n) rather than O(n^2) in copies).
 */
export function step(plan: Plan, state: RunState, event: RunEvent, o: { consume?: boolean; /** Test seam: throws inside the reducer for matching events, to exercise IF9002. */ fault?: (ev: RunEvent) => boolean } = {}): StepResult {
  const cx: Ctx = { topo: topologyOf(plan), state: o.consume ? state : structuredClone(state), events: [] };
  const commands: Command[] = [];
  try {
    if (o.fault?.(event)) throw new Error('Injected scheduler fault.');
    apply(cx, event, commands);
    advance(cx, commands);
  } catch (err) {
    cx.state.status = 'failed';
    const error = errorOf('scheduler-fault', err instanceof Error ? err.message : String(err));
    error.code = 'IF9002';
    finish(cx, commands, 'failed', { ...error, node: '' });
  }
  return { state: cx.state, commands, events: cx.events };
}

function apply(cx: Ctx, ev: RunEvent, commands: Command[]): void {
  const { state, topo } = cx;
  if (route(cx, ev, commands)) return;
  const waiting = state.status === 'suspended' && (ev.type === 'NodeResumed' || ev.type === 'TimerFired' || ev.type === 'CancelRequested');
  if (state.status === 'canceling') { if (ev.type === 'NodeCanceled') cancelled(cx, ev.activation); return; }
  if (state.status !== 'new' && state.status !== 'running' && !waiting) return;
  switch (ev.type) {
    case 'RunStarted':
      state.status = 'running';
      for (const id of topo.order) if (!topo.sliceOf.has(id)) open(cx, id, topo.nodes.get(id)!.chain.map(() => 0));
      return;
    case 'NodeFailed':
    case 'NodeCompleted': {
      const act = state.acts[ev.activation];
      // A failure that the retry policy covers waits for its next attempt instead of settling.
      if (ev.type === 'NodeFailed' && act?.status === 'running' && !ev.supersedes && retryLater(cx, act, ev.error, commands)) return;
      if (!act || act.status !== 'running') return;
      state.running--;
      if (ev.type === 'NodeCompleted') {
        act.taint = taintOf(cx, act, ev.effects);
        settle(cx, act, 'completed', ev.outputs);
      }
      else settle(cx, act, 'failed', undefined, ev.error);
      return;
    }
    case 'CancelRequested': {
      if (state.status === 'new') return;
      state.status = 'canceling';
      state.cancelReason = ev.reason ?? 'user';
      state.emitQueue = {};
      for (const act of Object.values(state.acts)) {
        if (act.child && (act.status === 'running' || act.status === 'suspended')) pump(cx, act, { type: 'CancelRequested', reason: state.cancelReason }, commands);
        else if (act.status === 'running') commands.push({ type: 'Cancel', activation: act.id });
        else if (act.status === 'sleeping' || act.status === 'suspended') {
          act.status = 'canceled';
          cx.events.push({ type: 'NodeCanceled', activation: act.id, forced: false });
        } else if (act.status === 'pending') delete state.acts[act.id];
      }
      return;
    }
    case 'NodeSuspended': {
      const act = state.acts[ev.activation];
      if (act?.status !== 'running') return;
      state.running--;
      act.status = 'suspended';
      if (ev.timeout) {
        act.hasTimeout = true;
        if (ev.timeout.outputs) act.onTimeout = ev.timeout.outputs;
        commands.push({ type: 'Sleep', activation: act.id, ms: ev.timeout.ms });
      }
      return;
    }
    case 'NodeResumed': {
      const act = state.acts[ev.activation];
      if (act?.status !== 'suspended') return;
      if (state.status === 'suspended') state.status = 'running';
      if (act.taintGate) {
        act.taintGate = false;
        if (ev.answer === 'approve') {
          act.cleared = true;
          act.status = 'pending';
          markPending(state, act);
          cx.events.push({ type: 'TaintCleared', activation: act.id, ...(ev.by === undefined ? {} : { by: ev.by }) });
        } else {
          const error = blocked(act);
          cx.events.push({ type: 'NodeFailed', activation: act.id, error });
          settle(cx, act, 'failed', undefined, error);
        }
        return;
      }
      settle(cx, act, 'completed', ev.outputs);
      return;
    }
    case 'TimerFired': {
      const act = state.acts[ev.activation];
      if (act?.status === 'suspended') {
        if (state.status === 'suspended') state.status = 'running';
        const wired = cx.topo.nodes.get(act.node)!.outEdges.some((i) => cx.topo.edges[i]!.fromPort === 'timeout');
        if (act.onTimeout && wired) settle(cx, act, 'completed', act.onTimeout);
        else settle(cx, act, 'failed', undefined, errorOf('approval-timeout', 'No answer arrived before the deadline.'));
        return;
      }
      if (act?.status !== 'sleeping') return;
      const r = readiness(topo, state, act);
      if (r === 'wait' || r === 'skip') return;
      act.status = 'running';
      act.attempt = (act.attempt ?? 1) + 1;
      state.running++;
      cx.events.push({ type: 'NodeStarted', activation: act.id, attempt: act.attempt });
      commands.push({ type: 'Invoke', activation: { id: act.id, node: act.node, wave: act.wave, iteration: act.iteration }, inputs: r.inputs });
      return;
    }
    case 'CacheMiss': {
      const act = state.acts[ev.activation];
      if (act?.status === 'running' && act.attempt === 1) cx.events.push({ type: 'NodeStarted', activation: act.id, attempt: 1 });
      return;
    }
    case 'NodeEmitted': {
      const act = state.acts[ev.activation];
      if (!act || act.status !== 'running') return;
      (state.emitQueue[act.node] ??= []).push({ outputs: ev.outputs });
      return;
    }
    default: return;
  }
}

/** Sleeps an activation before its next attempt when the policy allows one. */
function retryLater(cx: Ctx, act: Act, error: ErrorInfo, commands: Command[]): boolean {
  const node = cx.topo.nodes.get(act.node)!.plan;
  const policy = node.retry;
  const attempt = act.attempt ?? 1;
  if (!policy || NEVER_RETRIED_TYPES.includes(node.type) || attempt > policy.max || !isRetryable(policy, error)) return false;
  const delayMs = retryDelay(policy, attempt);
  cx.state.running--;
  act.status = 'sleeping';
  cx.events.push({ type: 'NodeRetried', activation: act.id, attempt, code: error.slug, delayMs });
  commands.push({ type: 'Sleep', activation: act.id, ms: delayMs });
  return true;
}

const order = (cx: Ctx) => (a: Act, b: Act): number =>
  cx.topo.nodes.get(a.node)!.rank - cx.topo.nodes.get(b.node)!.rank || (a.node < b.node ? -1 : a.node > b.node ? 1 : 0) || a.wave - b.wave || compare(a.iteration, b.iteration);

/** Pending activations of the nodes marked dirty; clears the marks and prunes ids that are no longer pending. */
function takeDirty(state: RunState): Act[] {
  const out: Act[] = [];
  for (const node of Object.keys(state.dirty)) {
    delete state.dirty[node];
    const live = (state.pendingBy[node] ?? []).filter((id) => state.acts[id]?.status === 'pending');
    state.pendingBy[node] = [...new Set(live)];
    for (const id of state.pendingBy[node]!) out.push(state.acts[id]!);
  }
  return out;
}

/** Settles skips to a fixpoint, then dispatches ready activations in (rank, id, wave, iteration) order. */
function advance(cx: Ctx, commands: Command[]): void {
  const { state } = cx;
  if (state.status === 'canceling') return endCancel(cx, commands);
  if (state.status !== 'running') return;
  let queued = false;
  for (let changed = true; changed;) {
    changed = false;
    queued = false;
    if (admit(cx, commands)) changed = true;
    const pending = takeDirty(state);
    for (const act of pending.sort(order(cx))) {
      if (act.status !== 'pending') continue;
      const r = readiness(cx.topo, state, act);
      if (r === 'wait') continue;
      if (r === 'skip') {
        cx.events.push({ type: 'NodeSkipped', activation: act.id });
        settle(cx, act, 'skipped');
        changed = true;
      } else if (state.running >= state.limits.concurrency) { queued = true; state.dirty[act.node] = true; }
      else {
        const plan = cx.topo.nodes.get(act.node)!.plan;
        if (plan.sinks && r.taint && !act.cleared) {
          gate(cx, act, plan.sinks[0]!, r.taint);
          changed = true;
          continue;
        }
        act.status = 'running';
        act.attempt = 1;
        state.running++;
        act.inTaint = r.taint;
        const ref = { id: act.id, node: act.node, wave: act.wave, iteration: act.iteration };
        // A cacheable node starts only once the driver reports a miss.
        if (!plan.cache) cx.events.push({ type: 'NodeStarted', activation: act.id, attempt: 1 });
        if (plan.child) {
          startChild(cx, act, r.inputs, commands);
          changed = true;
          continue;
        }
        commands.push({ type: 'Invoke', activation: ref, inputs: r.inputs, ...(plan.cache ? { cache: { key: cacheKey(plan, r.inputs), ...(plan.cache.ttlSec === undefined ? {} : { ttlSec: plan.cache.ttlSec }) } } : {}) });
      }
    }
  }
  if (state.running > 0 || queued || Object.values(state.acts).some((a) => a.status === 'sleeping')) return;
  const awaiting = Object.values(state.acts).filter((a) => a.status === 'suspended').flatMap((a) => a.child?.awaiting ?? [a.id]).sort();
  if (awaiting.length > 0) {
    state.status = 'suspended';
    cx.events.push({ type: 'RunFinished', status: 'suspended', awaiting });
    commands.push({ type: 'Finish', status: 'suspended', awaiting });
    return;
  }
  const unresolved = Object.values(state.acts).some((a) => a.status === 'pending');
  if (unresolved) {
    const error = errorOf('run-stalled', 'Activations remain but nothing can run.');
    return finish(cx, commands, 'failed', { ...error, node: '' });
  }
  const bad = state.failures.find((f) => !f.handled);
  finish(cx, commands, bad ? 'failed' : 'succeeded', bad ? { slug: bad.slug, code: bad.code, message: bad.message, node: bad.node } : undefined);
}

/** A running activation stopped; the run ends once none are left. */
function cancelled(cx: Ctx, id: string): void {
  const act = cx.state.acts[id];
  if (act?.status !== 'running') return;
  act.status = 'canceled';
  cx.state.running--;
}

function endCancel(cx: Ctx, commands: Command[]): void {
  if (cx.state.running > 0) return;
  if (cx.state.cancelReason === 'run-timeout') {
    const error = errorOf('run-timeout', 'The run exceeded its time limit.');
    return finish(cx, commands, 'failed', { ...error, node: '' });
  }
  finish(cx, commands, 'canceled');
}

function finish(cx: Ctx, commands: Command[], status: 'succeeded' | 'failed' | 'canceled', error?: ErrorInfo & { node: string }): void {
  cx.state.status = status;
  cx.events.push({ type: 'RunFinished', status, ...(error ? { error } : {}) });
  commands.push({ type: 'Finish', status, ...(error ? { error } : {}) });
}

/** Admits queued emits while their stream has a free wave slot, oldest first; answers each with Admit. */
function admit(cx: Ctx, commands: Command[]): boolean {
  let any = false;
  for (const stream of Object.keys(cx.state.emitQueue).sort()) {
    const q = cx.state.emitQueue[stream]!;
    const act = Object.values(cx.state.acts).find((a) => a.node === stream && a.status === 'running');
    const max = Number(cx.topo.nodes.get(stream)!.plan.config.maxConcurrentWaves ?? cx.state.limits.concurrentWaves);
    while (act && q.length > 0 && activeWaves(cx, stream) < max) {
      const wave = admitEmit(cx, act, q.shift()!.outputs);
      commands.push({ type: 'Admit', activation: act.id, wave });
      any = true;
    }
  }
  return any;
}

/** Outputs carry the labels of the inputs plus the effects performed, unless the node sanitizes. */
function taintOf(cx: Ctx, act: Act, effects: string[] = []): Taint | undefined {
  if (cx.topo.nodes.get(act.node)!.plan.node.sanitize) return undefined;
  const labels = [...new Set([...(act.inTaint?.labels ?? []), ...effects])].sort();
  return labels.length === 0 ? undefined : { labels, path: [...(act.inTaint?.path ?? []), act.node] };
}

const blocked = (act: Act): ErrorInfo => errorOf('taint-blocked', `Node ${act.node} takes tainted input and was not approved.`);

/** A sink with tainted input waits for approval, or fails when nobody can answer. */
function gate(cx: Ctx, act: Act, sink: string, taint: Taint): void {
  if (cx.state.limits.interactive) {
    act.status = 'suspended';
    act.taintGate = true;
    cx.events.push({ type: 'NodeSuspended', activation: act.id, kind: 'taint', prompt: { kind: 'taint', sink, path: [...taint.path, act.node] } });
    return;
  }
  const error = blocked(act);
  cx.events.push({ type: 'NodeFailed', activation: act.id, error });
  settle(cx, act, 'failed', undefined, error);
}

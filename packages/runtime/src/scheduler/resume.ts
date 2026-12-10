// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Command, ErrorInfo, Json, RunEvent } from '../events/index.js';
import type { Plan } from '../plan/index.js';
import { findAct } from './subflow.js';
import { readiness } from './ready.js';
import { initState, type RunState } from './state.js';
import { step, type StepResult } from './step.js';
import type { Limits } from './limits.js';
import { topologyOf } from './topology.js';

/** Events the driver supplies; everything else in a log is reducer-authored and is rebuilt by folding. */
const DRIVER_EVENTS: ReadonlySet<string> = new Set(['RunStarted', 'NodeCompleted', 'NodeFailed', 'NodeEmitted', 'NodeSuspended', 'NodeResumed', 'TimerFired', 'CancelRequested', 'NodeCanceled', 'CacheHit', 'CacheMiss']);

/** Folds a log into state by replaying its driver events through the reducer. Commands are dropped. */
export function fold(plan: Plan, log: readonly RunEvent[], limits: Partial<Limits> = {}): RunState {
  let state = initState(plan, limits);
  for (const ev of log) if (DRIVER_EVENTS.has(ev.type)) state = step(plan, state, ev).state;
  return state;
}

export interface ResumeInput {
  activation: string;
  /** What the answer turns into on the node's output ports (the driver validates it first). */
  outputs: { [port: string]: Json | undefined };
  answer?: Json;
  by?: string;
}

export type ResumeResult = ({ ok: true; resumed: RunEvent } & StepResult) | { ok: false; error: ErrorInfo };

/** Resumes a suspended run: checks the plan, folds the log, applies the answer and continues. */
export function resume(plan: Plan, log: readonly RunEvent[], input: ResumeInput, expectedHash = plan.hash, limits: Partial<Limits> = {}): ResumeResult {
  if (expectedHash !== plan.hash) return { ok: false, error: { slug: 'plan-mismatch', code: 'IF4201', message: 'The flow changed since the run started.' } };
  const state = fold(plan, log, limits);
  if (findAct(state, input.activation)?.status !== 'suspended') {
    return { ok: false, error: { slug: 'not-awaiting', code: 'IF4302', message: `Activation ${input.activation} is not awaiting an answer.` } };
  }
  const resumed: RunEvent = { type: 'NodeResumed', activation: input.activation, outputs: input.outputs, ...(input.answer === undefined ? {} : { answer: input.answer }), ...(input.by === undefined ? {} : { by: input.by }) };
  return { ok: true, resumed, ...step(plan, state, resumed) };
}

/** Invokes for activations that were running when the log ended (a crash): same attempt, same inputs. */
export function reinvoke(plan: Plan, state: RunState, prefix = '', nodePath = ''): Command[] {
  const topo = topologyOf(plan);
  const out: Command[] = [];
  const lift = (id: string): string => (prefix ? `${prefix}/${id}` : id);
  const liftNode = (id: string): string => (nodePath ? `${nodePath}/${id}` : id);
  for (const act of Object.values(state.acts)) {
    if (act.status !== 'running') continue;
    if (act.child) { out.push(...reinvoke(topo.nodes.get(act.node)!.plan.child!.plan, act.child.state, lift(act.child.prefix), liftNode(act.node))); continue; }
    const r = readiness(topo, state, act);
    if (r === 'wait' || r === 'skip') continue;
    out.push({ type: 'Invoke', activation: { id: lift(act.id), node: liftNode(act.node), wave: act.wave, iteration: act.iteration }, inputs: r.inputs });
  }
  return out;
}

/** The inputs a top-level activation was dispatched with, rebuilt from state; undefined for nested or unready ones. */
export function inputsOf(plan: Plan, state: RunState, id: string): { [port: string]: Json | Json[] | undefined } | undefined {
  const act = state.acts[id];
  if (!act) return undefined;
  const r = readiness(topologyOf(plan), state, act);
  return r === 'wait' || r === 'skip' ? undefined : r.inputs;
}

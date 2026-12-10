// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Command, Json, RunEvent } from '../events/index.js';
import { INPUT_NODE, OUTPUT_NODE } from '../plan/index.js';
import { errorOf, settle, type Ctx } from './settle.js';
import { initState, type Act, type RunState } from './state.js';
import { step } from './step.js';

const internal = (id: string): boolean => id.startsWith(`${INPUT_NODE}@`) || id.startsWith(`${OUTPUT_NODE}@`);
const lift = (prefix: string, id: string): string => `${prefix}/${id}`;

/** The activation with this (possibly nested) id, looking inside child runs. */
export function findAct(state: RunState, id: string): Act | undefined {
  const own = state.acts[id];
  if (own) return own;
  const parent = Object.values(state.acts).find((a) => a.child && id.startsWith(`${a.child.prefix}/`));
  return parent ? findAct(parent.child!.state, id.slice(parent.child!.prefix.length + 1)) : undefined;
}

/** Starts the child run of a subflow activation that just became ready. */
export function startChild(cx: Ctx, act: Act, inputs: { [port: string]: Json | Json[] | undefined }, commands: Command[]): void {
  const plan = cx.topo.nodes.get(act.node)!.plan.child!.plan;
  act.child = { state: initState(plan, cx.state.limits), prefix: act.id, inputs: inputs as { [port: string]: Json | undefined } };
  pump(cx, act, { type: 'RunStarted' }, commands);
}

/** Routes an event addressed to a child activation (its id holds a `/`) into the owning child run. True when it was one. */
export function route(cx: Ctx, ev: RunEvent, commands: Command[]): boolean {
  const id = 'activation' in ev ? ev.activation : undefined;
  if (!id?.includes('/')) return false;
  const act = Object.values(cx.state.acts).find((a) => a.child && id.startsWith(`${a.child.prefix}/`));
  if (!act || !['running', 'canceling', 'suspended', 'new'].includes(cx.state.status)) return true;
  const waking = act.status === 'suspended' && (ev.type === 'NodeResumed' || ev.type === 'TimerFired');
  if (act.status !== 'running' && !waking) return true;
  if (waking) {
    act.status = 'running';
    cx.state.running++;
    if (cx.state.status === 'suspended') cx.state.status = 'running';
  }
  pump(cx, act, { ...ev, activation: id.slice(act.child!.prefix.length + 1) } as RunEvent, commands);
  return true;
}

/** Feeds one event to the child reducer; its events and outward commands are lifted into the parent's. */
export function pump(cx: Ctx, act: Act, first: RunEvent, commands: Command[]): void {
  const c = act.child!;
  const plan = cx.topo.nodes.get(act.node)!.plan.child!.plan;
  const queue: RunEvent[] = [first];
  while (queue.length > 0) {
    const r = step(plan, c.state, queue.shift()!);
    c.state = r.state;
    for (const e of r.events) {
      if (e.type === 'RunFinished' || ('activation' in e && internal(e.activation))) continue;
      cx.events.push('activation' in e ? { ...e, activation: lift(c.prefix, e.activation), parent: act.id } : { ...e, parent: act.id });
    }
    for (const cmd of r.commands) {
      if (cmd.type === 'Finish') finishChild(cx, act, cmd);
      else if (cmd.type === 'Invoke' && internal(cmd.activation.id)) {
        if (cmd.activation.node === INPUT_NODE) queue.push({ type: 'NodeCompleted', activation: cmd.activation.id, outputs: c.inputs });
        else {
          c.result = cmd.inputs as { [port: string]: Json | undefined };
          queue.push({ type: 'NodeCompleted', activation: cmd.activation.id, outputs: {} });
        }
      } else commands.push(liftCommand(c.prefix, act.node, cmd));
    }
  }
}

/** Ids take the parent activation as prefix; `node` takes the node path (`s/inner`). */
function liftCommand(prefix: string, nodePath: string, cmd: Command): Command {
  switch (cmd.type) {
    case 'Invoke': return { ...cmd, activation: { ...cmd.activation, id: lift(prefix, cmd.activation.id), node: lift(nodePath, cmd.activation.node) } };
    case 'Admit': case 'Cancel': case 'Sleep': return { ...cmd, activation: lift(prefix, cmd.activation) };
    default: return cmd;
  }
}

/** The child run ended: the subflow activation completes, fails with subflow-failed, suspends or is canceled. */
function finishChild(cx: Ctx, act: Act, fin: Extract<Command, { type: 'Finish' }>): void {
  const c = act.child!;
  const wasRunning = act.status === 'running';
  if (cx.state.status === 'canceling') {
    if (wasRunning) cx.state.running--;
    act.status = 'canceled';
    cx.events.push({ type: 'NodeCanceled', activation: act.id, forced: false });
    return;
  }
  if (wasRunning) cx.state.running--;
  if (fin.status === 'succeeded') {
    cx.events.push({ type: 'NodeCompleted', activation: act.id, outputs: c.result ?? {} });
    settle(cx, act, 'completed', c.result ?? {});
  } else if (fin.status === 'failed') {
    const e = fin.error;
    const error = errorOf('subflow-failed', `Subflow ${act.node} failed at ${e?.node ?? 'unknown'}: ${e?.message ?? ''}`, { node: e?.node ?? '', code: e?.slug ?? '', message: e?.message ?? '' });
    cx.events.push({ type: 'NodeFailed', activation: act.id, error });
    settle(cx, act, 'failed', undefined, error);
  } else if (fin.status === 'suspended') {
    act.status = 'suspended';
    c.awaiting = (fin.awaiting ?? []).map((id) => lift(c.prefix, id));
  } else act.status = 'canceled';
}

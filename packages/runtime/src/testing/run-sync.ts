// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Command, ErrorInfo, Json, RunEvent } from '../events/index.js';
import { hashJson, nodeAt, nodePathOf, type Plan } from '../plan/index.js';
import { findAct, initState, resume, step, type Limits, type RunState } from '../scheduler/index.js';
import { BEHAVIORS, EFFECT_LABELS, FixtureError, streamPlan } from './fixture-nodes.js';

export interface SyncRun {
  state: RunState;
  /** Activations in start order: `id status`. */
  order: string[];
  events: RunEvent[];
  finish?: Extract<Command, { type: 'Finish' }>;
  /** Delays of each Sleep, in order (virtual clock: answered at once). */
  retryDelaysMs: number[];
  /** Attempts per activation. */
  attempts: { [id: string]: number };
  /** Outcome of the first run when answers were fed afterwards; `finish` is then the last one. */
  firstFinish?: Extract<Command, { type: 'Finish' }>;
  /** Times each node really ran (cache hits excluded). */
  executions: { [node: string]: number };
  /** Activations answered from the cache. */
  cached: string[];
  /** Set when a resume was refused. */
  resumeError?: ErrorInfo;
}

export interface SyncOptions {
  limits?: Partial<Limits>;
  /** Answers fed in order once the run suspends. `answer` becomes the node's output. */
  resume?: Array<{ activation: string; answer?: Json; by?: string }>;
  /** Virtual time that passes while the run is suspended. */
  advanceMsAfterSuspend?: number;
  /** Cancel once this event is logged: `<activation> started` or `<activation> retried` or `<activation> emitted`. */
  cancelAfter?: string;
  /** Cancel the run as soon as it suspends. */
  cancelAfterSuspend?: boolean;
  /** Default true; false makes tainted sinks fail instead of prompting. */
  interactive?: boolean;
  /** Result cache shared across runs; each entry keeps the hash its outputs had when stored. */
  cache?: Map<string, { outputs: { [port: string]: Json | undefined }; hash: string; effects: string[] }>;
}

/** Minimal sequential driver for reducer tests: runs fixture behaviors in the order Invoke commands arrive. */
export function runSync(plan: Plan, options: SyncOptions | Partial<Limits> = {}): SyncRun {
  const opts: SyncOptions = 'limits' in options || 'resume' in options || 'advanceMsAfterSuspend' in options || 'cancelAfter' in options || 'cancelAfterSuspend' in options || 'interactive' in options || 'cache' in options ? (options as SyncOptions) : { limits: options as Partial<Limits> };
  let state = initState(plan, { ...opts.limits, ...(opts.interactive === undefined ? {} : { interactive: opts.interactive }) });
  const log: RunEvent[] = [];
  const started: string[] = [];
  let finish: SyncRun['finish'];
  let firstFinish: SyncRun['finish'];
  let resumeError: ErrorInfo | undefined;
  const retryDelaysMs: number[] = [];
  /** Deadlines of suspended activations, in virtual ms since the run began. */
  const deadlines = new Map<string, number>();
  let now = 0;
  const queue: Command[] = [];
  /** Stream invocations: remaining emits, resumed when the driver sees Admit. */
  const streams = new Map<string, { emits: Array<Record<string, never>>; final: Record<string, never>; failAfter?: number; sent: number }>();
  let cancelNow = false;
  const executions: { [node: string]: number } = {};
  const cached: string[] = [];
  const absorb = (r: { state: RunState; events: RunEvent[]; commands: Command[] }): void => {
    state = r.state;
    for (const e of r.events) {
      if (opts.cancelAfter && state.status !== 'canceling' && ((e.type === 'NodeStarted' && `${e.activation} started` === opts.cancelAfter) || (e.type === 'NodeRetried' && `${e.activation} retried` === opts.cancelAfter))) cancelNow = true;
      log.push(e); if ((e.type === 'NodeStarted' && e.attempt === 1) || e.type === 'NodeSkipped' || (e.type === 'NodeFailed' && !e.supersedes)) started.push(e.activation); }
    queue.push(...r.commands);
  };
  const feed = (ev: RunEvent): void => {
    log.push(ev);
    if (ev.type === 'NodeEmitted' && state.status !== 'canceling' && `${ev.activation} emitted` === opts.cancelAfter) cancelNow = true; absorb(step(plan, state, ev)); };
  /** Sends the next emit, or the final return once all emits were admitted. */
  const pump = (id: string): void => {
    const s = streams.get(id);
    if (!s) return;
    if (s.failAfter !== undefined && s.sent >= s.failAfter) {
      streams.delete(id);
      feed({ type: 'NodeFailed', activation: id, error: { slug: 'node-error', code: 'IF2001', message: 'stream failed' } });
    } else if (s.sent < s.emits.length) feed({ type: 'NodeEmitted', activation: id, outputs: s.emits[s.sent++]! });
    else { streams.delete(id); feed({ type: 'NodeCompleted', activation: id, outputs: s.final }); }
  };
  const suspend = (id: string, node: Plan['nodes'][number], owner: Plan, input: Json | undefined): void => {
    const approve = node.type === 't.approve';
    const sec = node.config.timeoutSec;
    const hasEdge = owner.edges.some((e) => e.from.node === node.id && e.from.port === 'timeout');
    feed({
      type: 'NodeSuspended', activation: id, kind: approve ? 'approve' : 'ask',
      ...(approve ? { prompt: { title: node.config.title ?? null } } : {}),
      ...(approve && typeof sec === 'number' ? { timeout: { ms: sec * 1000, ...(hasEdge ? { outputs: { timeout: input } } : {}) } } : {}),
    });
  };
  const drain = (): void => {
    while (queue.length > 0 || cancelNow) {
      if (cancelNow) { cancelNow = false; feed({ type: 'CancelRequested', reason: 'user' }); continue; }
      const cmd = queue.shift()!;
      if (cmd.type === 'Cancel') {
        const n = nodeAt(plan, nodePathOf(cmd.activation))!.node;
        feed({ type: 'NodeCanceled', activation: cmd.activation, forced: n.config.ignoreSignal === true });
        continue;
      }
      if (state.status === 'canceling' && cmd.type !== 'Finish') continue;
      if (cmd.type === 'Finish') { finish = cmd; firstFinish ??= cmd; continue; }
      if (cmd.type === 'Admit') { pump(cmd.activation); continue; }
      if (cmd.type === 'Sleep') {
        if (findAct(state, cmd.activation)?.status === 'suspended') deadlines.set(cmd.activation, now + cmd.ms);
        else { retryDelaysMs.push(cmd.ms); feed({ type: 'TimerFired', activation: cmd.activation }); }
        continue;
      }
      if (cmd.type !== 'Invoke') continue;
      const { node, plan: owner } = nodeAt(plan, cmd.activation.node)!;
      const effects = EFFECT_LABELS[node.type] ?? [];
      const store = (outputs: { [port: string]: Json | undefined }): void => { if (cmd.cache && opts.cache) opts.cache.set(cmd.cache.key, { outputs, hash: hashJson(outputs), effects }); };
      if (cmd.cache) {
        const hit = opts.cache?.get(cmd.cache.key);
        if (hit && hashJson(hit.outputs) === hit.hash) {
          cached.push(cmd.activation.id);
          started.push(cmd.activation.id);
          feed({ type: 'CacheHit', activation: cmd.activation.id, key: cmd.cache.key });
          feed({ type: 'NodeCompleted', activation: cmd.activation.id, outputs: hit.outputs, effects: hit.effects });
          continue;
        }
        feed({ type: 'CacheMiss', activation: cmd.activation.id });
      }
      executions[node.id] = (executions[node.id] ?? 0) + 1;
      if (node.stream) {
        streams.set(cmd.activation.id, { ...streamPlan(node.config), sent: 0 } as never);
        pump(cmd.activation.id);
        continue;
      }
      if (node.type === 't.ask' || node.type === 't.approve') { suspend(cmd.activation.id, node, owner, cmd.inputs.in as Json | undefined); continue; }
      const attempt = findAct(state, cmd.activation.id)!.attempt ?? 1;
      if (node.type === 't.hang') {
        // Virtual clock: a hung attempt times out at once when the node has a timeout.
        const done = typeof node.config.completeOnAttempt === 'number' && attempt >= node.config.completeOnAttempt;
        if (done) feed({ type: 'NodeCompleted', activation: cmd.activation.id, outputs: { out: 1 } });
        else if (node.node.timeoutMs !== undefined) feed({ type: 'NodeFailed', activation: cmd.activation.id, error: { slug: 'timeout', code: 'IF3005', message: 'Node timed out.' } });
        continue;
      }
      try {
        if (node.type === 't.failn' && attempt <= Number(node.config.times)) throw new FixtureError(String(node.config.code), 'failed');
        if (node.type === 't.failn') { feed({ type: 'NodeCompleted', activation: cmd.activation.id, outputs: { out: 1 } }); continue; }
        const outputs = BEHAVIORS[node.type.slice(2)]!(cmd.inputs, node.config);
        feed({ type: 'NodeCompleted', activation: cmd.activation.id, outputs, ...(effects.length > 0 ? { effects } : {}) });
        store(outputs);
      } catch (err) {
        const e = err as Error & { code?: string };
        const error: ErrorInfo = { slug: err instanceof FixtureError ? e.code! : 'node-error', code: 'IF2001', message: e.message };
        feed({ type: 'NodeFailed', activation: cmd.activation.id, error });
      }
    }
  };
  feed({ type: 'RunStarted' });
  drain();
  if (finish?.status === 'suspended' && opts.cancelAfterSuspend) { cancelNow = true; finish = undefined; drain(); }
  if (finish?.status === 'suspended' && opts.advanceMsAfterSuspend !== undefined) {
    now += opts.advanceMsAfterSuspend;
    for (const [id, at] of [...deadlines].sort((a, b) => a[1] - b[1])) {
      if (at > now) continue;
      deadlines.delete(id);
      feed({ type: 'TimerFired', activation: id });
      drain();
    }
  }
  for (const input of opts.resume ?? []) {
    if (state.status === 'canceled') { const r = resume(plan, log, { activation: input.activation, outputs: {} }); if (!r.ok) resumeError = r.error; break; }
    if (finish?.status !== 'suspended') break;
    const node = nodeAt(plan, nodePathOf(input.activation))?.node;
    const answer = input.answer;
    const outputs: { [port: string]: Json | undefined } = node?.type === 't.approve' ? { [answer === 'approve' ? 'approved' : 'rejected']: approveValue(plan, state, input.activation) } : { out: answer };
    if (node?.type === 't.approve' && answer !== 'approve' && answer !== 'reject') { resumeError = { slug: 'answer-rejected', code: 'IF4301', message: 'The answer must be approve or reject.' }; break; }
    const r = resume(plan, log, { activation: input.activation, outputs, ...(answer === undefined ? {} : { answer }), ...(input.by === undefined ? {} : { by: input.by }) }, plan.hash, { ...opts.limits, ...(opts.interactive === undefined ? {} : { interactive: opts.interactive }) });
    if (!r.ok) { resumeError = r.error; break; }
    log.push(r.resumed);
    finish = undefined;
    absorb(r);
    drain();
  }
  return { state, executions, cached, retryDelaysMs, attempts: Object.fromEntries(Object.values(state.acts).map((a) => [a.id, a.attempt ?? 1])), order: started.map((id) => `${id} ${findAct(state, id)!.status}`), events: log, finish, ...(firstFinish ? { firstFinish } : {}), ...(resumeError ? { resumeError } : {}) };
}

/** The value an approve node passes on: its `in` input, read from the deliveries that fed it. */
function approveValue(plan: Plan, state: RunState, activation: string): Json {
  const node = activation.split('@')[0]!;
  const edge = plan.edges.find((e) => e.to.node === node && e.to.port === 'in');
  if (!edge) return null;
  return state.outputs[`${edge.from.node}.${edge.from.port}`] ?? null;
}

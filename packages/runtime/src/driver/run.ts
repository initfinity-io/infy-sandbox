// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Command, ErrorInfo, Json, RunEvent } from '../events/index.js';
import { memoryBlobs, stateTable } from '../state/index.js';
import { buildTrace } from '../trace/index.js';
import { INPUT_NODE, hashJson, nodeAt, nodePathOf, type Plan } from '../plan/index.js';
import { SLUG_CODES, fold, findAct, initState, inputsOf, reinvoke, step, type RunState } from '../scheduler/index.js';

import { checkApproval } from '../caps/index.js';
import { createProgress } from './progress.js';
import type { BlobRef } from '../state/index.js';
import { jsonBytes, normalizeOutputs } from './boundary.js';
import { createEffects, Divergence, labelsOf, seeded, type Recorded } from './effects.js';
import type { Logged, Outcome, RunHandle, RunOptions, RunResult, Host } from './types.js';

interface Live {
  abort: AbortController;
  inputs: { [port: string]: Json | Json[] | undefined };
  /** Cancel was requested; the result no longer counts. */
  canceling: boolean;
  settled: boolean;
  waiters: Array<() => void>;
  handlers: Array<{ kind: string; done: Promise<void>; logged: boolean }>;
  expire?: () => void;
}

const err = (slug: string, message: string, code = SLUG_CODES[slug] ?? 'IF2001'): ErrorInfo => ({ slug, code, message });

/** Starts a run: feeds the reducer, executes its Invoke commands on the host, keeps timers and the log. */
/** The prompt a person sees: credential handles and known secret values removed, with a hash of what remains. */
function promptOf(kind: string, data: Json, secrets: readonly string[]): Json {
  const clean = (v: Json): Json => {
    if (typeof v === 'string') return secrets.reduce((t, x) => (x ? t.split(x).join('[redacted]') : t), v.replace(/\$\{secret:[^}]*\}/g, '[redacted]'));
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x as Json)]));
    return v;
  };
  const body = { kind, ...(clean(data) as { [k: string]: Json }) };
  return { ...body, promptHash: hashJson(body) };
}

export function startRun(plan: Plan, host: Host, opts: RunOptions = {}): RunHandle {
  const runId = host.runId ?? 'run';
  const clock = host.clock;
  const graceMs = opts.graceMs ?? 5000;
  const log: Logged[] = [...(opts.log ?? [])];
  let seq = log.length;
  const startedWith = (opts.log ?? []).find((e) => e.type === 'RunStarted');
  const mismatch = startedWith?.type === 'RunStarted' && startedWith.planHash !== undefined && startedWith.planHash !== plan.hash;
  let state: RunState = opts.log && !mismatch ? fold(plan, opts.log, opts.limits) : initState(plan, opts.limits);
  const lifetime = new AbortController();
  const live = new Map<string, Live>();
  const table = stateTable(log);
  const blobs = host.blobs ?? memoryBlobs(opts.limits?.blobBytes);
  const seen: { [activation: string]: { [port: string]: Json | Json[] | undefined } } = {};
  const pending: RunEvent[] = [];
  const previews: { [activation: string]: BlobRef[] } = {};
  /** How many logged events outside previews mention each blob; an evicted preview is freed only at zero. */
  const refs = new Map<string, number>();
  const BLOB = /"\$blob":"([^"]+)"/g;
  const countRefs = (ev: RunEvent): void => {
    if (ev.type === 'NodePreview' || ev.type === 'NodeProgress' || ev.type === 'LogWritten' || ev.type === 'RunStarted') return;
    for (const m of JSON.stringify(ev).matchAll(BLOB)) refs.set(m[1]!, (refs.get(m[1]!) ?? 0) + 1);
  };
  log.forEach(countRefs);
  /** An evicted preview is freed unless a logged output, state value or effect references it, or another kept preview is the same blob. */
  const evict = (activation: string, b: BlobRef): void => {
    if (!refs.get(b.$blob) && !(previews[activation] ?? []).some((k) => k.$blob === b.$blob)) blobs.release?.(b);
  };
  /** An answer the resume refused, kept even when the run had already ended (a timer won). */
  let refusal: RunResult['error'];
  let busy = false;
  let finished = false;
  let resolveDone!: (r: RunResult) => void;
  const done = new Promise<RunResult>((r) => (resolveDone = r));
  const started = log.find((e) => e.type === 'RunStarted');
  // A fresh run draws its own seed (written to RunStarted, so a replay repeats it). A fixed default would give every run the same random numbers and UUIDs.
  const seed = opts.seed ?? (started?.type === 'RunStarted' ? started.seed : undefined) ?? globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!;
  const random = seeded(seed);
  /** Non-blob output bytes completed activations hold; rebuilt from the log on resume. */
  let held = log.reduce((n, e) => (e.type === 'NodeCompleted' ? n + jsonBytes(e.outputs) : n), 0);

  const append = (ev: RunEvent): void => {
    const l = { ...ev, seq: seq++, runId, at: clock.now() } as Logged;
    log.push(l);
    countRefs(ev);
    opts.onEvent?.(l);
  };
  const finish = (status: RunResult['status'], error?: RunResult['error'], awaiting?: string[]): void => {
    if (finished) return;
    finished = true;
    lifetime.abort();
    resolveDone({ status, state, events: log, previews, diagnostics: log.flatMap((e) => (e.type === 'OutputTruncated' ? [{ code: 'IF3007', severity: 'warning' as const, location: `${nodePathOf(e.activation)}.${e.port}`, message: `The output ${nodePathOf(e.activation)}.${e.port} was ${e.bytes} bytes and was replaced by a truncation marker.` }] : [])), trace: buildTrace(plan, log, { inputs: seen, ...(opts.secrets ? { secrets: opts.secrets } : {}) }), ...(error ? { error } : {}), ...(awaiting ? { awaiting } : {}) });
  };

  function feed(ev: RunEvent): void {
    pending.push(ev);
    if (busy) return;
    busy = true;
    try {
      while (pending.length > 0) {
        const e = pending.shift()!;
        append(e);
        const r = step(plan, state, e, { consume: true, ...(opts.injectFault ? { fault: opts.injectFault } : {}) });
        state = r.state;
        r.events.forEach(append);
        r.commands.forEach(dispatch);
      }
    } finally { busy = false; }
  }

  function dispatch(cmd: Command): void {
    switch (cmd.type) {
      case 'Invoke': void launch(cmd); return;
      case 'Admit': live.get(cmd.activation)?.waiters.shift()?.(); return;
      case 'Sleep': void clock.sleep(cmd.ms, lifetime.signal).then((ok) => { if (ok) feed({ type: 'TimerFired', activation: cmd.activation }); }); return;
      case 'Cancel': cancelActivation(cmd.activation); return;
      case 'Finish': finish(cmd.status, cmd.error, cmd.awaiting); return;
    }
  }

  /** Signals the node, then force-stops it when it ignores the signal past the grace period. */
  function cancelActivation(id: string): void {
    const l = live.get(id);
    if (!l || l.settled) return;
    l.canceling = true;
    l.abort.abort();
    void clock.sleep(graceMs, lifetime.signal).then((ok) => {
      if (!ok || l.settled) return;
      l.settled = true;
      l.expire?.();
      feed({ type: 'NodeCanceled', activation: id, forced: true });
    });
  }

  async function launch(cmd: Extract<Command, { type: 'Invoke' }>): Promise<void> {
    seen[cmd.activation.id] = cmd.inputs;
    const id = cmd.activation.id;
    if (cmd.activation.node === INPUT_NODE) {
      // The run's own inputs, from the log so a resumed run sees the same values.
      const logged = log.find((e) => e.type === 'RunStarted');
      feed({ type: 'NodeCompleted', activation: id, outputs: (logged?.type === 'RunStarted' ? logged.inputs : undefined) ?? opts.inputs ?? {} });
      return;
    }
    const found = nodeAt(plan, cmd.activation.node);
    if (!found) return;
    if (cmd.cache) {
      const hit = opts.noCache ? undefined : await host.cache?.get(cmd.cache.key);
      if (hit && hashJson(hit.outputs) === hit.hash) {
        feed({ type: 'CacheHit', activation: id, key: cmd.cache.key });
        feed({ type: 'NodeCompleted', activation: id, outputs: hit.outputs, effects: hit.effects });
        return;
      }
      feed({ type: 'CacheMiss', activation: id });
    }
    const attempt = findAct(state, id)?.attempt ?? 1;
    const entry: Live = { abort: new AbortController(), inputs: cmd.inputs, canceling: false, settled: false, waiters: [], handlers: [] };
    live.set(id, entry);
    lifetime.signal.addEventListener('abort', () => entry.abort.abort(), { once: true });
    const onCancel = (kind: string, fn: () => Promise<void> | void): void => {
      const h = { kind, logged: false, done: Promise.resolve() };
      entry.handlers.push(h);
      const run = (): void => {
        h.done = Promise.resolve().then(fn).then(() => ({ ok: true as const }), (e: unknown) => ({ ok: false as const, detail: e instanceof Error ? e.message : String(e) })).then((r) => {
          if (h.logged) return;
          h.logged = true;
          append({ type: 'CancelDelivered', activation: id, kind, ok: r.ok, ...(r.ok ? {} : { detail: r.detail }) });
        });
      };
      if (entry.abort.signal.aborted) run(); else entry.abort.signal.addEventListener('abort', run, { once: true });
    };
    /** Handlers still running when the grace period ends are logged as expired. */
    const expire = (): void => entry.handlers.forEach((h) => { if (!h.logged) { h.logged = true; append({ type: 'CancelDelivered', activation: id, kind: h.kind, ok: false, detail: 'grace-expired' }); } });
    entry.expire = expire;
    const recorded = log.filter((e): e is Logged & Extract<RunEvent, { type: 'EffectRecorded' }> => e.type === 'EffectRecorded' && e.activation === id && e.attempt === attempt) as unknown as Recorded[];
    const effects = createEffects(recorded, (r) => feedEffect(id, attempt, r), clock, random, opts.reexecute);
    const timeout = new AbortController();
    const inLabels = findAct(state, id)?.inTaint?.labels ?? [];
    const read = new Set<string>();
    const scoped = (scope: string) => ({
      get(key: string): Json | undefined { const e = table.get(scope, key); e?.labels.forEach((l) => read.add(l)); return e?.value; },
      set(key: string, value: Json): void {
        const labels = [...new Set([...inLabels, ...read, ...labelsOf(effects.kinds())])].sort();
        table.set(scope, key, { value, labels });
        append({ type: 'StateWritten', activation: id, scope, key, value, ...(labels.length > 0 ? { labels } : {}) });
      },
    });
    const prog = createProgress(clock, lifetime.signal, append, id, previews, (b) => evict(id, b));
    const state_ = { ...scoped(''), node: scoped(cmd.activation.node) };
    const work: Promise<Outcome | { thrown: unknown }> = host.execute({
      activation: cmd.activation, node: found.node, attempt, inputs: cmd.inputs, signal: entry.abort.signal, effects, state: state_, blob: blobs, progress: prog.progress, preview: prog.preview, log: prog.log, onCancel,
      emit: (outputs) => new Promise<void>((resolve) => { entry.waiters.push(resolve); feed({ type: 'NodeEmitted', activation: id, outputs }); }),
    }).catch((thrown: unknown) => ({ thrown }));
    const ms = found.node.node.timeoutMs;
    const timer = ms === undefined ? new Promise<never>(() => undefined) : clock.sleep(ms, timeout.signal).then((ok) => (ok ? ('timeout' as const) : new Promise<never>(() => undefined)));
    let result = await Promise.race([work, timer]);
    timeout.abort();
    prog.flush();
    if (entry.settled) return;
    entry.settled = true;
    if (entry.canceling) {
      await Promise.race([Promise.all(entry.handlers.map((h) => h.done)), clock.sleep(graceMs, lifetime.signal)]);
      expire();
      return feed({ type: 'NodeCanceled', activation: id, forced: false });
    }
    if (result === 'timeout') {
      entry.abort.abort();
      return feed({ type: 'NodeFailed', activation: id, error: err('timeout', 'The node ran past its time limit.') });
    }
    if ('thrown' in result) {
      const t = result.thrown;
      // A NodeError carries its stable slug as `code`; host refusals carry `slug`.
      const named = (t as { slug?: unknown; code?: unknown } | undefined);
      const slug = t instanceof Divergence ? 'replay-divergence' : typeof named?.slug === 'string' ? named.slug : typeof named?.code === 'string' && !/^IF\d/.test(named.code) ? named.code : 'node-error';
      const retryable = (t as { retryable?: boolean } | undefined)?.retryable === true;
      const grant = typeof (t as { grant?: unknown } | undefined)?.grant === 'string' ? (t as { grant: string }).grant : undefined;
      return feed({ type: 'NodeFailed', activation: id, error: { ...err(slug, t instanceof Error ? t.message : String(t)), ...(retryable ? { retryable } : {}), ...(grant ? { data: { grant } } : {}) } });
    }
    if (result.kind === 'completed') {
      try { result = { kind: 'completed', outputs: normalizeOutputs(result.outputs) }; } catch (e) {
        return feed({ type: 'NodeFailed', activation: id, error: err('non-serializable-output', e instanceof Error ? e.message : String(e)) });
      }
      // Output size limits: oversize ports become markers, and the run's held bytes are capped.
      const kept: { [port: string]: Json | undefined } = {};
      for (const [port, v] of Object.entries(result.outputs)) {
        const bytes = jsonBytes(v);
        if (bytes > state.limits.portBytes && !(v && typeof v === 'object' && '$blob' in v)) {
          append({ type: 'OutputTruncated', activation: id, port, bytes });
          kept[port] = { _truncated: true, bytes };
        } else kept[port] = v;
      }
      held += jsonBytes(kept);
      if (held > state.limits.runBytes) return feed({ type: 'NodeFailed', activation: id, error: err('output-limit', `The run holds more than ${state.limits.runBytes} bytes of output.`) });
      result = { kind: 'completed', outputs: kept };
    }
    if (result.kind === 'failed') return feed({ type: 'NodeFailed', activation: id, error: { ...result.error, code: result.error.code ?? SLUG_CODES[result.error.slug] ?? 'IF2001' } });
    if (result.kind === 'suspended') {
      const { prompt, ...rest } = result.suspend;
      return feed({ type: 'NodeSuspended', activation: id, ...rest, ...(prompt !== undefined && (rest.kind === 'approve' || rest.kind === 'ask') ? { prompt: promptOf(rest.kind, prompt, opts.secrets ?? []) } : prompt !== undefined ? { prompt } : {}) });
    }
    const kinds = effects.kinds();
    const labels = [...new Set([...labelsOf(kinds), ...read])].sort();
    feed({ type: 'NodeCompleted', activation: id, outputs: result.outputs, ...(labels.length > 0 ? { effects: labels } : {}) });
    if (cmd.cache && host.cache && !opts.noCache) await host.cache.set(cmd.cache.key, { outputs: result.outputs, hash: hashJson(result.outputs), effects: labelsOf(kinds) }, cmd.cache.ttlSec);
  }

  /** Effects of a replayed attempt are already in the log and are not recorded twice. */
  function feedEffect(activation: string, attempt: number, r: Recorded): void {
    append({ type: 'EffectRecorded', activation, attempt, index: r.index, kind: r.kind, ...(r.value === undefined ? {} : { value: r.value }) });
  }

  function answer(activation: string, value: Json, by?: string): ReturnType<RunHandle['answer']> {
    const act = findAct(state, activation);
    if (act?.status !== 'suspended') return { ok: false, error: err('not-awaiting', `Activation ${activation} is not awaiting an answer.`, 'IF4302') };
    const asked = [...log].reverse().find((e): e is Logged & Extract<RunEvent, { type: 'NodeSuspended' }> => e.type === 'NodeSuspended' && e.activation === activation);
    const options = (asked?.prompt as { options?: Json[] } | undefined)?.options;
    const binary = asked?.kind === 'approve' || asked?.kind === 'taint';
    const valid = binary ? value === 'approve' || value === 'reject' : !Array.isArray(options) || options.some((o) => hashJson(o) === hashJson(value));
    if (!valid) return { ok: false, error: err('answer-rejected', 'The answer is not one of the offered options.', 'IF4301') };
    let outputs: { [port: string]: Json | undefined } = { out: value };
    if (asked?.kind === 'approve') outputs = { [value === 'approve' ? 'approved' : 'rejected']: inputsOf(plan, state, activation)?.in as Json ?? null };
    else if (asked?.kind === 'taint') outputs = {};
    feed({ type: 'NodeResumed', activation, outputs, answer: value, ...(by === undefined ? {} : { by }) });
    return { ok: true };
  }

  const cancel = (reason: 'user' | 'run-timeout' = 'user'): void => feed({ type: 'CancelRequested', reason });

  const approved = opts.approval ? checkApproval(plan, opts.approval) : undefined;
  if (approved && !approved.ok) {
    finish('failed', { ...err('permission-denied', approved.reasons.join(' ')), node: '' });
  } else if (opts.log && mismatch) {
    refusal = { slug: 'plan-mismatch', code: 'IF4201', message: 'The flow changed since the run started.', node: '' } as never;
    finish('suspended', refusal);
  } else if (opts.log) {
    const now = clock.now();
    for (const e of opts.log) {
      if (e.type === 'NodeSuspended' && e.timeout && findAct(state, e.activation)?.status === 'suspended' && e.at + e.timeout.ms <= now) feed({ type: 'TimerFired', activation: e.activation });
    }
    for (const cmd of reinvoke(plan, state)) dispatch(cmd);
    for (const [id, a] of Object.entries(state.acts)) {
      const retried = [...log].reverse().find((e) => e.type === 'NodeRetried' && e.activation === id);
      if (a.status === 'sleeping' && retried?.type === 'NodeRetried') dispatch({ type: 'Sleep', activation: id, ms: Math.max(0, retried.at + retried.delayMs - now) });
    }
    if (opts.answer) {
      const r = answer(opts.answer.activation, opts.answer.answer, opts.answer.by);
      if (!r.ok) {
        refusal = { ...r.error, node: nodePathOf(opts.answer.activation) };
        if (state.status === 'suspended') finish('suspended', refusal, Object.entries(state.acts).filter(([, a]) => a.status === 'suspended').map(([id]) => id));
        else if (state.status === 'succeeded' || state.status === 'failed' || state.status === 'canceled') finish(state.status, ([...log].reverse().find((e) => e.type === 'RunFinished') as { error?: RunResult['error'] } | undefined)?.error);
      }
    } else if (opts.cancel) cancel();
    else if (state.status === 'suspended') finish('suspended');
    else if (state.status === 'succeeded' || state.status === 'failed' || state.status === 'canceled') {
      // The log already ends the run: resuming it reports the recorded result instead of waiting forever.
      const end = [...log].reverse().find((e) => e.type === 'RunFinished');
      finish(state.status, end?.type === 'RunFinished' ? end.error : undefined);
    }
  } else {
    feed({ type: 'RunStarted', seed, planHash: plan.hash, ...(opts.inputs ? { inputs: opts.inputs } : {}) });
    if (opts.runTimeoutMs !== undefined) void clock.sleep(opts.runTimeoutMs, lifetime.signal).then((ok) => { if (ok) cancel('run-timeout'); });
  }
  return { done: done.then((r) => (refusal ? { ...r, resumeError: refusal } : r)), cancel, answer };
}

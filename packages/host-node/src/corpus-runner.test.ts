// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bless, compile, diffGolden, startRun, type Clock, type EgressTransport, type Logged, type Permissions, type Plan } from '@initfinity/runtime';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { FIXTURE_TYPES, QUICKJS_FIXTURES, fixtureImpls } from './corpus-fixtures.js';
import { createNodeHost, fileBlobs, fileRunStore, memoryCache, runFlow } from './index.js';

/** `CORPUS_BLESS=1 pnpm test` rewrites every golden.jsonl; review the diff line by line before commit. */
const BLESS = process.env.CORPUS_BLESS === '1';
const CORPUS = join(__dirname, '../../runtime/corpus');
const SUPPORTED_HOST = ['executor', 'permissions', 'clock', 'limits', 'interactive', 'cancel', 'dns', 'redirects', 'netFails', 'allowPrivate', 'runs', 'secondRunPatch', 'firstRunPatch', 'corruptCacheBetweenRuns', 'replayNetwork', 'crashAfterEvent', 'credentialsAfterResume', 'advanceMsAfterSuspend', 'cancelAfterSuspend', 'processExitsAfterSuspend', 'patchBeforeResume', 'injectFault'];
/** `expect` keys the runner asserts (or that only matter to the CLI); a case with any other key is skipped, not run with a weaker check. */
const CHECKED = ['status', 'exit', 'order', 'outputs', 'error', 'canceled', 'forced', 'awaiting', 'afterResume', 'diagnostics', 'invariant', 'executions', 'secondRun', 'attempts', 'note', 'prompt', 'promptContains', 'promptExcludes', 'retryDelaysMs', 'skipped'];
/** `invariant` keys the runner asserts. */
const INVARIANTS = ['replayWallMsUnder', 'concurrency', 'sameLog', 'deliveries', 'blobStore', 'noEventsAfterCancel', 'effects', 'replay', 'replayWithoutClock', 'credentialsResolvedOnReplay', 'replaySleeps', 'traceParent'];
/** Real milliseconds per virtual one for cases that wait (hang, timeouts, cancel grace). */
const SPEED = 100;
const PERMS: Permissions = { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: ['llm'] };

/** A clock that runs `SPEED` times faster than real time, for cases that wait on deadlines. */
const fastClock = (): Clock => { const t0 = Date.now(); return { now: () => 1_700_000_000_000 + (Date.now() - t0) * SPEED, sleep: (ms, signal) => new Promise<boolean>((resolve) => { if (signal?.aborted) return resolve(false); const t = setTimeout(() => resolve(true), ms / SPEED); signal?.addEventListener('abort', () => { clearTimeout(t); resolve(false); }, { once: true }); }) }; };

/** Fake DNS, redirects and connections for `dns` cases; `connected` records the addresses the guard dialed. */
function fakeTransport(h: Record<string, unknown>, connected: string[]): EgressTransport {
  const dns = (h.dns ?? {}) as Record<string, string | string[]>;
  const calls: Record<string, number> = {};
  const redirects = (h.redirects ?? {}) as Record<string, string>;
  return {
    resolve: async (host) => { const d = dns[host]; if (d === undefined) return []; const list = [d].flat(); const n = calls[host] = (calls[host] ?? -1) + 1; return Array.isArray(d) ? [list[Math.min(n, list.length - 1)]!] : list; },
    connect: async (url, address) => {
      connected.push(address);
      if (h.netFails) throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
      const to = redirects[url.href];
      return to ? { status: 302, headers: { location: to } } : { status: 200, body: 'recorded body' };
    },
  };
}

/** A fixed-start clock whose sleeps end at once and move time forward, so logs are stable. */
const virtualClock = (offset = 0): Clock => { let t = 1_700_000_000_000 + offset; return { now: () => t, sleep: async (ms, signal) => { if (signal?.aborted) return false; t += ms; return true; } }; };

interface Inv { replayWallMsUnder?: number; concurrency?: number[]; sameLog?: boolean; deliveries?: Record<string, number[]>; blobStore?: { count: number }; noEventsAfterCancel?: string[]; effects?: string[]; replay?: string; replayWithoutClock?: boolean; credentialsResolvedOnReplay?: number; replaySleeps?: boolean; traceParent?: Record<string, string> }
interface Case { host?: Record<string, unknown>; inputs?: unknown; resume?: Array<{ activation: string; answer?: unknown; by?: string }>; expect: { canceled?: string[]; forced?: boolean; executions?: Record<string, number>; secondRun?: { cached?: string[]; outputs?: Record<string, unknown> }; attempts?: Record<string, number>; diagnostics?: Array<Record<string, unknown>>; awaiting?: string[]; afterResume?: { slug?: string; code?: string; resumeError?: Record<string, string>; awaiting?: string[]; status?: string; outputs?: Record<string, unknown>; error?: Record<string, string> }; invariant?: Inv | string; prompt?: Record<string, unknown>; promptContains?: string[]; promptExcludes?: string[]; retryDelaysMs?: number[]; skipped?: string[]; status: string; order?: string[]; outputs?: Record<string, unknown>; error?: Record<string, string> } }
interface Flow { nodes: Array<{ type: string }> }

const cases: Array<{ id: string; dir: string; flow: Flow; c: Case }> = [];
const skipped: { [reason: string]: number } = {};
for (const area of readdirSync(CORPUS)) {
  if (!statSync(join(CORPUS, area)).isDirectory()) continue;
  for (const name of readdirSync(join(CORPUS, area))) {
    const dir = join(CORPUS, area, name);
    if (!statSync(dir).isDirectory()) continue;
    const c = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as Case;
    const flow = JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')) as Flow;
    const why = !['succeeded', 'failed', 'suspended', 'canceled', 'not-runnable'].includes(c.expect.status) ? 'status' : Object.keys(c.host ?? {}).find((k) => !SUPPORTED_HOST.includes(k) || (k === 'permissions' && Object.keys(c.host!.permissions as object).some((p) => !['code', 'exec', 'secrets', 'fs', 'env', 'net', 'credentials'].includes(p)))) ? 'host option' : c.expect.status !== 'not-runnable' && flow.nodes.some((n) => !FIXTURE_TYPES.includes(n.type)) ? 'fixture type' : Object.keys(c.expect).some((k) => !CHECKED.includes(k)) ? 'expectation' : typeof c.expect.invariant === 'object' && Object.keys(c.expect.invariant).some((k) => !INVARIANTS.includes(k)) ? 'expectation' : undefined;
    if (why === 'expectation' && process.env.LIST) console.info('EXP', area, name, JSON.stringify(Object.keys(c.expect)), JSON.stringify(c.expect.invariant)?.slice(0, 120));
    if (why && process.env.SKIPS) console.info('SKIP', why, `${area}/${name}`, c.expect.status, JSON.stringify(Object.keys(c.host ?? {})), [...new Set(flow.nodes.map((n) => n.type).filter((t) => !FIXTURE_TYPES.includes(t)))].join(','));
    if (why) skipped[why] = (skipped[why] ?? 0) + 1; else cases.push({ id: `${area}/${name}`, dir, flow, c });
  }
}

/** Corpus limit names to the runtime's. */
const LIMITS = (l: Record<string, number> = {}): Record<string, number> => Object.fromEntries(Object.entries(l).map(([k, v]) => [k === 'iterationsPerLoopEdge' ? 'loopIterations' : k, v]));

/** JSON Patch subset: add, replace, remove on object and array paths. */
function applyPatch(doc: unknown, ops: Array<{ op: string; path: string; value?: unknown }>): never {
  const out = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  for (const { op, path, value } of ops) {
    const keys = path.split('/').slice(1);
    const last = keys.pop()!;
    const parent = keys.reduce((o: any, k) => o[k], out) as any;
    if (op === 'remove') Array.isArray(parent) ? parent.splice(Number(last), 1) : delete parent[last];
    else if (Array.isArray(parent) && op === 'add') parent.splice(last === '-' ? parent.length : Number(last), 0, value);
    else parent[last] = value;
  }
  return out as never;
}

/** `node@wave.iteration status` in start order. */
function order(events: readonly Logged[], trace: Array<{ activation: string; status: string }>): string[] {
  // The corpus says `completed`; the trace vocabulary says `succeeded`.
  const status = new Map(trace.map((t) => [t.activation, t.status === 'succeeded' ? 'completed' : t.status]));
  const seen: string[] = [];
  for (const e of events) {
    const a = (e as { activation?: string }).activation;
    if (a && ['NodeStarted', 'NodeSkipped', 'NodeFailed'].includes(e.type) && !seen.includes(a)) seen.push(a);
  }
  return seen.map((a) => `${a} ${status.get(a) ?? '?'}`);
}

describe('corpus on the real host', () => {
  it('reports what it does not run', () => { console.info('corpus cases run:', cases.length, 'skipped:', JSON.stringify(skipped)); expect(cases.length).toBeGreaterThan(20); });

  for (const { id, dir, flow, c } of cases) {
    it(id, async () => {
      const base = fixtureRegistry();
      const registry = { resolve: (t: string) => { const r = base.resolve(t); return r && { ...r, executor: t.slice(2) in QUICKJS_FIXTURES ? 'quickjs' as const : 'inline' as const }; } };
      const waits = flow.nodes.some((n) => n.type === 't.hang') || c.host?.cancel !== undefined || c.host?.limits !== undefined && 'runWallMs' in (c.host.limits as object);
      const connected: string[] = [];
      const counts: { [node: string]: number } = {};
      const cache = memoryCache();
      const blobs = fileBlobs(mkdtempSync(join(tmpdir(), 'infy-blobs-')), (c.host?.limits as { blobBytes?: number } | undefined)?.blobBytes);
      const resolved: string[] = [];
      const sleeps = { n: 0 };
      const { net, credentials, ...perms } = (c.host?.permissions ?? {}) as { net?: string[]; credentials?: Record<string, string> };
      const makeHost = (creds: Record<string, string> | undefined, transport?: EgressTransport, clock?: Clock) => createNodeHost({
        llm: { complete: async (r) => { counts.llm = (counts.llm ?? 0) + 1; return { text: `echo: ${r.messages.at(-1)?.content}` }; } },
        nodes: fixtureImpls((t) => registry.resolve(t)!.manifest as never, waits ? SPEED : 1, counts),
        permissions: { ...PERMS, ...perms, ...(net ? { net: net.length ? { allow: net } : false } : {}) } as Permissions, isolation: 'none', clock: clock ?? (waits ? fastClock() : virtualClock()), cache, blobs,
        ...(creds ? { credentials: { resolve: (n: string) => { resolved.push(n); return creds[n]; }, hosts: () => ['api.example.com'] } } : {}),
        ...(transport ? { transport } : c.host?.dns ? { transport: fakeTransport(c.host, connected) } : {}), ...(c.host?.allowPrivate ? { allowPrivate: true } : {}),
      });
      const nh = makeHost(credentials);
      const compiled = compile(flow, registry, nh.info);
      if (c.expect.status === 'not-runnable') {
        expect(compiled.diagnostics.filter((d) => d.severity === 'error').length).toBeGreaterThan(0);
        for (const want of c.expect.diagnostics ?? []) { const { fixes: _f, location: _l, ...rest } = want as Record<string, unknown>; expect(compiled.diagnostics, JSON.stringify(want)).toContainEqual(expect.objectContaining(rest)); };
        return;
      }
      expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const plan = compiled.plan as Plan;
      const { runWallMs, ...rawLimits } = (c.host?.limits ?? {}) as Record<string, number>;
      const limits = { ...LIMITS(rawLimits), ...(c.host?.interactive === undefined ? {} : { interactive: c.host.interactive as boolean }) };
      const store = fileRunStore(mkdtempSync(join(tmpdir(), 'infy-corpus-')));
      const cancel = c.host?.cancel as { after?: string; graceMs?: number } | undefined;
      const fault = c.host?.injectFault as { in?: string; onEvent?: string } | undefined;
      const [faultType, faultAct] = (fault?.onEvent ?? '').split(' ');
      // The goldens were blessed with seed 1; a fresh run otherwise draws its own.
      const opts = { store, limits, seed: 1, ...(fault ? { injectFault: (e: { type: string; activation?: string }) => e.type === faultType && e.activation === faultAct } : {}), ...(runWallMs ? { runTimeoutMs: runWallMs } : {}), ...(cancel?.graceMs ? { graceMs: cancel.graceMs } : {}), ...(c.inputs ? { inputs: c.inputs } : {}) };
      let handle: { cancel(): void } | undefined;
      let canceled = false;
      const watch = (ev: Logged): void => {
        const e = ev as { type: string; activation?: string };
        const word = e.type === 'NodeStarted' ? 'started' : e.type === 'NodeRetried' ? 'retried' : e.type === 'NodeEmitted' ? 'emitted' : undefined;
        if (cancel?.after && !canceled && word && `${e.activation} ${word}` === cancel.after) { canceled = true; const fire = (): void => (handle ? handle.cancel() : void setTimeout(fire, 0)); setTimeout(fire, 0); }
      };
      const started = await runFlow(plan, nh, { ...opts, onEvent: watch } as never);
      handle = started;
      let r = await started.done;
      // A run that suspends, then is resumed later: the first leg ends suspended whatever the case finally expects.
      const advance = c.host?.advanceMsAfterSuspend as number | undefined;
      const lateLeg = (!c.resume && advance !== undefined) || c.host?.cancelAfterSuspend === true;
      if (lateLeg) {
        expect(r.status, 'first leg').toBe('suspended');
        const later = advance !== undefined ? makeHost(credentials, undefined, virtualClock(advance)) : nh;
        r = await (await runFlow(plan, later, { store, limits, resume: true, ...(c.host?.cancelAfterSuspend ? { cancel: true } : {}) } as never)).done;
      }
      if (process.env.DBG) console.info('DBG', id, r.status, r.events.map((e) => e.type).join(','), blobs.count(), JSON.stringify(r.events.filter((e) => /Failed|Completed/.test(e.type)).map((e) => [e.type, (e as any).activation])));
      if (c.host?.cancelAfterSuspend) {
        expect(r.status).toBe('canceled');
        for (const a of c.resume ?? []) expect((await (await runFlow(plan, nh, { store, limits, resume: true, answer: a as never })).done).resumeError).toMatchObject(c.expect.afterResume!.error!);
        return;
      }
      expect(r.status, JSON.stringify(r.error)).toBe(c.expect.status);
      if (c.expect.canceled) {
        const ev = r.events.filter((e) => e.type === 'NodeCanceled') as unknown as Array<{ activation: string; forced?: boolean }>;
        expect(ev.map((e) => e.activation).sort()).toEqual([...c.expect.canceled].sort());
        if (c.expect.forced !== undefined) expect(ev.some((e) => e.forced === true)).toBe(c.expect.forced);
      }
      if (c.expect.awaiting) expect(r.awaiting).toEqual(c.expect.awaiting);
      const prompt = (r.events.find((e) => e.type === 'NodeSuspended') as { prompt?: Record<string, unknown>; kind?: string } | undefined);
      if (c.expect.prompt) expect({ kind: prompt?.kind, ...prompt?.prompt }).toMatchObject(c.expect.prompt);
      for (const k of c.expect.promptContains ?? []) expect(JSON.stringify(prompt), k).toContain(k);
      for (const k of c.expect.promptExcludes ?? []) expect(JSON.stringify(prompt), k).not.toContain(k);
      if (c.resume) {
        const after2 = c.host?.credentialsAfterResume || advance !== undefined ? makeHost((c.host?.credentialsAfterResume ?? credentials) as Record<string, string> | undefined, undefined, advance === undefined ? undefined : virtualClock(advance)) : nh;
        const patched = c.host?.patchBeforeResume ? compile(applyPatch(flow, c.host.patchBeforeResume as never), registry, nh.info).plan as Plan : plan;
        for (const a of c.resume) r = await (await runFlow(patched, after2, { store, limits, resume: true, answer: a as never })).done;
        const after = c.expect.afterResume!;
        if (after.slug) expect(r.error).toMatchObject({ slug: after.slug, code: after.code });
        if (after.status) expect(r.status, JSON.stringify(r.error)).toBe(after.status);
        if (after.resumeError) expect(r.resumeError).toMatchObject(after.resumeError);
        if (after.awaiting) expect(r.awaiting).toEqual(after.awaiting);
        for (const [k, v] of Object.entries(after.outputs ?? {})) expect(r.state.outputs[k], k).toEqual(v);
        if (after.error) expect(r.error).toMatchObject(after.error);
        return;
      }
      if (c.host?.runs) {
        const patch = (c.host.secondRunPatch ?? []) as Array<{ op: string; path: string; value?: unknown }>;
        if (c.host.corruptCacheBetweenRuns) for (const e of cache.entries.values()) e.hash = 'sha256:corrupt';
        const second = patch.length ? compile(applyPatch(flow, patch), registry, nh.info) : { plan: plan, diagnostics: [] };
        expect(second.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        const before = { ...counts };
        const r2 = await (await runFlow(second.plan as Plan, nh, { store: fileRunStore(mkdtempSync(join(tmpdir(), 'infy-corpus-'))), runId: 'run2', limits, seed: 1 } as never)).done;
        const want = c.expect.secondRun;
        if (want?.cached) expect(r2.events.filter((e) => e.type === 'CacheHit').map((e) => (e as { activation: string }).activation)).toEqual(want.cached);
        for (const [k, v] of Object.entries(want?.outputs ?? {})) expect(r2.state.outputs[k], k).toEqual(v);
        if (c.expect.executions) for (const k of Object.keys(c.expect.executions)) expect(counts[k] ?? 0, `executions of ${k} across both runs`).toBe(c.expect.executions[k]);
        void before;
        return;
      }
      if (c.host?.crashAfterEvent) {
        const [type, nth] = String(c.host.crashAfterEvent).split(' ');
        let seen = 0;
        const cut = r.events.findIndex((e) => e.type === type && ++seen === Number(nth));
        const resumed = await startRun(plan, nh.forPlan(plan), { limits, log: r.events.slice(0, cut + 1) as never }).done;
        expect(resumed.status, JSON.stringify(resumed.error)).toBe(c.expect.status);
        for (const [a, n] of Object.entries(c.expect.attempts ?? {})) expect(resumed.trace.find((t) => t.activation === a)?.attempts).toBe(n);
        return;
      }
      if (c.host?.replayNetwork === false) {
        const offline = makeHost(credentials, { resolve: async () => { throw new Error('network used on replay'); }, connect: async () => { throw new Error('network used on replay'); } });
        const replay = await startRun(plan, offline.forPlan(plan), { limits, log: r.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished') as never }).done;
        expect(replay.status, JSON.stringify(replay.error)).toBe('succeeded');
        expect(replay.state.outputs).toEqual(r.state.outputs);
      }
      if (c.expect.attempts) for (const [a, n] of Object.entries(c.expect.attempts)) expect(r.trace.find((t) => t.activation === a)?.attempts, `attempts of ${a}`).toBe(n);
      if (c.expect.order) expect(order(r.events, r.trace)).toEqual(c.expect.order);
      for (const [k, v] of Object.entries(c.expect.outputs ?? {})) {
        if (v && typeof v === 'object' && !Array.isArray(v)) expect(r.state.outputs[k], k).toMatchObject(v as object);
        else expect(r.state.outputs[k], k).toEqual(v);
      }
      if (c.expect.error) expect(r.error).toMatchObject(c.expect.error);
      for (const n of c.expect.skipped ?? []) expect(r.trace.filter((t) => t.activation.startsWith(`${n}@`)).map((t) => t.status), `skipped ${n}`).toEqual(['skipped']);

      const inv = typeof c.expect.invariant === 'object' ? c.expect.invariant : undefined;
      if (c.expect.retryDelaysMs) expect(r.events.filter((e) => e.type === 'NodeRetried').map((e) => (e as { delayMs: number }).delayMs)).toEqual(c.expect.retryDelaysMs);
      if (inv?.blobStore) expect(blobs.count()).toBe(inv.blobStore.count);
      if (inv?.noEventsAfterCancel) { const at = r.events.findIndex((e) => e.type === 'CancelRequested'); expect(at).toBeGreaterThanOrEqual(0); expect(r.events.slice(at).filter((e) => inv.noEventsAfterCancel!.includes(e.type))).toEqual([]); }
      if (inv?.effects) expect(r.events.filter((e) => e.type === 'EffectRecorded').map((e) => (e as { kind: string }).kind)).toEqual(inv.effects);
      if (inv?.traceParent) for (const [a, parent] of Object.entries(inv.traceParent)) expect(r.trace.find((t) => t.activation === a)?.parent, a).toBe(parent);
      if (inv?.concurrency) {
        const logs: string[] = [];
        for (const n of inv.concurrency) {
          const rr = await (await runFlow(plan, nh, { seed: 1, limits: { ...limits, concurrency: n }, runId: `c${n}`, store: fileRunStore(mkdtempSync(join(tmpdir(), 'infy-corpus-'))) } as never)).done;
          expect(rr.status).toBe(r.status);
          logs.push(bless(rr.events));
          for (const [key, want] of Object.entries(inv.deliveries ?? {})) {
            const [node, port] = key.split('.');
            const got = rr.events.flatMap((e) => ((e.type === 'NodeCompleted' || e.type === 'NodeEmitted') && (e as { activation: string }).activation.split('@')[0] === node ? [(e as { outputs: Record<string, number> }).outputs[port!]] : [])).filter((v) => v !== undefined);
            expect([...got].sort(), `${key} at concurrency ${n}`).toEqual([...want].sort());
          }
        }
        if (inv.sameLog) {
          // Interleaving of different activations legitimately differs with concurrency; each activation's own events and the run's non-activation events must not.
          const byAct = (log: string): Record<string, string[]> => { const m: Record<string, string[]> = {}; for (const l of log.split('\n').filter(Boolean)) (m[(JSON.parse(l) as { activation?: string }).activation ?? ''] ??= []).push(l); return m; };
          expect(byAct(logs[0]!)).toEqual(byAct(logs[1]!));
        }
      }
      if (inv?.replay === 'identicalOutputs' || inv?.replaySleeps === false || inv?.credentialsResolvedOnReplay !== undefined) {
        const retried = (i: number): boolean => r.events.slice(i + 1).some((x) => x.type === 'NodeRetried' && (x as { activation: string }).activation === (r.events[i] as { activation: string }).activation);
        const log = r.events.filter((e, i) => !(e.type === 'NodeCompleted' || e.type === 'RunFinished' || (e.type === 'NodeFailed' && !(e as { supersedes?: boolean }).supersedes && !retried(i))));
        resolved.length = 0; sleeps.n = 0;
        const base = virtualClock();
        const rh = makeHost(credentials, undefined, { now: () => (inv.replayWithoutClock ? 42 : base.now()), sleep: async (ms, sg) => { sleeps.n++; return base.sleep(ms, sg); } });
        const replay = await startRun(plan, rh.forPlan(plan), { limits, log: log as never }).done;
        expect(replay.status, JSON.stringify(replay.error)).toBe(r.status);
        if (inv.replay === 'identicalOutputs') expect(replay.state.outputs).toEqual(r.state.outputs);
        if (inv.credentialsResolvedOnReplay !== undefined) expect(resolved.length).toBe(inv.credentialsResolvedOnReplay);
        if (inv.replaySleeps === false) expect(sleeps.n).toBe(0);
      }
      if (inv?.replayWallMsUnder !== undefined) {
        const t0 = Date.now();
        const replay = await startRun(plan, nh.forPlan(plan), { limits, log: r.events.slice() as never }).done;
        expect(Date.now() - t0).toBeLessThan(inv.replayWallMsUnder);
        expect(replay.status).toBe(r.status);
      }

      const golden = join(dir, 'golden.jsonl');
      // Random values differ on every run, so those cases have no golden log.
      const random = flow.nodes.some((n) => n.type === 't.random');
      if (random || waits) return;
      // A log over 64 KB (huge outputs) is not worth storing; the case's own expectations cover it.
      if (BLESS) { const text = bless(r.events); if (text.length <= 65_536) writeFileSync(golden, text); }
      else if (existsSync(golden)) {
        expect(diffGolden(readFileSync(golden, 'utf8'), r.events), 'log differs from the golden log').toBeUndefined();
        // Replaying the golden log must reproduce it without running a node.
        if (!fault) {
          const replay = await startRun(plan, nh.forPlan(plan), { limits, log: r.events.slice() as never }).done;
          expect(diffGolden(readFileSync(golden, 'utf8'), replay.events)).toBeUndefined();
        }
      }
    });
  }
});

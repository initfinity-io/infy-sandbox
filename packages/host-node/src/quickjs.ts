// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { getQuickJS, Scope, type QuickJSContext, type QuickJSHandle } from 'quickjs-emscripten';
import type { Invocation, Outcome } from '@initfinity/runtime';
import { base64ToBytes, bytesToBase64 } from './bytes.js';

export interface QuickJsOptions {
  /** Heap limit; default 64 MB. Breach fails the node with `memory-limit`. */
  memoryBytes?: number;
  stackBytes?: number;
  /** Wall-clock budget for guest code to run; breach fails the node with `timeout`. */
  deadlineMs?: number;
  /** Network access for `ctx.fetch`; already guarded and credentialed by the host. Absent means `ctx.fetch` is undefined. */
  fetch?(url: string, init: unknown): Promise<{ status: number; headers?: { [k: string]: string }; body?: string }>;
  /** Host-side only (never crosses to a worker): `ctx.sleep`, and the `llm` capability for `ctx.cap('llm')`. Absent means the guest gets a permission error. */
  sleep?(ms: number): Promise<void>;
  llm?(req: unknown): Promise<unknown>;
}

/** Guest prelude: removes nondeterministic globals and builds `ctx`. */
const PRELUDE = `
(() => {
  const RealDate = Date;
  const Safe = function Date(...a) {
    if (a.length === 0) throw new TypeError('Date() needs an argument; use ctx.now().');
    return new.target ? new RealDate(...a) : RealDate(...a);
  };
  // Local-time views are UTC on every host.
  for (const k of ['Hours', 'Minutes', 'Seconds', 'Milliseconds', 'Day', 'Date', 'Month', 'FullYear']) {
    RealDate.prototype['get' + k] = RealDate.prototype['getUTC' + k];
    if (RealDate.prototype['setUTC' + k]) RealDate.prototype['set' + k] = RealDate.prototype['setUTC' + k];
  }
  RealDate.prototype.getTimezoneOffset = () => 0;
  RealDate.prototype.toString = function () { return this.toUTCString(); };
  Safe.prototype = RealDate.prototype; Safe.UTC = RealDate.UTC; Safe.parse = RealDate.parse;
  globalThis.Date = Safe;
  Math.random = undefined;
  for (const k of ['WeakRef', 'FinalizationRegistry', 'SharedArrayBuffer', 'Atomics', 'setTimeout', 'setInterval', 'fetch', 'XMLHttpRequest']) delete globalThis[k];
  const bad = (path, what) => { const e = new Error('The value at ' + path + ' is ' + what + ', which cannot cross a node boundary.'); e.name = 'NonSerializable'; return e; };
  const plain = (v, path, up) => {
    const t = typeof v;
    if (t === 'number') { if (!Number.isFinite(v)) throw bad(path, String(v)); return v === 0 ? 0 : v; }
    if (t === 'string' || t === 'boolean') return v;
    if (t === 'bigint' || t === 'function' || t === 'symbol') throw bad(path, 'a ' + t);
    if (t === 'undefined') return null;
    if (v === null) return null;
    if (up.includes(v)) throw bad(path, 'a cyclic structure');
    const next = [...up, v];
    if (Array.isArray(v)) return v.map((x, i) => plain(x, path + '[' + i + ']', next));
    const out = {};
    for (const k of Object.keys(v)) if (v[k] !== undefined) out[k] = plain(v[k], path + '.' + k, next);
    return out;
  };
  const hostCall = globalThis.__call;
  delete globalThis.__call;
  const makeCtx = (cfg) => {
    const call = (name, args) => hostCall(name, JSON.stringify(args)).then((s) => (s === undefined ? undefined : JSON.parse(s)));
    const ctx = {
      config: cfg.config, run: cfg.run,
      log: Object.fromEntries(['debug', 'info', 'warn', 'error'].map((l) => [l, (m) => { hostCall('log', JSON.stringify([l, String(m)])); }])),
      now: () => call('now', []), random: () => call('random', []),
      state: { get: (k) => call('state.get', [k]), set: (k, v) => call('state.set', [k, v]),
        node: { get: (k) => call('state.node.get', [k]), set: (k, v) => call('state.node.set', [k, v]) } },
      progress: (i) => { hostCall('progress', JSON.stringify([i])); },
      suspend: (r) => { hostCall('suspend', JSON.stringify([r])); return new Promise(() => {}); },
      sleep: (ms) => call('sleep', [ms]).then(() => undefined),
      emit: (outputs) => call('emit', [outputs]).then(() => undefined),
      // Bytes cross as base64 text because the bridge carries JSON only.
      blob: { put: (b64, mime) => call('blob.put', [b64, mime]), read: (ref) => call('blob.read', [ref]) },
      preview: (ref) => { hostCall('preview', JSON.stringify([ref])); },
      cap: (name) => {
        if (name === 'llm') return { complete: (req) => call('llm.complete', [req]) };
        throw new Error('The host capability ' + String(name) + ' is not available to sandboxed code.');
      },
    };
    if (cfg.fetch) ctx.fetch = async (url, init) => {
      const r = await call('fetch', [url, init ?? null]);
      return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: r.headers ?? {}, text: async () => r.body ?? '', json: async () => JSON.parse(r.body ?? 'null') };
    };
    return ctx;
  };
  globalThis.defineNode = (d) => d;
  // The host takes these once, then removes the global so user code cannot reach the bridge.
  globalThis.__boot = { makeCtx, plain: (v) => JSON.stringify(v === undefined ? undefined : plain(v, '$', [])) };
})();
`;

const fail = (slug: string, message: string): Error => Object.assign(new Error(message), { slug });

/** What a run of guest code needs, as plain data so it can cross a thread boundary. */
export interface QuickJsJob { code: string; config: unknown; inputs: unknown; nodeId: string; attempt: number; fetch: boolean }
/** Host operations the guest reaches through `ctx`: `now`, `random`, `log`, `progress`, `state.*`, `fetch`, `sleep`, `emit`, `blob.put`, `blob.read`, `preview` and `cap('llm')`. */
export type HostCall = (name: string, args: unknown[]) => unknown;

/** `ctx` operations answered from an invocation (the in-process path and the worker's main side). */
export function hostCallFor(inv: Invocation, o: Pick<QuickJsOptions, 'fetch' | 'sleep' | 'llm'> = {}): HostCall {
  const ops: { [name: string]: (args: unknown[]) => unknown } = {
    'now': () => inv.effects.now(),
    'random': () => inv.effects.random(),
    'log': ([l, m]) => inv.log(String(l), String(m)),
    'progress': ([i]) => inv.progress(i as { fraction?: number; message?: string }),
    'state.get': ([k]) => inv.state.get(String(k)),
    'state.set': ([k, v]) => inv.state.set(String(k), v as never),
    'state.node.get': ([k]) => inv.state.node.get(String(k)),
    'state.node.set': ([k, v]) => inv.state.node.set(String(k), v as never),
    'sleep': ([ms]) => { if (!o.sleep) throw fail('permission-denied', 'ctx.sleep is not available.'); return o.sleep(Number(ms)).then(() => null); },
    'blob.put': ([b64, mime]) => inv.blob.put(base64ToBytes(String(b64)), String(mime)),
    'blob.read': async ([ref]) => bytesToBase64(await inv.blob.read(ref as never)),
    'preview': ([ref]) => inv.preview(ref as never),
    'emit': ([outputs]) => inv.emit(outputs as never).then(() => null),
    'llm.complete': ([req]) => { if (!o.llm) throw fail('permission-denied', 'The llm capability is not available.'); return o.llm(req); },
    'fetch': ([url, init]) => inv.effects.call('fetch', async () => (await o.fetch!(String(url), init)) as never),
  };
  return (name, args) => { const f = ops[name]; if (!f) throw new Error(`Unknown host call ${name}.`); return f(args); };
}

/**
 * Runs untrusted node code in a fresh QuickJS runtime. `code` is an ES module whose
 * default export has `run(inputs, ctx)`. One runtime per activation; async `ctx` members are promises
 * resolved by the host, so the plain (non-asyncify) build is enough.
 */
export async function runQuickJs(inv: Invocation, code: string, o: QuickJsOptions = {}): Promise<Outcome> {
  return runQuickJsCore({ code, config: inv.node.config, inputs: inv.inputs, nodeId: inv.activation.node, attempt: inv.attempt, fetch: o.fetch !== undefined }, hostCallFor(inv, o), inv.signal, o);
}

/** The runtime itself: knows nothing about invocations, so it runs the same in a worker thread. */
export async function runQuickJsCore(job: QuickJsJob, hostCallIn: HostCall, signal: AbortSignal, o: QuickJsOptions = {}): Promise<Outcome> {
  const qjs = await getQuickJS();
  // `ctx.suspend` never resolves in the guest; the request ends the attempt as suspended.
  let asked: { kind: string; data?: unknown; timeout?: { ms: number; outputs?: { [p: string]: never } } } | undefined;
  let wake!: () => void;
  const woke = new Promise<'suspend'>((r) => (wake = () => r('suspend')));
  const hostCall: HostCall = (name, args) => { if (name === 'suspend') { asked = args[0] as typeof asked; wake(); return undefined; } return hostCallIn(name, args); };
  const rt = qjs.newRuntime();
  rt.setMemoryLimit(o.memoryBytes ?? 64 * 1024 * 1024);
  rt.setMaxStackSize(o.stackBytes ?? 512 * 1024);
  const deadline = o.deadlineMs === undefined ? Infinity : Date.now() + o.deadlineMs;
  let reason: 'timeout' | 'abort' | undefined;
  rt.setInterruptHandler(() => {
    if (signal.aborted) { reason = 'abort'; return true; }
    if (Date.now() > deadline) { reason = 'timeout'; return true; }
    return false;
  });
  const vm = rt.newContext();
  const open = new Set<{ dispose(): void; alive: boolean }>();
  const pump = (): void => { try { rt.executePendingJobs(); } catch { /* surfaced through the main promise */ } };
  try {
    const call = vm.newFunction('__call', (nameH, argsH) => {
      const name = vm.getString(nameH);
      const args = JSON.parse(vm.getString(argsH)) as unknown[];
      const d = vm.newPromise();
      open.add(d);
      const p: Promise<void> = (async () => hostCall(name, args))().then(
        (v) => { if (!vm.alive) return; if (v === undefined) d.resolve(); else { const h = vm.newString(JSON.stringify(v)); d.resolve(h); h.dispose(); } },
        (e: unknown) => { if (!vm.alive) return; const h = vm.newError({ name: 'Error', message: e instanceof Error ? e.message : String(e) }); d.reject(h); h.dispose(); },
      ).finally(() => { if (open.delete(d)) d.dispose(); if (vm.alive) pump(); });
      void p;
      return d.handle;
    });
    vm.setProp(vm.global, '__call', call);
    call.dispose();
    unwrap(vm, vm.evalCode(PRELUDE, 'prelude.js')).dispose();

    const cfg = { config: job.config, fetch: job.fetch, run: { runId: '', nodeId: job.nodeId, wave: 0, iteration: [], attempt: job.attempt } };
    const json = await Scope.withScopeAsync(async (sc) => {
      const boot = sc.manage(vm.getProp(vm.global, '__boot'));
      unwrap(vm, vm.evalCode('delete globalThis.__boot')).dispose();
      const exports = sc.manage(unwrap(vm, vm.evalCode(job.code, 'node.js', { type: 'module' })));
      const def = sc.manage(vm.getProp(exports, 'default'));
      const runFn = sc.manage(vm.getProp(def, 'run'));
      const cfgH = sc.manage(unwrap(vm, vm.evalCode(`(${JSON.stringify(cfg)})`)));
      const inputsH = sc.manage(unwrap(vm, vm.evalCode(`(${JSON.stringify(job.inputs)})`)));
      const mk = sc.manage(vm.getProp(boot, 'makeCtx'));
      const ctxH = sc.manage(unwrap(vm, vm.callFunction(mk, vm.undefined, cfgH)));
      const result = sc.manage(unwrap(vm, vm.callFunction(runFn, def, inputsH, ctxH)));
      const settled = vm.resolvePromise(result);
      pump();
      const stop = new Promise<never>((_, rej) => { const f = () => { reason = 'abort'; rej(fail('canceled', 'The node was stopped.')); }; if (signal.aborted) f(); else signal.addEventListener('abort', f, { once: true }); });
      stop.catch(() => undefined);
      const first = await Promise.race([settled, stop, woke]);
      if (first === 'suspend') return undefined;
      const val = sc.manage(unwrap(vm, first));
      const stringify = sc.manage(vm.getProp(boot, 'plain'));
      const str = sc.manage(unwrap(vm, vm.callFunction(stringify, vm.undefined, val)));
      return vm.typeof(str) === 'string' ? vm.getString(str) : undefined;
    });
    if (asked) return { kind: 'suspended', suspend: { kind: asked.kind, ...(asked.data === undefined ? {} : { prompt: asked.data as never }), ...(asked.timeout ? { timeout: asked.timeout } : {}) } };
    if (json === undefined) throw fail('schema-error', 'The node returned a value that is not JSON.');
    return { kind: 'completed', outputs: JSON.parse(json) as { [port: string]: never } };
  } catch (e) {
    if (reason === 'timeout') throw fail('timeout', 'The node ran past its CPU deadline.');
    if (reason === 'abort') throw fail('canceled', 'The node was stopped.');
    const m = e instanceof Error ? e.message : String(e);
    if (m.startsWith('NonSerializable')) throw fail('non-serializable-output', m.replace(/^NonSerializable: /, ''));
    if (/out of memory/i.test(m)) throw fail('memory-limit', 'The node passed its memory limit.');
    throw e;
  } finally {
    for (const d of open) d.dispose();
    open.clear();
    if (vm.alive) vm.dispose();
    rt.dispose();
  }
}

function unwrap(vm: QuickJSContext, r: { error: QuickJSHandle } | { value: QuickJSHandle }): QuickJSHandle {
  if ('error' in r) {
    const err = vm.dump(r.error) as { message?: string; name?: string } | string;
    r.error.dispose();
    throw new Error(typeof err === 'string' ? err : `${err.name ?? 'Error'}: ${err.message ?? ''}`);
  }
  return r.value;
}

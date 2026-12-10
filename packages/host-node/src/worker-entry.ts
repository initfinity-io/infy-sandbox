// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { parentPort } from 'node:worker_threads';
import { runQuickJsCore, type QuickJsJob, type QuickJsOptions } from './quickjs.js';

/** Runs in the worker thread: executes guest code and asks the main thread for every `ctx` operation. */
const port = parentPort!;
const jobs = new Map<number, AbortController>();
const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
let nextReply = 0;

interface RunMessage { t: 'run'; id: number; job: QuickJsJob; opts: QuickJsOptions; flag: Int32Array }

port.on('message', (m: RunMessage | { t: 'cancel'; id: number } | { t: 'reply'; rid: number; ok: boolean; value?: unknown; slug?: string; message?: string }) => {
  if (m.t === 'cancel') { jobs.get(m.id)?.abort(); return; }
  if (m.t === 'reply') {
    const w = waiting.get(m.rid);
    waiting.delete(m.rid);
    if (m.ok) w?.resolve(m.value); else w?.reject(Object.assign(new Error(m.message), { slug: m.slug }));
    return;
  }
  const ac = new AbortController();
  jobs.set(m.id, ac);
  // A guest stuck in a loop never reads its mailbox, so the main thread also flips a shared flag the interrupt handler polls.
  const signal = { get aborted() { return ac.signal.aborted || Atomics.load(m.flag, 0) === 1; }, addEventListener: (t: string, f: () => void, o?: object) => ac.signal.addEventListener(t, f, o) } as unknown as AbortSignal;
  const call = (name: string, args: unknown[]): Promise<unknown> => new Promise((resolve, reject) => {
    const rid = ++nextReply;
    waiting.set(rid, { resolve, reject });
    port.postMessage({ t: 'rpc', id: m.id, rid, name, args });
  });
  runQuickJsCore(m.job, call, signal, m.opts).then(
    (outcome) => port.postMessage({ t: 'done', id: m.id, ok: true, outcome }),
    (e: unknown) => port.postMessage({ t: 'done', id: m.id, ok: false, slug: (e as { slug?: string })?.slug ?? 'node-error', message: e instanceof Error ? e.message : String(e) }),
  ).finally(() => jobs.delete(m.id));
});

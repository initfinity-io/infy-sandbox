// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { Worker } from 'node:worker_threads';
import type { Invocation, Outcome } from '@initfinity/runtime';
import { hostCallFor, type QuickJsOptions } from './quickjs.js';

export interface SandboxOptions {
  /** Worker heap limit in MB; default 256. */
  memoryMb?: number;
  /** Hard wall-clock cap per node; past it the worker is killed. Default is the node's `deadlineMs` plus 2 seconds, else 60 seconds. */
  watchdogMs?: number;
  /** After the cooperative cancel signal the worker gets this long before it is killed; default 5000. */
  cancelGraceMs?: number;
}

interface Job { inv: Invocation; hostCall: ReturnType<typeof hostCallFor>; resolve(o: Outcome): void; reject(e: Error): void; flag: Int32Array; timers: NodeJS.Timeout[]; off(): void }

const fail = (slug: string, message: string): Error => Object.assign(new Error(message), { slug });

/** Worker-thread URL: next to this module when built, else the build output (tests run from source). */
function workerUrl(): URL {
  const here = import.meta.url;
  return here.endsWith('.ts') ? new URL('../dist/worker-entry.js', here) : new URL('./worker-entry.js', here);
}

/**
 * One worker thread that runs untrusted guest code for a run. The driver stays on the main thread and answers every
 * `ctx` call. A watchdog kills the worker when a node outlives its hard cap or ignores cancel past the grace period
 *. Killing the worker fails every node it was running; it respawns on the next call.
 */
export class Sandbox {
  private worker: Worker | undefined;
  private jobs = new Map<number, Job>();
  private next = 0;
  constructor(private o: SandboxOptions = {}) {}

  private spawn(): Worker {
    const w = new Worker(workerUrl(), { resourceLimits: { maxOldGenerationSizeMb: this.o.memoryMb ?? 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 } });
    w.on('message', (m: { t: string; id: number; rid?: number; name?: string; args?: unknown[]; ok?: boolean; outcome?: Outcome; slug?: string; message?: string }) => {
      const job = this.jobs.get(m.id);
      if (!job) return;
      if (m.t === 'rpc') {
        Promise.resolve().then(() => job.hostCall(m.name!, m.args!)).then(
          (value) => w.postMessage({ t: 'reply', rid: m.rid, ok: true, value }),
          (e: unknown) => w.postMessage({ t: 'reply', rid: m.rid, ok: false, slug: (e as { slug?: string })?.slug, message: e instanceof Error ? e.message : String(e) }),
        );
      } else if (m.t === 'done') {
        this.finish(m.id);
        if (m.ok) job.resolve(m.outcome!); else job.reject(fail(m.slug ?? 'node-error', m.message ?? ''));
      }
    });
    w.on('error', (e: Error & { code?: string }) => this.killed(w, e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory-limit' : 'node-error', e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'The node passed its memory limit.' : e.message));
    w.on('exit', () => this.killed(w, 'node-error', 'The sandbox worker exited.'));
    return w;
  }

  private finish(id: number): void {
    const j = this.jobs.get(id);
    if (!j) return;
    j.timers.forEach(clearTimeout);
    j.off();
    this.jobs.delete(id);
  }

  /** Terminates the worker and fails every job on it; `offender` gets `slug`, the others a plain worker-killed error. */
  private killed(w: Worker, slug: string, message: string, offender?: number): void {
    if (this.worker !== w) return;
    this.worker = undefined;
    void w.terminate();
    for (const [id, j] of [...this.jobs]) {
      this.finish(id);
      j.reject(id === offender || offender === undefined ? fail(slug, message) : fail('node-error', 'The sandbox worker was killed while another node in this run was stopped.'));
    }
  }

  run(inv: Invocation, code: string, o: QuickJsOptions = {}): Promise<Outcome> {
    const w = (this.worker ??= this.spawn());
    const id = ++this.next;
    const flag = new Int32Array(new SharedArrayBuffer(4));
    return new Promise<Outcome>((resolve, reject) => {
      const timers: NodeJS.Timeout[] = [];
      const onAbort = (): void => {
        Atomics.store(flag, 0, 1);
        w.postMessage({ t: 'cancel', id });
        timers.push(setTimeout(() => this.killed(w, 'canceled', 'The node ignored cancel and its worker was killed.', id), this.o.cancelGraceMs ?? 5000));
      };
      const job: Job = { inv, hostCall: hostCallFor(inv, o), resolve, reject, flag, timers, off: () => inv.signal.removeEventListener('abort', onAbort) };
      this.jobs.set(id, job);
      timers.push(setTimeout(() => this.killed(w, 'timeout', 'The node ran past its hard time cap and its worker was killed.', id), this.o.watchdogMs ?? (o.deadlineMs === undefined ? 60_000 : o.deadlineMs + 2000)));
      if (inv.signal.aborted) onAbort(); else inv.signal.addEventListener('abort', onAbort, { once: true });
      const { fetch, sleep: _s, llm: _l, ...opts } = o;
      w.postMessage({ t: 'run', id, flag, opts, job: { code, config: inv.node.config, inputs: inv.inputs, nodeId: inv.activation.node, attempt: inv.attempt, fetch: fetch !== undefined } });
    });
  }

  /** Ends the worker; call when the run is over. */
  dispose(): void {
    const w = this.worker;
    this.worker = undefined;
    for (const id of [...this.jobs]) this.finish(id[0]);
    void w?.terminate();
  }
}

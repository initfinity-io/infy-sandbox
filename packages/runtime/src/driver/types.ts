// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { ActivationRef, ErrorInfo, Json, RunEvent, RunStatus } from '../events/index.js';
import type { TraceRecord } from '../trace/index.js';
import type { Approval } from '../caps/index.js';
import type { BlobRef, BlobStore } from '../state/index.js';
import type { PlanNode } from '../plan/index.js';
import type { Limits, RunState } from '../scheduler/index.js';

/** Time source. `sleep` resolves true when the time elapsed and false when `signal` aborted first. */
export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<boolean>;
}

/** Recorded nondeterminism an executor reaches through its ctx. */
export interface Effects {
  /** Performs `live` once and records its result; on replay returns the recorded value without calling it. */
  call<T extends Json>(kind: string, live: () => Promise<T> | T): Promise<T>;
  now(): Promise<number>;
  random(): Promise<number>;
}

export interface Invocation {
  activation: ActivationRef;
  node: PlanNode;
  attempt: number;
  inputs: { [port: string]: Json | Json[] | undefined };
  /** Aborts on cancel, timeout or run end; a cooperative node stops when it fires. */
  signal: AbortSignal;
  effects: Effects;
  /** `ctx.emit`: resolves once the reducer admits the wave. */
  /** Run state; reads taint what the node returns. */
  state: { get(key: string): Json | undefined; set(key: string, value: Json): void; node: { get(key: string): Json | undefined; set(key: string, value: Json): void } };
  blob: BlobStore;
  /** Reports progress; coalesced to 10 events per second. */
  progress(info: { fraction?: number; message?: string }): void;
  /** Shows a stored blob as a preview; the last three are kept. */
  preview(blob: BlobRef): void;
  log(level: string, message: string): void;
  /** Registers a best-effort cancel for an external call (`mcp`, `remote`); runs when the activation is aborted and its outcome is logged. */
  onCancel(kind: string, cancel: () => Promise<void> | void): void;
  emit(outputs: { [port: string]: Json | undefined }): Promise<void>;
}

export type Outcome =
  | { kind: 'completed'; outputs: { [port: string]: Json | undefined } }
  | { kind: 'failed'; error: Omit<ErrorInfo, 'code'> & { code?: string } }
  | { kind: 'suspended'; suspend: { kind: string; prompt?: Json; timeout?: { ms: number; outputs?: { [port: string]: Json | undefined } } } };

export interface CacheEntry { outputs: { [port: string]: Json | undefined }; hash: string; effects: string[] }

export interface CacheStore {
  get(key: string): Promise<CacheEntry | undefined> | CacheEntry | undefined;
  set(key: string, entry: CacheEntry, ttlSec?: number): Promise<void> | void;
}

/** What a host supplies: executors, clock and optional cache. */
export interface Host {
  clock: Clock;
  execute(inv: Invocation): Promise<Outcome>;
  cache?: CacheStore;
  /** Blob store; default is in memory with the run's `blobBytes` budget. */
  blobs?: BlobStore;
  runId?: string;
}

/** An event as stored: `seq` is monotonic, `at` the driver clock when it was appended. */
export type Logged = RunEvent & { seq: number; runId: string; at: number };

export interface RunOptions {
  limits?: Partial<Limits>;
  /** Cancel grace before a node is force-stopped; default 5000. */
  graceMs?: number;
  /** Wall time for the whole run; at the limit the run is canceled with `run-timeout`. */
  runTimeoutMs?: number;
  seed?: number;
  /** Values for the flow's declared inputs, read by edges from `$input.<name>`. Recorded in `RunStarted`. */
  inputs?: { [name: string]: Json };
  /** Literal secret values scrubbed from trace previews. */
  secrets?: string[];
  /** What was approved for this flow; when given, a mismatch fails the run with `permission-denied` before it starts. */
  approval?: Approval;
  noCache?: boolean;
  /** Continue a saved run: folds this log, re-invokes attempts that were in flight and re-arms timers. */
  log?: readonly Logged[];
  /** With `log`: the answer to apply first. */
  answer?: { activation: string; answer: Json; by?: string };
  /** Test seam: makes the reducer throw on matching events so the run must end `failed` with IF9002. */
  injectFault?: (ev: RunEvent) => boolean;
  /** With `log`: cancel the saved run (withdrawing any prompt) instead of leaving it suspended. */
  cancel?: boolean;
  /** Run a diverged activation live instead of failing. */
  reexecute?: boolean;
  onEvent?(ev: Logged): void;
}

export interface RunResult {
  status: RunStatus;
  error?: ErrorInfo & { node: string };
  awaiting?: string[];
  /** Why a resume's answer was refused (IF4301, IF4302), even when the run had already ended. */
  resumeError?: ErrorInfo & { node: string };
  state: RunState;
  events: Logged[];
  trace: TraceRecord[];
  /** The last three preview handles per activation. */
  previews: { [activation: string]: BlobRef[] };
  /** Warnings the run raised, such as IF3007 for a truncated output port. */
  diagnostics: { code: string; severity: 'warning'; location: string; message: string }[];
}

export interface RunHandle {
  done: Promise<RunResult>;
  /** Cancels the run: running nodes get the signal, then are force-stopped after the grace period. */
  cancel(reason?: 'user' | 'run-timeout'): void;
  /** Answers a suspended activation; IF4301 for an invalid answer, IF4302 when nothing awaits it. */
  answer(activation: string, answer: Json, by?: string): { ok: true } | { ok: false; error: ErrorInfo };
}

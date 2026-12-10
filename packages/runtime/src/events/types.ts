// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
/** Run events and reducer commands. Pure data: JSON-serializable, no imports from driver or invoke. */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface ErrorInfo {
  /** Stable slug used in edges and traces, such as `node-error` or `loop-limit`. */
  slug: string;
  /** Stable IF error code. */
  code: string;
  message: string;
  data?: Json;
  /** The node marked this failure retryable. */
  retryable?: boolean;
}

/** Events the reducer reads and the log records. `seq` and `runId` are added by the driver. */
export type RunEvent = RunEventBody & {
  /** Set on events of a child run: the subflow activation that owns them. */
  parent?: string;
};

type RunEventBody =
  | { type: 'RunStarted'; inputs?: { [name: string]: Json }; /** Seed of the run's `random` source. */ seed?: number; /** Hash of the plan the run started on; a resume against another plan fails with plan-mismatch. */ planHash?: string }
  /** A nondeterministic call, appended in call order per attempt. */
  | { type: 'EffectRecorded'; activation: string; attempt: number; index: number; kind: string; value?: Json }
  /** A `ctx.state.set`; `scope` is `''` for run state or the node path; `labels` are the taint the value carries. */
  | { type: 'StateWritten'; activation: string; scope: string; key: string; value: Json; labels?: string[] }
  | { type: 'NodeStarted'; activation: string; attempt: number }
  | { type: 'NodeEmitted'; activation: string; outputs: { [port: string]: Json | undefined } }
  | { type: 'NodeCompleted'; activation: string; outputs: { [port: string]: Json | undefined }; /** Labels of the effects the attempt performed: `llm`, `mcp`, `remote`, `http`. */ effects?: string[] }
  | { type: 'NodeFailed'; activation: string; error: ErrorInfo; /** Reducer reinterpreted a returned result as a failure (limits). */ supersedes?: boolean }
  | { type: 'NodeSkipped'; activation: string }
  /** The node waits for an answer; `timeout` is its deadline and what a timeout delivers. */
  | { type: 'NodeSuspended'; activation: string; kind: string; prompt?: Json; timeout?: { ms: number; outputs?: { [port: string]: Json | undefined } } }
  /** The answer arrived; `outputs` is what the driver made of it. */
  | { type: 'NodeResumed'; activation: string; outputs: { [port: string]: Json | undefined }; answer?: Json; by?: string }
  /** The user, a trigger policy or the run timeout asked the run to stop. */
  | { type: 'CancelRequested'; reason?: 'user' | 'run-timeout' }
  /** The driver stopped a running activation; `forced` when it ignored the signal past the grace period. */
  | { type: 'NodeCanceled'; activation: string; forced: boolean }
  /** A failed attempt that will run again after `delayMs`. */
  | { type: 'NodeRetried'; activation: string; attempt: number; code: string; delayMs: number }
  /** The driver's timer for a `Sleep` elapsed. */
  | { type: 'TimerFired'; activation: string }
  /** A person approved a tainted input for one sink activation. */
  | { type: 'TaintCleared'; activation: string; by?: string }
  /** The driver found a stored result for the invocation; `NodeCompleted` follows with no `NodeStarted`. */
  | { type: 'CacheHit'; activation: string; key: string }
  /** No usable entry: the attempt starts now. */
  | { type: 'CacheMiss'; activation: string }
  /** Latest progress, coalesced to 10 per second per activation; never changes status or output. */
  | { type: 'NodeProgress'; activation: string; fraction?: number; message?: string }
  /** A preview handle; the last three per activation are retained. */
  | { type: 'NodePreview'; activation: string; blob: string; mime: string; size: number }
  /** Outcome of a best-effort cancel sent to an external job or call; never awaited past the grace period. */
  | { type: 'CancelDelivered'; activation: string; kind: string; ok: boolean; detail?: string }
  /** A non-blob output port passed `portBytes` and was replaced by a truncation marker (IF3007). */
  | { type: 'OutputTruncated'; activation: string; port: string; bytes: number }
  | { type: 'LogWritten'; activation: string; level: string; message: string }
  | { type: 'RunFinished'; status: RunStatus; /** Activations awaiting an answer when the run suspended. */ awaiting?: string[]; error?: ErrorInfo & { node: string } };

export type RunStatus = 'succeeded' | 'failed' | 'canceled' | 'suspended';

export interface ActivationRef {
  /** Activation id `<node>@<wave>.<iteration>`. */
  id: string;
  node: string;
  wave: number;
  iteration: number[];
}

export type Command =
  | { type: 'Invoke'; activation: ActivationRef; inputs: { [port: string]: Json | Json[] | undefined }; /** Look up `key` first; reply CacheHit or CacheMiss. */ cache?: { key: string; ttlSec?: number } }
  /** Resolves the stream's pending \`ctx.emit\` once its wave is admitted. */
  | { type: 'Admit'; activation: string; wave: number }
  | { type: 'Cancel'; activation: string }
  | { type: 'Sleep'; activation: string; ms: number }
  | { type: 'Finish'; status: RunStatus; awaiting?: string[]; error?: ErrorInfo & { node: string } };

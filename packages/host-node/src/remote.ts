// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '@initfinity/node-api';
import type { BlobStore, Clock } from '@initfinity/runtime';

export interface RemoteStatus {
  state: 'queued' | 'running' | 'succeeded' | 'failed';
  progress?: { fraction?: number; message?: string };
  /** A preview image or similar; stored as a blob and shown through `ctx.preview`. */
  preview?: { data: Uint8Array; mime: string };
  error?: string;
  /** Adapter-reported cost. */
  usage?: { ms?: number; units?: number; unit?: string };
}

/** External compute behind `remote.call`. Adapters are packs; `generic-rest` and `comfyui` are the open ones. */
export interface RemoteAdapter {
  submit(req: { endpoint: string; request: Json; idempotencyKey: string; signal: AbortSignal }): Promise<{ jobId: string }>;
  status(jobId: string, signal: AbortSignal): Promise<RemoteStatus>;
  /** Fetches the finished job's outputs; large outputs go into `blob` and count against the run's budget. */
  result(jobId: string, ctx: { blob: BlobStore; signal: AbortSignal }): Promise<{ [port: string]: Json }>;
  cancel(jobId: string): Promise<void> | void;
}

export interface RemoteOptions {
  adapters: { [name: string]: RemoteAdapter };
  /** Milliseconds between status polls; default 1000. */
  pollMs?: number;
}

export class RemoteError extends Error { constructor(public slug: 'remote-failed' | 'remote-timeout' | 'net-error' | 'permission-denied', message: string, public retryable = slug !== 'permission-denied') { super(message); } }

export interface RemoteRequest { adapter: string; endpoint: string; request: Json; timeoutSec: number }

/** Poll until the job ends, mapping progress and previews to the node; cancels the job on timeout. */
export async function pollJob(a: RemoteAdapter, jobId: string, o: {
  clock: Clock; signal: AbortSignal; pollMs: number; timeoutMs: number;
  progress(i: { fraction?: number; message?: string }): void; preview(s: { data: Uint8Array; mime: string }): Promise<void>;
}): Promise<void> {
  const deadline = o.clock.now() + o.timeoutMs;
  for (;;) {
    const s = await a.status(jobId, o.signal);
    if (s.progress) o.progress(s.progress);
    if (s.preview) await o.preview(s.preview);
    if (s.state === 'succeeded') return;
    if (s.state === 'failed') throw new RemoteError('remote-failed', s.error ?? 'The remote job failed.');
    if (o.clock.now() >= deadline) {
      await a.cancel(jobId);
      throw new RemoteError('remote-timeout', `The remote job ran past ${Math.round(o.timeoutMs / 1000)} seconds and was canceled.`);
    }
    if (!(await o.clock.sleep(o.pollMs, o.signal))) throw new RemoteError('remote-failed', 'The node was stopped while the job ran.', false);
  }
}

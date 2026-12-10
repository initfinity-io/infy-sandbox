// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';

/** A redacted, size-capped view of a value; `bytes` is the full serialized size. */
export interface Preview { value?: Json; bytes: number; truncated?: boolean }

export interface LogLine { at: number; level: string; message: string }

export type TraceStatus = 'succeeded' | 'failed' | 'skipped' | 'suspended' | 'canceled' | 'replayed';

export interface TraceRecord {
  /** Activation id, with the parent prefix for subflow children. */
  activation: string;
  nodeId: string;
  type: string;
  version: number;
  hash: string;
  wave: number;
  iteration: number[];
  parent?: string;
  status: TraceStatus;
  cached?: boolean;
  reexecuted?: boolean;
  attempts?: number;
  previewCount?: number;
  /** The most recent preview handle. */
  lastPreview?: { $blob: string; mime: string; size: number };
  inputs: Preview;
  outputs: Preview;
  error?: { code: string; message: string };
  taint?: { sources: string[]; path: string[]; cleared?: { by: string; at: string } };
  logs: LogLine[];
  startedAt: number;
  durationMs: number;
  executor: string;
  usage?: { cpuMs?: number; bytesIn: number; bytesOut: number; fetches: number };
}

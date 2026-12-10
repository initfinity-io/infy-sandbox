// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
/** Run limits the reducer enforces; a host cap always wins. */
export interface Limits {
  activationsPerNode: number;
  loopIterations: number;
  /** Activations in flight at once; the rest stay queued. */
  concurrency: number;
  /** Waves of one stream active at once unless the node sets \`maxConcurrentWaves\`. */
  concurrentWaves: number;
  /** A person can answer prompts; otherwise a tainted sink fails with taint-blocked. */
  interactive: boolean;
  /** Distinct blob bytes one run may hold, parent and children together. */
  blobBytes: number;
  /** Bytes of one non-blob output port; above it the value becomes `{ _truncated, bytes }` with IF3007. */
  portBytes: number;
  /** Non-blob output bytes the run holds, subflows included; above it the run fails `output-limit`. */
  runBytes: number;
}

export const DEFAULT_LIMITS: Limits = { activationsPerNode: 1000, loopIterations: 1000, concurrency: Number.MAX_SAFE_INTEGER, concurrentWaves: 4, interactive: true, blobBytes: 512 * 1024 * 1024, portBytes: 2 * 1024 * 1024, runBytes: 32 * 1024 * 1024 };

export const SLUG_CODES: Record<string, string> = {
  'node-error': 'IF2001',
  'mcp-tool-error': 'IF2006',
  'output-limit': 'IF3003',
  'non-serializable-output': 'IF2002',
  'remote-failed': 'IF2301',
  'remote-timeout': 'IF2302',
  'remote-host-not-granted': 'IF3301',
  'mcp-schema-drift': 'IF5201',
  'mcp-not-approved': 'IF3201',
  'timeout': 'IF3005',
  'net-error': 'IF2005',
  'permission-denied': 'IF3101',
  'egress-blocked': 'IF3102',
  'credential-unavailable': 'IF3401',
  'blob-limit': 'IF3004',
  'replay-divergence': 'IF4101',
  'taint-blocked': 'IF3501',
  'subflow-failed': 'IF2004',
  'approval-timeout': 'IF2003',
  'run-timeout': 'IF3006',
  'activation-limit': 'IF3001',
  'loop-limit': 'IF3002',
  'run-stalled': 'IF9001',
  'scheduler-fault': 'IF9002',
};

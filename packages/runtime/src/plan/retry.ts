// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow, RetryPolicy } from '@initfinity/flow-schema';

/** Retries after the first attempt are capped at this many. */
export const RETRY_CAP = 10;

/** Failure slugs retried when a policy has no `on` list. */
export const DEFAULT_RETRYABLE: readonly string[] = ['timeout', 'net-error', 'remote-failed', 'remote-timeout'];

/** Failure slugs no policy can retry: limits other than timeout, permissions, credentials, schema, replay. */
export const NEVER_RETRYABLE: readonly string[] = [
  'activation-limit', 'loop-limit', 'output-limit', 'memory-limit', 'blob-limit', 'run-timeout',
  'permission-denied', 'credential-unavailable', 'schema-error', 'replay-divergence', 'approval-timeout',
];

/** Node types that wait on a person and are never retried. */
export const NEVER_RETRIED_TYPES: readonly string[] = ['std.approve', 'std.ask'];

/** The node's own policy, else the flow default. */
export function effectiveRetry(flow: Pick<Flow, 'retry'>, node: { retry?: RetryPolicy }): RetryPolicy | undefined {
  return node.retry ?? flow.retry;
}

/** Whether a failed attempt with this error is retried under the policy. */
export function isRetryable(policy: RetryPolicy, error: { slug: string; retryable?: boolean }): boolean {
  if (NEVER_RETRYABLE.includes(error.slug)) return false;
  return policy.on ? policy.on.includes(error.slug) : DEFAULT_RETRYABLE.includes(error.slug) || error.retryable === true;
}

/** Delay before retry number `n` (1 = the first retry), in whole milliseconds. */
export function retryDelay(policy: RetryPolicy, n: number): number {
  const raw = policy.backoff === 'exponential' ? policy.delayMs * 2 ** (n - 1) : policy.delayMs;
  return Math.min(raw, policy.maxDelayMs ?? Number.MAX_SAFE_INTEGER);
}

/** IF1310: `max` over the cap, or an `on` list naming a code that is never retryable. */
export function checkRetry(flow: Flow): Diagnostic[] {
  const out: Diagnostic[] = [];
  const check = (policy: RetryPolicy | undefined, path: string, node?: string): void => {
    if (!policy) return;
    if (policy.max > RETRY_CAP) {
      out.push({ code: 'IF1310', slug: 'invalid-retry', severity: 'error', ...(node ? { node } : {}), path: `${path}/max`, message: `retry.max is ${policy.max}; the cap is ${RETRY_CAP}.` });
    }
    for (const [i, slug] of (policy.on ?? []).entries()) {
      if (NEVER_RETRYABLE.includes(slug)) {
        out.push({ code: 'IF1310', slug: 'invalid-retry', severity: 'error', ...(node ? { node } : {}), path: `${path}/on/${i}`, message: `The code ${slug} is never retryable.` });
      }
    }
  };
  check(flow.retry, '/retry');
  flow.nodes.forEach((n, i) => check(n.retry, `/nodes/${i}/retry`, n.id));
  return out;
}

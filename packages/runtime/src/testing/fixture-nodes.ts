// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';

export class FixtureError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

type In = { [port: string]: Json | Json[] | undefined };
type Out = { [port: string]: Json | undefined };
type Cfg = { [key: string]: Json };

/** Behaviors of the corpus fixture pack (`t.*`, corpus/README.md) that the reducer tests need. */
export const BEHAVIORS: Record<string, (i: In, c: Cfg) => Out> = {
  'const': (_i, c) => ({ out: c.value }),
  'add': (i, c) => ({ out: (i.in as number) + (c.by as number) }),
  'sum': (i) => ({ out: (i.items as number[]).reduce((a, b) => a + b, 0) }),
  'merge': (i) => ({ out: i.items as Json[] }),
  'if': (i, c) => ((i.in as number) > (c.than as number) ? { then: i.in } : { else: i.in }),
  'lt': (i, c) => ((i.in as number) < (c.n as number) ? { again: i.in } : { done: i.in }),
  'step': (i) => ({ out: ((i.loop ?? i.init) as number) + 1 }),
  'inc': (i) => ({ out: (i.in as number) + 1 }),
  'cacheable': (i, c) => ({ out: (i.in as number) + ((c.by as number | undefined) ?? 1) }),
  'llm': (_i, c) => ({ text: (c.text as Json | undefined) ?? 'ok' }),
  'exec': () => ({ out: 'ok' }),
  'warn': () => ({ out: 1, error: 'just data' }),
  'pass': (i) => ({ out: i.in }),
  'fail': (_i, c) => { throw new FixtureError(String(c.code ?? 'node-error'), String(c.message ?? 'failed')); },
};

/** Effect labels a fixture node records. */
export const EFFECT_LABELS: Record<string, string[]> = { 't.llm': ['llm'] };

/** Stream fixture: one emit per item, then the final return; \`failAfter\` throws after that many emits. */
export function streamPlan(c: Cfg): { emits: Out[]; final: Out; failAfter?: number } {
  return {
    emits: ((c.items as Json[]) ?? []).map((v) => ({ out: v })),
    final: c.final === undefined ? {} : { out: c.final },
    ...(typeof c.failAfter === 'number' ? { failAfter: c.failAfter } : {}),
  };
}

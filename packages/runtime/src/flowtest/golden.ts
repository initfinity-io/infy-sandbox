// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Logged } from '../driver/index.js';

/** Event types and fields that never take part in a golden comparison. */
const IGNORED_EVENTS: readonly string[] = ['NodeProgress', 'NodePreview', 'LogWritten'];
const IGNORED_FIELDS: readonly string[] = ['at', 'by', 'runId', 'seq', 'usage', 'durationMs'];

const strip = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !IGNORED_FIELDS.includes(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, strip(x)]));
  }
  return v;
};

/** One line per event, keys sorted, timings and identity removed. */
export function normalizeLog(events: readonly Logged[]): string[] {
  return events.filter((e) => !IGNORED_EVENTS.includes(e.type)).map((e) => JSON.stringify(strip(e)));
}

/** The text stored as a golden log: normalized events, one JSON object per line. */
export function bless(events: readonly Logged[]): string {
  return `${normalizeLog(events).join('\n')}\n`;
}

export interface GoldenDiff { index: number; expected?: string; actual?: string }

/** First line where a run's log differs from a blessed one, or undefined when they match. */
export function diffGolden(golden: string, events: readonly Logged[]): GoldenDiff | undefined {
  const want = golden.split('\n').filter(Boolean);
  const got = normalizeLog(events);
  for (let i = 0; i < Math.max(want.length, got.length); i++) {
    if (want[i] !== got[i]) return { index: i, expected: want[i], actual: got[i] };
  }
  return undefined;
}

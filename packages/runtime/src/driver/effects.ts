// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';
import type { Effects } from './types.js';

/** Thrown when a replayed call does not match the recorded one (IF4101). */
export class Divergence extends Error {
  constructor(public index: number, public expected: string, public found: string) {
    super(`Call ${index} was recorded as ${expected} but the node now calls ${found}.`);
  }
}

export interface Recorded { index: number; kind: string; value?: Json }

const LABELS: Record<string, string> = { llm: 'llm', mcp: 'mcp', remote: 'remote', fetch: 'http' };

/** Taint labels for the effect kinds an attempt performed. */
export const labelsOf = (kinds: Iterable<string>): string[] => [...new Set([...kinds].flatMap((k) => (LABELS[k] ? [LABELS[k]!] : [])))].sort();

/** mulberry32: a small seeded source so first runs are reproducible from their log. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface EffectsHandle extends Effects {
  /** Kinds performed or replayed during this attempt, in call order. */
  kinds(): string[];
}

/** Effects of one attempt: calls matching `recorded` are answered from it, the rest run live and are recorded. */
export function createEffects(recorded: readonly Recorded[], record: (r: Recorded) => void, clock: { now(): number }, random: () => number, reexecute = false): EffectsHandle {
  let index = 0;
  let live = false;
  const kinds: string[] = [];
  const call = async <T extends Json>(kind: string, run: () => Promise<T> | T): Promise<T> => {
    const i = index++;
    kinds.push(kind);
    const old = recorded[i];
    if (old && !live) {
      if (old.kind === kind) return old.value as T;
      if (!reexecute) throw new Divergence(i, old.kind, kind);
      live = true;
    }
    const value = await run();
    record({ index: i, kind, value });
    return value;
  };
  return { call, kinds: () => kinds, now: () => call('now', () => clock.now()), random: () => call('random', () => random()) };
}

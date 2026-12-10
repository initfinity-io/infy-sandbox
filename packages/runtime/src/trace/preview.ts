// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';
import type { Preview } from './types.js';

export const PREVIEW_CAP = 2048;
export const REDACTED = '[redacted]';

const encoder = new TextEncoder();
export const byteLength = (v: Json | undefined): number => (v === undefined ? 0 : encoder.encode(JSON.stringify(v)).length);

/** Replaces every occurrence of a secret value in strings, keys included. */
export function redact(value: Json, secrets: readonly string[]): Json {
  const live = secrets.filter((s) => s.length > 0);
  if (live.length === 0) return value;
  const scrub = (s: string): string => live.reduce((acc, secret) => acc.split(secret).join(REDACTED), s);
  const walk = (v: Json): Json => {
    if (typeof v === 'string') return scrub(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k), walk(x)]));
    return v;
  };
  return walk(value);
}

/** Redacts, then keeps the value only when its serialization fits the cap; the full byte count is always kept. */
export function preview(value: Json | undefined, secrets: readonly string[] = [], cap = PREVIEW_CAP): Preview {
  if (value === undefined) return { bytes: 0 };
  const bytes = byteLength(value);
  const safe = redact(value, secrets);
  return byteLength(safe) <= cap ? { value: safe, bytes } : { bytes, truncated: true };
}

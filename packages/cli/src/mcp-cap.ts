// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** Largest tool result an MCP client is sent, in bytes of JSON text. One call must not fill an agent's context. */
export const MAX_RESULT_BYTES = 100 * 1024;

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

type Slot = { holder: Record<string, unknown> | unknown[]; key: string | number };

function slots(value: unknown, found: Slot[] = []): Slot[] {
  if (Array.isArray(value)) {
    value.forEach((v, i) => (typeof v === 'string' ? found.push({ holder: value, key: i }) : slots(v, found)));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) typeof v === 'string' ? found.push({ holder: value as Record<string, unknown>, key: k }) : slots(v, found);
  }
  return found;
}

function arrays(value: unknown, found: unknown[][] = []): unknown[][] {
  if (Array.isArray(value)) {
    found.push(value);
    value.forEach((v) => arrays(v, found));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => arrays(v, found));
  }
  return found;
}

const get = (s: Slot) => (s.holder as Record<string | number, string>)[s.key]!;
const set = (s: Slot, v: string) => ((s.holder as Record<string | number, string>)[s.key] = v);

/** `text` cut to `n` UTF-16 units without leaving half of a surrogate pair. */
function cut(text: string, n: number): string {
  let end = Math.max(0, n);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) end--;
  return text.slice(0, end);
}

export interface Capped<T> {
  data: T;
  /** Set only when something was cut: the size of the whole result and of what is sent, in bytes. */
  truncated?: { bytes: number; shown: number };
}

/**
 * Shrinks a result to fit `limit` bytes without changing its shape, so it still matches the tool's output
 * schema. The longest strings are cut first (each ends with a note saying how much was dropped), then list
 * items are dropped from the end. `overhead` is the size of the envelope around the data.
 */
export function capResult<T>(data: T, overhead: number, limit = MAX_RESULT_BYTES): Capped<T> {
  const whole = bytes(data);
  const budget = limit - overhead - 128; // room for the `truncated` note itself
  if (whole <= budget) return { data };

  const copy = structuredClone(data);
  const all = slots(copy);
  const original = new Map(all.map((s) => [s, get(s).length]));
  let size = whole;
  for (let guard = 0; size > budget && guard < 100_000; guard++) {
    const longest = all.reduce<Slot | undefined>((a, s) => (get(s).length > (a ? get(a).length : 0) ? s : a), undefined);
    if (!longest || get(longest).length <= 200) break;
    const text = get(longest);
    const keep = Math.max(100, text.length - Math.max(size - budget, Math.ceil(text.length / 8)));
    set(longest, `${cut(text, keep)}\n[truncated: ${keep} of ${original.get(longest)} characters shown]`);
    size = bytes(copy);
  }
  for (let guard = 0; size > budget && guard < 100_000; guard++) {
    const longest = arrays(copy).reduce<unknown[] | undefined>((a, l) => (l.length > (a?.length ?? 0) ? l : a), undefined);
    if (!longest) break;
    longest.length = Math.floor(longest.length / 2);
    size = bytes(copy);
  }
  return { data: copy, truncated: { bytes: whole + overhead, shown: size + overhead } };
}

/** The marker an agent reads when a result was cut. */
export const truncationNote = (t: { bytes: number; shown: number }) =>
  `Result cut to ${t.shown} of ${t.bytes} bytes. Long text fields end with a note and long lists lost their last items; ask for less (a single item, a narrower filter) or write the content to a file.`;

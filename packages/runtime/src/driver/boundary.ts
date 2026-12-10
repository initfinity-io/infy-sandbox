// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';

export class NotSerializable extends Error {
  slug = 'non-serializable-output';
  constructor(path: string, what: string) { super(`The value at ${path} is ${what}, which cannot cross a node boundary.`); }
}

/**
 * Values leaving a node are JSON values or blob handles. `NaN`, `Infinity`, `BigInt`, functions,
 * symbols and cycles fail; `-0` becomes `0`, `undefined` properties are dropped and `undefined` array items become `null`.
 */
export function normalizeValue(v: unknown, path = '$', up: object[] = []): Json {
  switch (typeof v) {
    case 'number': if (!Number.isFinite(v)) throw new NotSerializable(path, String(v)); return v === 0 ? 0 : v;
    case 'string': case 'boolean': return v;
    case 'bigint': case 'function': case 'symbol': throw new NotSerializable(path, `a ${typeof v}`);
    case 'undefined': return null;
    default: break;
  }
  if (v === null) return null;
  const o = v as object;
  if (up.includes(o)) throw new NotSerializable(path, 'a cyclic structure');
  const next = [...up, o];
  if (Array.isArray(o)) return o.map((x, i) => normalizeValue(x, `${path}[${i}]`, next));
  const out: { [k: string]: Json } = {};
  for (const [k, x] of Object.entries(o)) if (x !== undefined) out[k] = normalizeValue(x, `${path}.${k}`, next);
  return out;
}

const encoder = new TextEncoder();
/** Bytes of a value as JSON. */
export const jsonBytes = (v: unknown): number => encoder.encode(JSON.stringify(v)).length;

/** Port values of a completed node; an absent or `undefined` port stays a skip. */
export function normalizeOutputs(outputs: { [port: string]: unknown }): { [port: string]: Json } {
  const out: { [port: string]: Json } = {};
  for (const [port, v] of Object.entries(outputs)) if (v !== undefined) out[port] = normalizeValue(v, port);
  return out;
}

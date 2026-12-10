// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { PatchOp } from '@initfinity/flow-schema';

const unescape = (s: string): string => s.replace(/~1/g, '/').replace(/~0/g, '~');

/** RFC 6902 `add`, `replace`, `remove`, `move`, `copy` and `test` on a copy of `doc`. Throws on a path that does not exist. */
export function applyPatch<T>(doc: T, ops: readonly PatchOp[]): T {
  let root = structuredClone(doc) as unknown;
  const walk = (path: string): { parent: Record<string, unknown> | unknown[]; key: string } => {
    const parts = path.split('/').slice(1).map(unescape);
    let cur = root as Record<string, unknown>;
    for (const part of parts.slice(0, -1)) {
      const next = (cur as Record<string, unknown>)[part];
      if (next === undefined || next === null || typeof next !== 'object') throw new Error(`patch path ${path} does not exist`);
      cur = next as Record<string, unknown>;
    }
    return { parent: cur, key: parts[parts.length - 1]! };
  };
  const get = (path: string): unknown => { const { parent, key } = walk(path); return (parent as Record<string, unknown>)[key]; };
  const put = (path: string, value: unknown, insert: boolean): void => {
    if (path === '') { root = value; return; }
    const { parent, key } = walk(path);
    if (Array.isArray(parent)) { const i = key === '-' ? parent.length : Number(key); if (insert) parent.splice(i, 0, value); else parent[i] = value; }
    else parent[key] = value;
  };
  const del = (path: string): void => { const { parent, key } = walk(path); if (Array.isArray(parent)) parent.splice(Number(key), 1); else delete parent[key]; };
  for (const op of ops) {
    if (op.op === 'add') put(op.path, structuredClone(op.value), true);
    else if (op.op === 'replace') { if (get(op.path) === undefined) throw new Error(`patch path ${op.path} does not exist`); put(op.path, structuredClone(op.value), false); }
    else if (op.op === 'remove') { if (get(op.path) === undefined) throw new Error(`patch path ${op.path} does not exist`); del(op.path); }
    else if (op.op === 'copy') put(op.path, structuredClone(get(op.from)), true);
    else if (op.op === 'move') { const v = get(op.from); del(op.from); put(op.path, v, true); }
    else if (op.op === 'test' && JSON.stringify(get(op.path)) !== JSON.stringify(op.value)) throw new Error(`patch test failed at ${op.path}`);
  }
  return root as T;
}

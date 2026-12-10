// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';

export interface Entry { value: Json; labels: string[] }

/** Run-scoped state rebuilt from `StateWritten` events; node-scoped keys live under the node path. */
export interface StateTable {
  get(scope: string, key: string): Entry | undefined;
  set(scope: string, key: string, entry: Entry): void;
}

const slot = (scope: string, key: string): string => `${scope}\u0000${key}`;

export function stateTable(events: ReadonlyArray<{ type: string }> = []): StateTable {
  const map = new Map<string, Entry>();
  for (const e of events as Array<{ type: string; scope?: string; key?: string; value?: Json; labels?: string[] }>) {
    if (e.type === 'StateWritten') map.set(slot(e.scope ?? '', e.key ?? ''), { value: e.value ?? null, labels: e.labels ?? [] });
  }
  return { get: (s, k) => map.get(slot(s, k)), set: (s, k, v) => void map.set(slot(s, k), v) };
}

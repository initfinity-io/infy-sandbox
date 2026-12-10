// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { CacheEntry, CacheStore } from '@initfinity/runtime';

/** A result cache held in memory; entries expire by `ttlSec` on the host clock. */
export function memoryCache(now: () => number = Date.now): CacheStore & { entries: Map<string, CacheEntry & { expires?: number }> } {
  const entries = new Map<string, CacheEntry & { expires?: number }>();
  return {
    entries,
    get(key) {
      const e = entries.get(key);
      if (!e) return undefined;
      if (e.expires !== undefined && e.expires <= now()) { entries.delete(key); return undefined; }
      return { outputs: e.outputs, hash: e.hash, effects: e.effects };
    },
    set(key, entry, ttlSec) { entries.set(key, { ...entry, ...(ttlSec === undefined ? {} : { expires: now() + ttlSec * 1000 }) }); },
  };
}

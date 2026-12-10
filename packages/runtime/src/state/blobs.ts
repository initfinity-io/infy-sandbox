// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { sha256Hex } from '../plan/index.js';

/** A content-addressed handle; bytes never enter events or traces. */
export interface BlobRef { $blob: string; mime: string; size: number }

export interface BlobStore {
  /** Idempotent per hash: equal bytes are stored once. */
  put(data: Uint8Array, mime: string): Promise<BlobRef>;
  read(ref: BlobRef): Promise<Uint8Array>;
  /** Frees a blob's bytes and its budget; the driver calls it only for blobs nothing references. Optional for stores that never free. */
  release?(ref: BlobRef): void;
  /** Distinct blobs held. */
  count(): number;
}

/** Thrown when a put would pass the run's blob budget (IF3004). */
export class BlobLimit extends Error {
  slug = 'blob-limit';
  constructor(public limit: number) { super(`The run's blob budget of ${limit} bytes is used up.`); }
}

export const DEFAULT_BLOB_BYTES = 512 * 1024 * 1024;

/** In-memory store with a per-run byte budget over distinct contents. Hosts supply their own tiered stores. */
export function memoryBlobs(budget = DEFAULT_BLOB_BYTES): BlobStore {
  const held = new Map<string, Uint8Array>();
  let used = 0;
  return {
    async put(data, mime) {
      const hash = sha256Hex(data);
      if (!held.has(hash)) {
        if (used + data.length > budget) throw new BlobLimit(budget);
        held.set(hash, data.slice());
        used += data.length;
      }
      return { $blob: hash, mime, size: data.length };
    },
    async read(ref) {
      const bytes = held.get(ref.$blob);
      if (!bytes) throw new Error(`Unknown blob ${ref.$blob}.`);
      return bytes.slice();
    },
    release(ref) {
      const bytes = held.get(ref.$blob);
      if (!bytes) return;
      held.delete(ref.$blob);
      used -= bytes.length;
    },
    count: () => held.size,
  };
}

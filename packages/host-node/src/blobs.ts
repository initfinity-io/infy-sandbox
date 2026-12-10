// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BlobLimit, DEFAULT_BLOB_BYTES, sha256Hex, type BlobStore } from '@initfinity/runtime';

/** Content-addressed blobs in a directory, with the run's byte budget over distinct contents. */
export function fileBlobs(dir: string, budget = DEFAULT_BLOB_BYTES): BlobStore {
  const sizes = new Map<string, number>();
  let used = 0;
  /** In-flight and finished writes, so a second put of the same content waits for the file. */
  const writes = new Map<string, Promise<void>>();
  const path = (hash: string) => join(dir, hash.replace(/^sha256:/, ''));
  return {
    async put(data, mime) {
      const hash = sha256Hex(data);
      if (!sizes.has(hash)) {
        if (used + data.length > budget) throw new BlobLimit(budget);
        // Reserve the bytes before the first await so concurrent puts cannot overshoot the budget.
        sizes.set(hash, data.length);
        used += data.length;
        writes.set(hash, mkdir(dir, { recursive: true }).then(() => writeFile(path(hash), data)).catch((e: unknown) => { sizes.delete(hash); used -= data.length; throw e; }));
      }
      await writes.get(hash);
      return { $blob: hash, mime, size: data.length };
    },
    async read(ref) {
      if (!sizes.has(ref.$blob)) throw new Error(`Unknown blob ${ref.$blob}.`);
      return new Uint8Array(await readFile(path(ref.$blob)));
    },
    release(ref) {
      const n = sizes.get(ref.$blob);
      if (n === undefined) return;
      sizes.delete(ref.$blob);
      writes.delete(ref.$blob);
      used -= n;
      void rm(path(ref.$blob), { force: true });
    },
    count: () => sizes.size,
  };
}


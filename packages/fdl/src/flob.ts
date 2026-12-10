// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC

/** What every FLOB reader shares: the magic bytes, limits, the error type and raw deflate. The format itself is in `./v1/flob.ts`. */
export const FLOB_MAGIC = [0x46, 0x4c, 0x4f, 0x42] as const;
export const FLOB_HEADER_LENGTH = 5;

export interface FlobLimits {
  /** Maximum compressed input in bytes. Default 8 MiB. */
  maxCompressedBytes: number;
  /** Maximum decompressed CBOR in bytes. Default 32 MiB (a decompression-bomb guard). */
  maxDecompressedBytes: number;
}

export const DEFAULT_FLOB_LIMITS: FlobLimits = { maxCompressedBytes: 8 * 1024 * 1024, maxDecompressedBytes: 32 * 1024 * 1024 };

export class FlobError extends Error {
  readonly code: 'bad-magic' | 'unsupported-version' | 'too-large' | 'corrupt' | 'invalid-flow' | 'bad-header' | 'checksum' | 'legacy-version';
  constructor(code: FlobError['code'], message: string) {
    super(message);
    this.name = 'FlobError';
    this.code = code;
  }
}


/** Compresses with raw deflate, the compression FLOB uses. */
export async function deflate(payload: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  void writer.write(new Uint8Array(payload));
  void writer.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

export async function inflate(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  // Errors surface on the readable side; ignore the writer's duplicate rejection.
  writer.write(new Uint8Array(data)).catch(() => {});
  writer.close().catch(() => {});

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new FlobError('too-large', `Decompressed payload is larger than ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof FlobError) throw e;
    throw new FlobError('corrupt', 'The .flob payload is corrupt or truncated');
  }

  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}


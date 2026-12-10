// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { Decoder } from 'cbor-x';
import { FLOW_FORMAT, type Flow } from '@initfinity/flow-schema';
import { DEFAULT_FLOB_LIMITS, FLOB_MAGIC, FlobError, deflate, inflate, type FlobLimits } from '../flob.js';

/**
 * FLOB 1: the binary form of an `initfinity.flow/1` flow.
 *
 * Layout, all integers big-endian:
 *   bytes 0-3   magic `FLOB`
 *   byte  4     version, 1
 *   byte  5     flags; bits 0-1 are the compression (0 = raw deflate); every other bit must be 0
 *   bytes 6-9   length of the payload once inflated
 *   bytes 10-13 CRC-32 of the inflated payload
 *   bytes 14-   the compressed payload
 *
 * The payload is the flow as canonical CBOR (RFC 8949, section 4.2 style): shortest integer forms, floats as
 * float32 when that keeps the value and float64 otherwise, definite lengths, map keys sorted by their encoded
 * bytes. One flow always gives one byte string, so the file can be hashed, signed and compared.
 */
export const FLOB_FLOW_VERSION = 1;
export const FLOB_FLOW_HEADER_LENGTH = 14;

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (the zlib and PNG polynomial) of the bytes. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = new TextEncoder();

function head(major: number, n: number): number[] {
  const m = major << 5;
  if (n < 24) return [m | n];
  if (n < 0x100) return [m | 24, n];
  if (n < 0x10000) return [m | 25, n >>> 8, n & 0xff];
  if (n < 0x100000000) return [m | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  const hi = Math.floor(n / 0x100000000);
  const lo = n >>> 0;
  return [m | 27, (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff, (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff];
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function encodeValue(v: unknown): Uint8Array {
  if (v === null) return Uint8Array.of(0xf6);
  if (v === true) return Uint8Array.of(0xf5);
  if (v === false) return Uint8Array.of(0xf4);
  if (typeof v === 'number') {
    if (Number.isSafeInteger(v)) return Uint8Array.from(v >= 0 ? head(0, v) : head(1, -1 - v));
    const f = new DataView(new ArrayBuffer(9));
    if (Math.fround(v) === v) { f.setUint8(0, 0xfa); f.setFloat32(1, v); return new Uint8Array(f.buffer, 0, 5); }
    f.setUint8(0, 0xfb); f.setFloat64(1, v);
    return new Uint8Array(f.buffer);
  }
  if (typeof v === 'string') { const b = utf8.encode(v); return concat([Uint8Array.from(head(3, b.length)), b]); }
  if (Array.isArray(v)) return concat([Uint8Array.from(head(4, v.length)), ...v.map(encodeValue)]);
  const entries = Object.entries(v as Record<string, unknown>).map(([k, x]) => ({ key: encodeValue(k), value: encodeValue(x) }));
  entries.sort((a, b) => compareBytes(a.key, b.key));
  return concat([Uint8Array.from(head(5, entries.length)), ...entries.flatMap((e) => [e.key, e.value])]);
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

/** The canonical CBOR of a flow. Values JSON cannot hold are dropped or turned to null first, so every reader sees the same data. */
export function canonicalFlowCbor(flow: Flow): Uint8Array {
  return encodeValue(JSON.parse(JSON.stringify(flow)));
}

/** Encodes an `initfinity.flow/1` flow as FLOB 1. */
export async function encodeFlowFlob(flow: Flow): Promise<Uint8Array> {
  const payload = canonicalFlowCbor(flow);
  const body = await deflate(payload);
  const out = new Uint8Array(FLOB_FLOW_HEADER_LENGTH + body.length);
  const dv = new DataView(out.buffer);
  out.set(FLOB_MAGIC);
  out[4] = FLOB_FLOW_VERSION;
  out[5] = 0;
  dv.setUint32(6, payload.length);
  dv.setUint32(10, crc32(payload));
  out.set(body, FLOB_FLOW_HEADER_LENGTH);
  return out;
}

export interface FlowFlobInfo {
  version: number;
  flags: number;
  /** Length of the payload once inflated, as the header states it. */
  payloadBytes: number;
  crc32: number;
  totalBytes: number;
}

function header(buf: Uint8Array): FlowFlobInfo {
  if (buf.byteLength < 5 || FLOB_MAGIC.some((b, i) => buf[i] !== b)) throw new FlobError('bad-magic', 'Not a .flob file (bad magic bytes)');
  const version = buf[4]!;
  if (version === 0 || version === 2) throw new FlobError('legacy-version', 'Unsupported FLOB version. If it came from the Initfinity web app, open it there and save it again.');
  if (version !== FLOB_FLOW_VERSION) throw new FlobError('unsupported-version', `Unsupported .flob version: ${version}; this reader supports version ${FLOB_FLOW_VERSION}`);
  if (buf.byteLength < FLOB_FLOW_HEADER_LENGTH) throw new FlobError('bad-header', 'The .flob header is truncated');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const flags = buf[5]!;
  if (flags !== 0) throw new FlobError('bad-header', `The .flob header sets flags this reader does not know (0x${flags.toString(16)})`);
  return { version, flags, payloadBytes: dv.getUint32(6), crc32: dv.getUint32(10), totalBytes: buf.byteLength };
}

/** Reads the header only. */
export function inspectFlowFlob(buf: Uint8Array): FlowFlobInfo {
  return header(buf);
}

const decoder = new Decoder({ useRecords: false, mapsAsObjects: true });

/** Decodes FLOB 1: checks the header, the declared length before inflating, the checksum and that the payload is canonical. */
export async function decodeFlowFlob(buf: Uint8Array, limits: Partial<FlobLimits> = {}): Promise<Flow> {
  const lim = { ...DEFAULT_FLOB_LIMITS, ...limits };
  const info = header(buf);
  if (buf.byteLength > lim.maxCompressedBytes) throw new FlobError('too-large', `The .flob file is larger than ${lim.maxCompressedBytes} bytes`);
  if (info.payloadBytes > lim.maxDecompressedBytes) throw new FlobError('too-large', `The .flob payload declares ${info.payloadBytes} bytes, more than the ${lim.maxDecompressedBytes} allowed`);
  // The header's length is the cap, so a payload that inflates past it is refused as soon as it does.
  const raw = await inflate(buf.subarray(FLOB_FLOW_HEADER_LENGTH), info.payloadBytes);
  if (raw.length !== info.payloadBytes) throw new FlobError('corrupt', 'The .flob payload is shorter than its header says');
  if (crc32(raw) !== info.crc32) throw new FlobError('checksum', 'The .flob checksum does not match; the file is corrupt');
  let value: unknown;
  try {
    value = JSON.parse(JSON.stringify(decoder.decode(raw)));
  } catch {
    throw new FlobError('corrupt', 'The .flob payload could not be decoded');
  }
  const v = value as Partial<Flow> | null;
  if (!v || typeof v !== 'object' || v.format !== FLOW_FORMAT || !Array.isArray(v.nodes) || !Array.isArray(v.edges)) {
    throw new FlobError('invalid-flow', 'The .flob file does not contain an initfinity.flow/1 flow');
  }
  if (compareBytes(encodeValue(v), raw) !== 0) throw new FlobError('corrupt', 'The .flob payload is not canonical CBOR');
  return v as Flow;
}

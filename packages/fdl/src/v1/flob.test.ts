// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { Decoder } from 'cbor-x';
import type { Flow } from '@initfinity/flow-schema';
import { canonicalFlowCbor, crc32, decodeFlowFlob, encodeFlowFlob, FLOB_FLOW_HEADER_LENGTH, inspectFlowFlob } from './index.js';
import { deflate } from '../flob.js';

const flow = (extra: object = {}): Flow => ({
  format: 'initfinity.flow/1', id: 'f', name: 'Flob 1',
  nodes: [{ id: 'b', type: 'std.const', version: 1, config: { value: 'héllo 😀', n: 1.5, big: 2 ** 60, neg: -7, none: null, deep: { z: [1, 'x', true], a: 0 } } }, { id: 'a', type: 'std.log', version: 1, config: {} }],
  edges: [{ from: 'b.out', to: 'a.in' }],
  ...extra,
} as never);

describe('FLOB 1', () => {
  it('round-trips a flow and reports its header', async () => {
    const buf = await encodeFlowFlob(flow());
    const info = inspectFlowFlob(buf);
    expect(info).toMatchObject({ version: 1, flags: 0, totalBytes: buf.length });
    expect(info.payloadBytes).toBe(canonicalFlowCbor(flow()).length);
    expect(await decodeFlowFlob(buf)).toEqual(flow());
  });
  it('carries the node types a flow brings with it', async () => {
    const f = flow({ modules: { 'custom.triple': { manifest: { type: 'custom.triple', version: 1, outputs: { out: 'number' } }, code: 'export default defineNode({ run() { return { out: 3 }; } });' } } });
    expect(await decodeFlowFlob(await encodeFlowFlob(f))).toEqual(f);
  });
  it('one flow is one byte string, whatever the key order', async () => {
    const a = flow();
    const b = JSON.parse(JSON.stringify(a)) as Record<string, unknown>;
    const reordered = Object.fromEntries(Object.entries(b).reverse());
    expect(await encodeFlowFlob(reordered as never)).toEqual(await encodeFlowFlob(a));
  });
  it('the payload is plain CBOR any decoder reads, with sorted keys', () => {
    const raw = canonicalFlowCbor(flow());
    const back = new Decoder({ useRecords: false, mapsAsObjects: true }).decode(raw) as Record<string, unknown>;
    expect(back).toEqual(flow());
    expect(Object.keys(back)).toEqual(['id', 'name', 'edges', 'nodes', 'format']);
  });
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('refuses a corrupt body, a wrong checksum, a wrong length and unknown flags', async () => {
    const buf = await encodeFlowFlob(flow());
    const bad = (mut: (b: Uint8Array) => void) => { const c = buf.slice(); mut(c); return c; };
    await expect(decodeFlowFlob(bad((b) => { b[b.length - 6] ^= 0xff; }))).rejects.toMatchObject({ code: expect.stringMatching(/corrupt|checksum|too-large/) });
    await expect(decodeFlowFlob(bad((b) => { b[13] ^= 1; }))).rejects.toMatchObject({ code: 'checksum' });
    await expect(decodeFlowFlob(bad((b) => { b[9] += 1; }))).rejects.toMatchObject({ code: 'corrupt' });
    await expect(decodeFlowFlob(bad((b) => { b[5] = 1; }))).rejects.toMatchObject({ code: 'bad-header' });
    await expect(decodeFlowFlob(buf.slice(0, 9))).rejects.toMatchObject({ code: 'bad-header' });
  });
  it('rejects a payload that is valid CBOR but not canonical', async () => {
    const raw = new Uint8Array([0xb9, 0x00, 0x01, 0x66, ...new TextEncoder().encode('format'), 0x71, ...new TextEncoder().encode('initfinity.flow/1')]);
    const body = await deflate(raw);
    const out = new Uint8Array(FLOB_FLOW_HEADER_LENGTH + body.length);
    out.set([0x46, 0x4c, 0x4f, 0x42, 1, 0]);
    const dv = new DataView(out.buffer);
    dv.setUint32(6, raw.length); dv.setUint32(10, crc32(raw));
    out.set(body, FLOB_FLOW_HEADER_LENGTH);
    await expect(decodeFlowFlob(out)).rejects.toMatchObject({ code: expect.stringMatching(/invalid-flow|corrupt/) });
  });
  it('checks the declared length before inflating (bomb guard)', async () => {
    const big = await encodeFlowFlob(flow({ name: 'x'.repeat(2_000_000) }));
    expect(big.length).toBeLessThan(50_000);
    await expect(decodeFlowFlob(big, { maxDecompressedBytes: 100_000 })).rejects.toMatchObject({ code: 'too-large' });
    const lie = big.slice();
    new DataView(lie.buffer).setUint32(6, 1000);
    await expect(decodeFlowFlob(lie)).rejects.toMatchObject({ code: 'too-large' });
    expect((await decodeFlowFlob(big)).name).toHaveLength(2_000_000);
  });
  it('an unsupported FLOB version is named as such', async () => {
    const zero = new Uint8Array([0x46, 0x4c, 0x4f, 0x42, 0, 0x03, 0x00]);
    await expect(decodeFlowFlob(zero)).rejects.toMatchObject({ code: 'legacy-version' });
  });
  it('only an initfinity.flow/1 flow is accepted', async () => {
    await expect(decodeFlowFlob(await encodeFlowFlob({ ...flow(), format: 'other' } as never))).rejects.toMatchObject({ code: 'invalid-flow' });
  });
});

// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, startRun, type Permissions } from '@initfinity/runtime';
import { decodeBytes, encodeBytes, md5 } from './nodes/bytes.js';
import { stdImpls, stdRegistry } from './index.js';

const perms: Permissions = { net: false, fs: false, env: false, exec: false, code: true, secrets: true, caps: [] };
const C = (id: string, value: unknown) => ({ id, type: 'std.const', version: 1, config: { value } });
const SECRET = 'correct horse battery staple';
async function run(nodes: object[], edges: object[] = [], creds: { [k: string]: string } = { k: SECRET }) {
  const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, credentials: { resolve: (n) => creds[n] } });
  const c = compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges } as never, stdRegistry(), nh.info);
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const r = await (await runFlow(c.plan!, nh)).done;
  return { r, nh, plan: c.plan! };
}
const key = 'k';
const hex = (s: string) => encodeBytes(md5(new TextEncoder().encode(s)), 'hex');

describe('bytes', () => {
  it('md5 matches the RFC 1321 vectors', () => {
    expect(hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(hex('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe('57edf4a22be3c955ac49da2e2107b67a');
  });
  it('encodes and decodes hex, base64 and base64url, and refuses bad text', () => {
    const b = Uint8Array.from([251, 255, 0, 1]);
    for (const e of ['hex', 'base64', 'base64url']) expect([...decodeBytes(encodeBytes(b, e), e)]).toEqual([...b]);
    expect(encodeBytes(b, 'base64url')).toBe('-_8AAQ');
    expect(() => decodeBytes('zz', 'hex')).toThrow();
    expect(() => decodeBytes('!!', 'base64')).toThrow();
  });
});

describe('crypto.hash', () => {
  it('hashes in the chosen encoding and does MD5', async () => {
    const r = await run([C('s', 'abc'), { id: 'a', type: 'std.crypto.hash', config: { encoding: 'base64' } }, { id: 'm', type: 'std.crypto.hash', config: { algorithm: 'md5' } }], [{ from: 's.out', to: 'a.in' }, { from: 's.out', to: 'm.in' }]);
    expect(r.r.state.outputs['a.out']).toBe('ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
    expect(r.r.state.outputs['m.out']).toBe('900150983cd24fb0d6963f7d28e17f72');
  });
});

describe('hmac', () => {
  it('signs to the RFC 4231 vector and verifies it, with the key from a credential', async () => {
    const r = await run([C('m', 'what do ya want for nothing?'), { id: 'g', type: 'std.crypto.hmac.sign', config: { key } }, { id: 'v', type: 'std.crypto.hmac.verify', config: { key } }, C('bad', 'zz')],
      [{ from: 'm.out', to: 'g.in' }, { from: 'm.out', to: 'v.in' }, { from: 'g.signature', to: 'v.signature' }], { k: 'Jefe' });
    expect(r.r.state.outputs['g.signature']).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
    expect(r.r.state.outputs['v.valid']).toBe(true);
  });
  it('verify is false for a wrong or malformed signature, and a missing key fails the node', async () => {
    const bad = await run([C('m', 'x'), C('s', 'not hex'), { id: 'v', type: 'std.crypto.hmac.verify', config: { key } }], [{ from: 'm.out', to: 'v.in' }, { from: 's.out', to: 'v.signature' }]);
    expect(bad.r.state.outputs['v.valid']).toBe(false);
    const none = await run([C('m', 'x'), { id: 'g', type: 'std.crypto.hmac.sign', config: {} }], [{ from: 'm.out', to: 'g.in' }]);
    expect(none.r.status).toBe('failed');
  });
  it('accepts a wired key string', async () => {
    const r = await run([C('m', 'what do ya want for nothing?'), C('k', 'Jefe'), { id: 'g', type: 'std.crypto.hmac.sign', config: {} }], [{ from: 'm.out', to: 'g.in' }, { from: 'k.out', to: 'g.key' }]);
    expect(r.r.state.outputs['g.signature']).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });
});

describe('aes', () => {
  const enc = (extra: object[] = [], edges: object[] = []) => run([C('m', 'attack at dawn'), { id: 'e', type: 'std.crypto.aes.encrypt', config: { key } }, ...extra], [{ from: 'm.out', to: 'e.in' }, ...edges]);
  it('round-trips, uses a fresh iv and salt each run, and a replay repeats them', async () => {
    const a = await enc([{ id: 'd', type: 'std.crypto.aes.decrypt', config: { key } }], [{ from: 'e.ciphertext', to: 'd.in' }, { from: 'e.iv', to: 'd.iv' }, { from: 'e.salt', to: 'd.salt' }]);
    expect(a.r.state.outputs['d.out']).toBe('attack at dawn');
    const b = await enc();
    expect(b.r.state.outputs['e.iv']).not.toEqual(a.r.state.outputs['e.iv']);
    expect(b.r.state.outputs['e.salt']).not.toEqual(a.r.state.outputs['e.salt']);
    const replay = await startRun(a.plan, a.nh.forPlan(a.plan), { log: a.r.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished') as never }).done;
    expect(replay.state.outputs['e.ciphertext']).toBe(a.r.state.outputs['e.ciphertext']);
  }, 30_000); // PBKDF2 runs several times; a loaded machine can pass the default 5 s
  it('fails to decrypt with the wrong key or changed data', async () => {
    const a = await enc();
    const o = a.r.state.outputs;
    const dec = (ct: unknown, creds: { [k: string]: string }) => run([C('c', ct), C('i', o['e.iv']), C('s', o['e.salt']), { id: 'd', type: 'std.crypto.aes.decrypt', config: { key } }], [{ from: 'c.out', to: 'd.in' }, { from: 'i.out', to: 'd.iv' }, { from: 's.out', to: 'd.salt' }], creds);
    expect((await dec(o['e.ciphertext'], { k: SECRET })).r.state.outputs['d.out']).toBe('attack at dawn');
    expect((await dec(o['e.ciphertext'], { k: 'other' })).r.status).toBe('failed');
    expect((await dec('AAAA' + String(o['e.ciphertext']).slice(4), { k: SECRET })).r.status).toBe('failed');
  });
  it('never writes the key to the log, and removes it from the trace', async () => {
    const a = await enc();
    expect(JSON.stringify(a.r.events)).not.toContain(SECRET);
    expect(JSON.stringify(a.r.trace)).not.toContain(SECRET);
  });
});

describe('raw secrets', () => {
  it('sandboxed code never gets ctx.reveal', async () => {
    const r = await run([{ id: 'c', type: 'std.code', config: { source: 'return typeof ctx.reveal;' } }]);
    expect(r.r.state.outputs['c.out']).toBe('undefined');
  });
});

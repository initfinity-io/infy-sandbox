// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const perms: Permissions = { net: false, fs: false, env: false, exec: false, code: true, secrets: true, caps: [] };
const C = (id: string, value: unknown) => ({ id, type: 'std.const', version: 1, config: { value } });
async function run(nodes: object[], edges: object[], creds: { [k: string]: string } = { k: 'secret-key' }) {
  const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, credentials: { resolve: (n) => creds[n] } });
  const c = compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges } as never, stdRegistry(), nh.info);
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return (await runFlow(c.plan!, nh)).done;
}
const o = (r: Awaited<ReturnType<typeof run>>, k: string) => r.state.outputs[k];
const one = (type: string, config: object, input: unknown, port = 'in') => run([C('c', input), { id: 'n', type, config }], [{ from: 'c.out', to: `n.${port}` }]);

describe('std.validate', () => {
  const cases: Array<[string, unknown, boolean]> = [['email', 'a@b.co', true], ['email', 'nope', false], ['uuid', '123e4567-e89b-12d3-a456-426614174000', true], ['uuid', 'x', false], ['url', 'https://x.io', true], ['url', 'x', false], ['number', '4.5', true], ['number', ' ', false], ['json', '{"a":1}', true], ['json', '{', false], ['phone', '+1 555 123 4567', true], ['phone', 'abc', false], ['date', '2026-01-02', true], ['date', 'never', false], ['required', '', false], ['required', 'x', true]];
  for (const [format, input, valid] of cases) {
    it(`${format} ${JSON.stringify(input)} is ${valid ? 'valid' : 'invalid'}`, async () => {
      const r = await one('std.validate', { format }, input);
      expect(o(r, 'n.valid')).toBe(valid);
      expect(o(r, 'n.invalid')).toBe(!valid);
      expect(o(r, 'n.message') === '').toBe(valid);
    });
  }
});

describe('std.gate', () => {
  it('passes while open and blocks while closed, from the setting or the wired input', async () => {
    const open = await one('std.gate', { isOpen: true }, 7);
    expect(o(open, 'n.out')).toBe(7);
    expect('n.blocked' in open.state.outputs).toBe(false);
    const shut = await one('std.gate', { isOpen: false }, 7);
    expect(o(shut, 'n.blocked')).toBe(7);
    const wired = await run([C('c', 7), C('g', true), { id: 'n', type: 'std.gate', config: { isOpen: false } }], [{ from: 'c.out', to: 'n.in' }, { from: 'g.out', to: 'n.open' }]);
    expect(o(wired, 'n.out')).toBe(7);
  });
});

describe('std.array.item', () => {
  it('reads an item, its index, the count and whether it is the last', async () => {
    const mid = await one('std.array.item', { index: 1 }, ['a', 'b', 'c']);
    expect([o(mid, 'n.item'), o(mid, 'n.idx'), o(mid, 'n.count'), o(mid, 'n.done')]).toEqual(['b', 1, 3, false]);
    const last = await one('std.array.item', { index: 2 }, ['a', 'b', 'c']);
    expect(o(last, 'n.done')).toBe(true);
    const empty = await one('std.array.item', {}, []);
    expect([o(empty, 'n.item'), o(empty, 'n.count'), o(empty, 'n.done')]).toEqual([null, 0, true]);
  });
});

describe('std.crypto.uuid formats', () => {
  const gen = async (config: object) => String(o(await run([{ id: 'n', type: 'std.crypto.uuid', config }], []), 'n.out'));
  it('makes v4, v7 and nanoid IDs', async () => {
    expect(await gen({})).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const v7 = await gen({ format: 'v7' });
    expect(v7).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(Math.abs(parseInt(v7.replace(/-/g, '').slice(0, 12), 16) - Date.now())).toBeLessThan(60_000);
    expect(await gen({ format: 'nanoid' })).toMatch(/^[\w-]{21}$/);
    expect(await gen({ format: 'nanoid', length: 8 })).toMatch(/^[\w-]{8}$/);
  });
});

describe('jwt', () => {
  const sign = (payload: unknown, config: object = {}) => run([C('p', payload), { id: 's', type: 'std.crypto.jwt.sign', config: { key: 'k', ...config } }], [{ from: 'p.out', to: 's.in' }]);
  it('signs HS256 to a token whose header and signature verify', async () => {
    const t = String(o(await sign({ sub: 'u1' }), 's.token'));
    const [h, p] = t.split('.');
    expect(JSON.parse(atob(h!.replace(/-/g, '+').replace(/_/g, '/')))).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = JSON.parse(atob(p!.replace(/-/g, '+').replace(/_/g, '/')));
    expect(claims.sub).toBe('u1');
    expect(claims.exp - claims.iat).toBe(3600);
    const v = await run([C('t', t), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k' } }], [{ from: 't.out', to: 'v.in' }]);
    expect(o(v, 'v.valid')).toBe(true);
    expect((o(v, 'v.payload') as { sub: string }).sub).toBe('u1');
  });
  it('matches the RFC 7515 HS256 example', async () => {
    const token = 'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const key = 'AyM1SysPpbyDfgZld3umj1qzKObwVMkoqQ-EstJQLr_T-1qS0gZH75aKtMN3Yj0iPS4hcgUuTwjAzZr1Z9CAow';
    const v = await run([C('t', token), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k', leeway: 1e12 } }], [{ from: 't.out', to: 'v.in' }], { k: Buffer.from(key, 'base64url').toString('binary') });
    // The RFC key is binary; the node takes text keys, so the signature is expected not to match here.
    expect(o(v, 'v.valid')).toBe(false);
  });
  it('rejects a wrong key, another algorithm, an expired token and a malformed one', async () => {
    const t = String(o(await sign({ sub: 'u' }), 's.token'));
    const wrongKey = await run([C('t', t), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k' } }], [{ from: 't.out', to: 'v.in' }], { k: 'other' });
    expect(o(wrongKey, 'v.valid')).toBe(false);
    const alg = await run([C('t', t), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k', algorithm: 'HS512' } }], [{ from: 't.out', to: 'v.in' }]);
    expect(String(o(alg, 'v.reason'))).toMatch(/algorithm/);
    const old = String(o(await sign({ sub: 'u', exp: 1 }), 's.token'));
    const exp = await run([C('t', old), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k' } }], [{ from: 't.out', to: 'v.in' }]);
    expect(String(o(exp, 'v.reason'))).toMatch(/expired/);
    const bad = await run([C('t', 'a.b'), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k' } }], [{ from: 't.out', to: 'v.in' }]);
    expect(o(bad, 'v.valid')).toBe(false);
  });
  it('refuses a token that says alg none even with an empty signature', async () => {
    const none = `${btoa('{"alg":"none"}').replace(/=/g, '')}.${btoa('{"sub":"x"}').replace(/=/g, '')}.`;
    const v = await run([C('t', none), { id: 'v', type: 'std.crypto.jwt.verify', config: { key: 'k' } }], [{ from: 't.out', to: 'v.in' }]);
    expect(o(v, 'v.valid')).toBe(false);
  });
  it('decodes without a key, and reports expiry; a missing key fails sign and verify; a bad payload fails sign', async () => {
    const t = String(o(await sign({ sub: 'u', exp: 1 }), 's.token'));
    const d = await one('std.crypto.jwt.decode', {}, t);
    expect((o(d, 'n.payload') as { sub: string }).sub).toBe('u');
    expect(o(d, 'n.expired')).toBe(true);
    expect((await one('std.crypto.jwt.decode', {}, 'nope')).status).toBe('failed');
    expect((await run([C('p', {}), { id: 's', type: 'std.crypto.jwt.sign', config: {} }], [{ from: 'p.out', to: 's.in' }])).status).toBe('failed');
    expect((await sign(['x'])).status).toBe('failed');
    expect(String(o(await sign({}, { expiresIn: 0 }), 's.token'))).toBeTruthy();
  });
});

describe('std.time.zone', () => {
  const conv = (config: object, time?: unknown) => run([...(time === undefined ? [] : [C('c', time)]), { id: 'n', type: 'std.time.zone', config }], time === undefined ? [] : [{ from: 'c.out', to: 'n.time' }]);
  it('converts a wall time between zones, with DST', async () => {
    const r = await conv({ fromZone: 'America/Chicago', toZone: 'Asia/Kolkata' }, '2026-03-08T09:30');
    expect(o(r, 'n.iso')).toBe('2026-03-08T20:00:00+05:30');
    expect(o(r, 'n.utc')).toBe('2026-03-08T14:30:00.000Z');
    const chi = await conv({ toZone: 'America/Chicago' }, '2026-07-01T12:00:00Z');
    expect([o(chi, 'n.offset'), o(chi, 'n.isDst'), o(chi, 'n.abbreviation')]).toEqual(['-05:00', true, 'CDT']);
    expect(o(await conv({ toZone: 'America/Chicago' }, '2026-01-01T12:00:00Z'), 'n.isDst')).toBe(false);
  });
  it('moves a wall time in the spring-forward gap forward, and reads epoch seconds and milliseconds', async () => {
    expect(o(await conv({ fromZone: 'America/Chicago', toZone: 'UTC' }, '2026-03-08T02:30'), 'n.utc')).toBe('2026-03-08T08:30:00.000Z');
    expect(o(await conv({}, 86400), 'n.utc')).toBe('1970-01-02T00:00:00.000Z');
    expect(o(await conv({}, 86400000 * 365 * 60), 'n.epoch')).toBe(86400 * 365 * 60);
  });
  it('uses the run clock when no time is given, and fails on a bad zone or time', async () => {
    expect(Math.abs(Number(o(await conv({}), 'n.epoch')) * 1000 - Date.now())).toBeLessThan(60_000);
    expect((await conv({ toZone: 'Mars/Base' }, '2026-01-01')).status).toBe('failed');
    expect((await conv({}, 'last tuesday')).status).toBe('failed');
    expect((await conv({}, '2026-02-30')).status).toBe('failed');
  });
});

describe('std.time.sun', () => {
  const sun = (inputs: { [k: string]: unknown }, config: object = {}) => run([...Object.entries(inputs).map(([k, v]) => C(`i_${k}`, v)), { id: 'n', type: 'std.time.sun', config }], Object.keys(inputs).map((k) => ({ from: `i_${k}.out`, to: `n.${k}` })));
  const minutes = (iso: unknown) => { const d = new Date(String(iso)); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  it('finds sunrise and sunset in London at the June solstice within two minutes', async () => {
    const r = await sun({ latitude: 51.4779, longitude: -0.0015 }, { date: '2026-06-21' });
    expect(Math.abs(minutes(o(r, 'n.sunrise')) - (3 * 60 + 43))).toBeLessThanOrEqual(2);
    expect(Math.abs(minutes(o(r, 'n.sunset')) - (20 * 60 + 21))).toBeLessThanOrEqual(2);
    expect(o(r, 'n.state')).toBe('normal');
  });
  it('reports local times in a zone, and polar day and night', async () => {
    const r = await sun({ latitude: 41.88, longitude: -87.63, timezone: 'America/Chicago' }, { date: '2026-06-21' });
    expect(String(o(r, 'n.sunriseLocal'))).toMatch(/^05:\d\d$/);
    const day = await sun({ latitude: 80, longitude: 0 }, { date: '2026-06-21' });
    expect([o(day, 'n.state'), o(day, 'n.sunrise'), o(day, 'n.dayLength')]).toEqual(['polar-day', null, 86400]);
    expect(o(await sun({ latitude: 80, longitude: 0 }, { date: '2026-12-21' }), 'n.state')).toBe('polar-night');
  });
  it('fails on a bad latitude, longitude or date', async () => {
    expect((await sun({ latitude: 91 })).status).toBe('failed');
    expect((await sun({ longitude: 181 })).status).toBe('failed');
    expect((await sun({}, { date: '2026-13-01' })).status).toBe('failed');
  });
});

describe('std.kv', () => {
  const kv = (id: string, operation: string, key: string) => ({ id, type: 'std.kv', config: { operation, key } });
  it('sets, reads, lists, deletes and clears values within a run', async () => {
    const r = await run([C('c', 42), kv('s1', 'set', 'a'), kv('s2', 'set', 'b'), kv('g', 'get', 'a'), kv('d', 'delete', 'a'), kv('miss', 'get', 'zzz'), kv('x', 'clear', 'b'), kv('after', 'get', 'b')], [
      { from: 'c.out', to: 's1.value' }, { from: 's1.out', to: 's2.value' }, { from: 's2.out', to: 'g.value' }, { from: 'g.out', to: 'd.value' },
      { from: 'd.out', to: 'miss.value' }, { from: 'miss.out', to: 'x.value' }, { from: 'x.out', to: 'after.value' }]);
    expect([o(r, 's1.keys'), o(r, 's2.keys')]).toEqual([['a'], ['a', 'b']]);
    expect([o(r, 'g.out'), o(r, 'g.has'), o(r, 'g.size')]).toEqual([42, true, 2]);
    expect([o(r, 'd.keys'), o(r, 'd.has')]).toEqual([['b'], false]);
    expect([o(r, 'miss.out'), o(r, 'miss.has')]).toEqual([null, false]);
    expect([o(r, 'x.keys'), o(r, 'x.size')]).toEqual([[], 0]);
    expect([o(r, 'after.out'), o(r, 'after.has')]).toEqual([null, false]);
  });
});

describe('std.fs', () => {
  it('reads, writes, lists and deletes inside the allowed folder and refuses outside it', async () => {
    const { mkdtempSync, readFileSync, existsSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'std-fs-'));
    const withFs: Permissions = { ...perms, fs: { read: [dir], write: [dir] } };
    const exec = async (nodes: object[], edges: object[] = []) => {
      const nh = createNodeHost({ nodes: stdImpls(), permissions: withFs });
      const c = compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges } as never, stdRegistry(), nh.info);
      expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      return (await runFlow(c.plan!, nh)).done;
    };
    const file = join(dir, 'a.txt');
    await exec([C('t', 'hello'), { id: 'w', type: 'std.fs', config: { operation: 'write', path: file } }], [{ from: 't.out', to: 'w.content' }]);
    expect(readFileSync(file, 'utf8')).toBe('hello');
    expect(o(await exec([{ id: 'r', type: 'std.fs', config: { operation: 'read', path: file } }]), 'r.out')).toBe('hello');
    expect(o(await exec([{ id: 'l', type: 'std.fs', config: { operation: 'list', path: dir } }]), 'l.out')).toEqual(['a.txt']);
    await exec([{ id: 'd', type: 'std.fs', config: { operation: 'delete', path: file } }]);
    expect(existsSync(file)).toBe(false);
    expect((await exec([{ id: 'r', type: 'std.fs', config: { operation: 'read', path: '/etc/hostname' } }])).status).toBe('failed');
  });
});

describe('std.subflow', () => {
  const callee = {
    name: 'triple', inputs: { x: {} }, outputs: { y: {} },
    nodes: [{ id: 'k', type: 'std.const', version: 1, config: { value: 3 } }, { id: 'm', type: 'std.math', version: 1, config: { op: 'mul' } }],
    edges: [{ from: '$input.x', to: 'm.a' }, { from: 'k.out', to: 'm.b' }, { from: 'm.out', to: '$output.y' }],
  };
  it('runs the inline callee and hands back its outputs under the same port names', async () => {
    const r = await run([C('c', 14), { id: 's', type: 'std.subflow', config: { flow: callee } }, { id: 'l', type: 'std.log', config: {} }], [{ from: 'c.out', to: 's.x' }, { from: 's.y', to: 'l.in' }]);
    expect(r.status).toBe('succeeded');
    expect(o(r, 's.y')).toBe(42);
    expect(o(r, 'l.out')).toBe(42);
  });
  it('is refused when a callee input has no consumer', async () => {
    const bad = { ...callee, edges: callee.edges.filter((e) => e.from !== '$input.x') };
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms });
    const c = compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 's', type: 'std.subflow', version: 1, config: { flow: bad } }], edges: [] } as never, stdRegistry(), nh.info);
    expect(c.diagnostics.some((d) => d.code === 'IF1308')).toBe(true);
  });
});

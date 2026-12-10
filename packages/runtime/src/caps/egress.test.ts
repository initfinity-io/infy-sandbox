// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fixtureHost } from '../testing/driver-host.js';
import { startRun } from '../driver/index.js';
import { isBlockedAddress } from './address.js';
import { createEgress } from './egress.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const load = (name: string) => {
  const dir = join(__dirname, '../../corpus/egress', name);
  return { flow: JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')), c: JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as { host: { dns: Record<string, string | string[]>; redirects?: Record<string, string>; allowPrivate?: boolean }; expect: { status: string; error?: Record<string, string> } } };
};
const run = (name: string, extra: object = {}) => {
  const { flow, c } = load(name);
  const r = compile(flow, fixtureRegistry(), HOST);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const connected: string[] = [];
  return { c, connected, done: startRun(r.plan!, fixtureHost({ dns: c.host.dns, redirects: c.host.redirects, allowPrivate: c.host.allowPrivate, connected, ...extra })).done };
};

describe('address classes', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:a00:1', 'garbage'])('blocks %s', (a) => expect(isBlockedAddress(a)).toBe(true));
  it.each(['93.184.216.34', '203.0.113.7', '172.32.0.1', '2606:4700::1111'])('allows %s', (a) => expect(isBlockedAddress(a)).toBe(false));
});

describe('egress corpus', () => {
  for (const name of ['private-range-blocked', 'metadata-address-blocked', 'redirect-into-private', 'undeclared-host-non-interactive']) {
    it(name, async () => {
      const { c, done } = run(name);
      const r = await done;
      expect(r.status).toBe(c.expect.status);
      expect(r.error).toMatchObject(c.expect.error!);
    });
  }
  it('dns-rebinding: connects to the checked address', async () => {
    const { done, connected } = run('dns-rebinding');
    expect((await done).status).toBe('succeeded');
    expect(connected).toEqual(['203.0.113.7']);
  });
  it('allow-private-local-only: local host passes, hosted host fails IF3102', async () => {
    expect((await run('allow-private-local-only').done).status).toBe('succeeded');
    const r = await run('allow-private-local-only', { hostKind: 'hosted' }).done;
    expect(r.error).toMatchObject({ slug: 'egress-blocked', code: 'IF3102' });
  });
});

describe('egress request', () => {
  const t = (redirect?: { status: number; to: string }) => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    return {
      calls,
      transport: {
        resolve: async () => ['203.0.113.7'],
        connect: async (url: URL, _a: string, _h?: object, req?: { method?: string; body?: string }) => {
          calls.push({ url: url.toString(), ...(req?.method ? { method: req.method } : {}), ...(req?.body !== undefined ? { body: req.body } : {}) });
          return calls.length === 1 && redirect ? { status: redirect.status, headers: { location: redirect.to } } : { status: 200, body: 'ok' };
        },
      },
    };
  };
  it('passes the method and body to the first host', async () => {
    const x = t();
    await createEgress(x.transport, { hosts: ['a.test'] })('https://a.test/x', { method: 'POST', body: '{"a":1}' });
    expect(x.calls).toEqual([{ url: 'https://a.test/x', method: 'POST', body: '{"a":1}' }]);
  });
  it('turns a 303 into a GET without a body and keeps both on a 307', async () => {
    const see = t({ status: 303, to: '/y' });
    await createEgress(see.transport, { hosts: ['a.test'] })('https://a.test/x', { method: 'POST', body: 'b' });
    expect(see.calls[1]).toEqual({ url: 'https://a.test/y' });
    const keep = t({ status: 307, to: '/y' });
    await createEgress(keep.transport, { hosts: ['a.test'] })('https://a.test/x', { method: 'POST', body: 'b' });
    expect(keep.calls[1]).toEqual({ url: 'https://a.test/y', method: 'POST', body: 'b' });
  });
  it('never sends the body to another host', async () => {
    const x = t({ status: 307, to: 'https://b.test/y' });
    await createEgress(x.transport, { hosts: ['a.test', 'b.test'] })('https://a.test/x', { method: 'POST', body: 'b' });
    expect(x.calls[1]).toEqual({ url: 'https://b.test/y' });
  });
});

describe('egress address fallback', () => {
  const transport = (listening: string[], tried: string[]) => ({
    resolve: async () => ['::1', '127.0.0.1'],
    connect: async (_u: URL, address: string) => {
      tried.push(address);
      if (!listening.includes(address)) throw new Error('ECONNREFUSED');
      return { status: 200, body: 'ok' };
    },
  });
  it('tries the next checked address when the first refuses (localhost on IPv4 only)', async () => {
    const tried: string[] = [];
    const f = createEgress(transport(['127.0.0.1'], tried), { hosts: ['localhost'], allowPrivate: true });
    expect((await f('http://localhost:11434/v1')).status).toBe(200);
    expect(tried).toEqual(['::1', '127.0.0.1']);
  });
  it('reports the last failure when none accept', async () => {
    const f = createEgress(transport([], []), { hosts: ['localhost'], allowPrivate: true });
    await expect(f('http://localhost:1/')).rejects.toThrow('ECONNREFUSED');
  });
  it('never falls back to a blocked address', async () => {
    const tried: string[] = [];
    const f = createEgress(transport(['127.0.0.1'], tried), { hosts: ['localhost'] });
    await expect(f('http://localhost:1/')).rejects.toMatchObject({ slug: 'egress-blocked' });
    expect(tried).toEqual([]);
  });
});

// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import http from 'node:http';
import { mkdtempSync, readdirSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BlobLimit, createEgress, type Logged } from '@initfinity/runtime';
import { envCredentials, fileBlobs, fileRunStore, nodeTransport, systemClock } from './index.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'infy-host-'));
const bytes = (s: string) => new TextEncoder().encode(s);

describe('host-node', () => {
  it('sleep resolves true after the time and false on abort', async () => {
    expect(await systemClock.sleep(5)).toBe(true);
    const c = new AbortController();
    const p = systemClock.sleep(10_000, c.signal);
    c.abort();
    expect(await p).toBe(false);
  });

  it('file blobs dedupe, enforce the budget and free bytes on release', async () => {
    const dir = tmp();
    const b = fileBlobs(dir, 5);
    const r = await b.put(bytes('abc'), 'text/plain');
    await b.put(bytes('abc'), 'text/plain');
    expect(b.count()).toBe(1);
    expect(new TextDecoder().decode(await b.read(r))).toBe('abc');
    await expect(b.put(bytes('defg'), 'text/plain')).rejects.toBeInstanceOf(BlobLimit);
    b.release!(r);
    await b.put(bytes('defg'), 'text/plain');
    expect(b.count()).toBe(1);
    // `release` removes the old file in the background.
    await vi.waitFor(() => expect(readdirSync(dir)).toHaveLength(1));
  });

  it('concurrent puts cannot overshoot the byte budget', async () => {
    const b = fileBlobs(tmp(), 1000);
    const results = await Promise.allSettled([b.put(new Uint8Array(600).fill(1), 'x/y'), b.put(new Uint8Array(600).fill(2), 'x/y')]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(b.count()).toBe(1);
  });

  it('run store round-trips events and drops a torn last line', async () => {
    const dir = tmp();
    const s = fileRunStore(dir);
    const ev = (seq: number) => ({ type: 'RunStarted', seq, runId: 'r', at: 1 }) as unknown as Logged;
    await s.append('r', ev(0));
    await s.append('r', ev(1));
    appendFileSync(join(dir, 'r.jsonl'), '{"type":"Run');
    expect((await s.load('r')).map((e) => e.seq)).toEqual([0, 1]);
    expect(await s.load('none')).toEqual([]);
    expect(await s.list()).toEqual(['r']);
    await expect(s.append('../x', ev(0))).rejects.toThrow();
  });

  it('credentials come only from INFY_CRED_ entries', async () => {
    const c = envCredentials({ INFY_CRED_API_KEY: 'k', HOME: '/h' });
    expect(await c.resolve('api-key')).toBe('k');
    expect(await c.resolve('HOME')).toBeUndefined();
  });

  it('a credential\'s hosts come from INFY_CRED_<NAME>_HOSTS, and are none without it', async () => {
    const c = envCredentials({ INFY_CRED_API_KEY: 'k', INFY_CRED_API_KEY_HOSTS: 'API.example.com, *.corp.test ,' });
    expect(await c.hosts!('api-key')).toEqual(['api.example.com', '*.corp.test']);
    expect(await envCredentials({ INFY_CRED_API_KEY: 'k' }).hosts!('api-key')).toBeUndefined();
  });

  it('fetches through the egress guard against a real server, pinned to the checked address', async () => {
    const server = http.createServer((req, res) => { res.setHeader('x-host', String(req.headers.host)); res.end('hi'); });
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;
    try {
      const fetchIt = createEgress(nodeTransport, { hosts: ['localhost'], allowPrivate: true });
      const res = await fetchIt(`http://localhost:${port}/`);
      expect(res).toMatchObject({ status: 200, body: 'hi' });
      const blocked = createEgress(nodeTransport, { hosts: ['localhost'] });
      await expect(blocked(`http://localhost:${port}/`)).rejects.toMatchObject({ slug: 'egress-blocked' });
    } finally { server.close(); }
  });
});

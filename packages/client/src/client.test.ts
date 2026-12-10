// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, createClient } from './index.js';
import { render } from '../scripts/render.mjs';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function setup(...answers: Array<Response | Error>) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const queue = [...answers];
  const fetch = vi.fn(async (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (next instanceof Error) throw next;
    return next.clone();
  });
  return { calls, fetch };
}
const FLOW = '2f1b6a52-8d0f-4a46-a2b0-2a3a4a5b6c7d';

describe('generated types', () => {
  it('src/schema.ts is what the generator makes from openapi.json', async () => {
    expect(readFileSync(new URL('./schema.ts', import.meta.url), 'utf8')).toBe(await render());
  });
});

describe('requests', () => {
  it('fills the path, sets the query, the bearer token and the client headers', async () => {
    const { calls, fetch } = setup(json(200, { versions: [] }, { 'x-request-id': 'req1' }));
    const client = createClient({ baseUrl: 'https://x.test', token: 'infy_t', fetch, client: 'mcp', userAgent: 'ua/1' });
    const res = await client.request('get', '/flows/{id}/versions', { params: { path: { id: FLOW }, query: { limit: 5 } } });
    expect(res.data.versions).toEqual([]);
    expect(res.requestId).toBe('req1');
    expect(calls[0]!.url.href).toBe(`https://x.test/api/cli/v1/flows/${FLOW}/versions?limit=5`);
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer infy_t');
    expect(h['X-Initfinity-Client']).toBe('mcp');
    expect(h['User-Agent']).toBe('ua/1');
    expect(calls[0]!.init.redirect).toBe('manual');
  });

  it('sends typed headers and a JSON body, and a per-call token wins', async () => {
    const { calls, fetch } = setup(json(200, { id: FLOW, name: 'n', enabled: false, etag: '"e2"', updatedAt: 'now' }));
    const client = createClient({ baseUrl: 'https://x.test', token: 'infy_a', fetch });
    await client.request('put', '/flows/{id}', { params: { path: { id: FLOW }, header: { 'If-Match': '"e1"' } }, body: { name: 'n' }, token: 'infy_b' });
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h['If-Match']).toBe('"e1"');
    expect(h.Authorization).toBe('Bearer infy_b');
    expect(calls[0]!.init.body).toBe('{"name":"n"}');
  });

  it('encodes path values', async () => {
    const { calls, fetch } = setup(json(200, {}));
    await createClient({ baseUrl: 'https://x.test', fetch }).request('get', '/flows/{id}', { params: { path: { id: 'a/b?c' } } });
    expect(calls[0]!.url.pathname).toBe('/api/cli/v1/flows/a%2Fb%3Fc');
  });

  it('answers 304 without a body', async () => {
    const { fetch } = setup(new Response(null, { status: 304 }));
    const res = await createClient({ baseUrl: 'https://x.test', fetch }).request('get', '/flows/{id}', { params: { path: { id: FLOW } } });
    expect(res.status).toBe(304);
    expect(res.data).toBeUndefined();
  });

  it('works through compile-time checks', async () => {
    const { fetch } = setup(json(200, {}));
    const client = createClient({ baseUrl: 'https://x.test', fetch });
    // @ts-expect-error not a route
    void client.request('get', '/nope').catch(() => undefined);
    // @ts-expect-error the route has no POST
    void client.request('post', '/whoami').catch(() => undefined);
    // @ts-expect-error If-Match is required when replacing a flow
    void client.request('put', '/flows/{id}', { params: { path: { id: FLOW } }, body: {} }).catch(() => undefined);
    // @ts-expect-error the id is required
    void client.request('get', '/flows/{id}', { params: { query: {} } }).catch(() => undefined);
    // @ts-expect-error unknown body field
    void client.request('post', '/flows', { body: { name: 'a', definition: '{}', extra: 1 } }).catch(() => undefined);
    // @ts-expect-error a route without parameters takes none
    void client.request('get', '/whoami', { params: { query: { x: 1 } } }).catch(() => undefined);
    expect(true).toBe(true);
  });
});

describe('failures', () => {
  it('throws the API error with its code, status, body and request id', async () => {
    const { fetch } = setup(json(412, { error: { code: 'precondition_failed', message: 'The flow changed' } }, { 'x-request-id': 'r9', etag: '"e9"' }));
    const err = await createClient({ baseUrl: 'https://x.test', fetch })
      .request('put', '/flows/{id}', { params: { path: { id: FLOW }, header: { 'If-Match': '"e1"' } }, body: {} })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect([e.kind, e.status, e.code, e.message, e.requestId, e.headers?.get('etag'), e.retryable]).toEqual(['http', 412, 'precondition_failed', 'The flow changed', 'r9', '"e9"', false]);
  });

  it('refuses redirects, so a token is not forwarded', async () => {
    const { fetch } = setup(new Response(null, { status: 302, headers: { location: 'https://evil.test' } }));
    const e = (await createClient({ baseUrl: 'https://x.test', token: 't', fetch }).request('get', '/whoami').catch((x: unknown) => x)) as ApiError;
    expect(e.kind).toBe('redirect');
    expect(e.status).toBe(302);
  });

  it('reports an oversized answer and a lost connection', async () => {
    const big = setup(new Response('x'.repeat(50)));
    const a = (await createClient({ baseUrl: 'https://x.test', fetch: big.fetch, maxBodyChars: 10 }).request('get', '/whoami').catch((x: unknown) => x)) as ApiError;
    expect(a.kind).toBe('too_large');
    const down = setup(new TypeError('connect ECONNREFUSED'));
    const b = (await createClient({ baseUrl: 'https://x.test', fetch: down.fetch }).request('get', '/whoami').catch((x: unknown) => x)) as ApiError;
    expect([b.kind, b.retryable, b.message]).toEqual(['network', true, 'Could not reach the Initfinity API (connect ECONNREFUSED)']);
  });

  it('hands error answers back when lenient', async () => {
    const { fetch } = setup(json(400, { error: 'authorization_pending' }));
    const res = await createClient({ baseUrl: 'https://x.test', fetch }).request('post', '/auth/token', {
      body: { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: 'd' },
      lenient: true,
    });
    expect(res.status).toBe(400);
    expect((res.data as { error?: unknown } | undefined)?.error).toBe('authorization_pending');
  });
});

describe('idempotency keys', () => {
  it('repeats a keyed request after a lost connection or a 5xx, with the same key, and tells the caller', async () => {
    const { calls, fetch } = setup(new TypeError('reset'), json(503, { error: { code: 'unavailable', message: 'down' } }), json(201, { id: FLOW, name: 'n', enabled: false, etag: '"e"', updatedAt: 'now' }));
    const sleeps: number[] = [];
    const onRetry = vi.fn();
    const res = await createClient({ baseUrl: 'https://x.test', fetch, sleep: async (ms) => void sleeps.push(ms), onRetry }).request('post', '/flows', {
      body: { name: 'n', definition: '{}' },
      idempotencyKey: 'k1',
    });
    expect(res.status).toBe(201);
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => (c.init.headers as Record<string, string>)['Idempotency-Key'] === 'k1')).toBe(true);
    expect(sleeps).toEqual([500, 1500]);
    expect(onRetry.mock.calls.map((c) => [c[1], c[2]])).toEqual([[2, 3], [3, 3]]);
  });

  it('does not repeat a client error, or a request without a key', async () => {
    const bad = setup(json(400, { error: { code: 'invalid_request', message: 'no' } }));
    await expect(createClient({ baseUrl: 'https://x.test', fetch: bad.fetch }).request('post', '/flows', { body: { name: 'n', definition: '{}' }, idempotencyKey: 'k' })).rejects.toBeInstanceOf(ApiError);
    expect(bad.calls).toHaveLength(1);
    const down = setup(new TypeError('reset'));
    await expect(createClient({ baseUrl: 'https://x.test', fetch: down.fetch }).request('get', '/whoami')).rejects.toBeInstanceOf(ApiError);
    expect(down.calls).toHaveLength(1);
  });

  it('gives up after three attempts', async () => {
    const { calls, fetch } = setup(json(502, { error: { code: 'unavailable', message: 'bad gateway' } }));
    await expect(createClient({ baseUrl: 'https://x.test', fetch, sleep: async () => undefined }).request('post', '/flows', { body: { name: 'n', definition: '{}' }, idempotencyKey: 'k' })).rejects.toMatchObject({ status: 502 });
    expect(calls).toHaveLength(3);
  });
});

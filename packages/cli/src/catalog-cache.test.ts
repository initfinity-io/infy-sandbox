// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Catalog } from '@initfinity/catalog';
import { catalogCacheFile, catalogOrigin, fetchCatalog } from './catalog-cache.js';
import { EMBEDDED_CATALOGS, loadProjectCatalog } from './catalog.js';
import { createRegistry } from './commands/index.js';
import { memoryFs } from './fs.js';
import { TEST_CATALOG, testContext } from './testing.js';

const API = 'https://initfinity.io';
const at = (generatedAt: string, revision: string, extra = 0): Catalog => ({ ...TEST_CATALOG, generatedAt, catalogRevision: revision, nodes: [...TEST_CATALOG.nodes, ...Array.from({ length: extra }, (_, i) => ({ ...TEST_CATALOG.nodes[0], typeKey: `extra-${i}` }))] });
const bundled = at('2026-01-01T00:00:00.000Z', 'aaaaaaaaaaaaaaaa');
const newer = at('2026-06-01T00:00:00.000Z', 'bbbbbbbbbbbbbbbb', 1);

const json = (c: Catalog, etag = '"v1"') => new Response(JSON.stringify(c), { status: 200, headers: { etag, 'content-type': 'application/json' } });
const cacheFile = catalogCacheFile({}, 'linux', API, 'en', '/home/u');

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[EMBEDDED_CATALOGS];
});
const embed = () => ((globalThis as Record<string, unknown>)[EMBEDDED_CATALOGS] = { en: bundled });
const deps = (files: Record<string, string>, over: Partial<Parameters<typeof loadProjectCatalog>[0]> = {}) => ({
  fs: memoryFs(files),
  env: { XDG_CACHE_HOME: '/cache' } as Record<string, string>,
  cwd: '/p',
  apiUrl: () => API,
  platform: 'linux' as const,
  now: () => Date.parse('2026-06-02T00:00:00.000Z'),
  ...over,
});

describe('catalog refresh', () => {
  it('keeps the cache per host and language', () => {
    expect(cacheFile).toBe(path.join('/home/u/.cache/initfinity/catalog/initfinity.io/catalog.en.json'));
    expect(catalogCacheFile({ LOCALAPPDATA: 'C:\\L' }, 'win32', 'http://localhost:8787', 'de', 'C:\\h')).toContain('localhost_8787');
  });

  it('fetches, sends the etag back, and accepts 304', async () => {
    const seen: (string | null)[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push(new Headers(init.headers).get('if-none-match'));
      return seen.length === 1 ? json(newer) : new Response(null, { status: 304 });
    }) as unknown as typeof fetch;
    const first = await fetchCatalog({ fetch: f, apiUrl: API, lang: 'en' });
    expect(first).toMatchObject({ status: 'updated', etag: '"v1"' });
    expect(await fetchCatalog({ fetch: f, apiUrl: API, lang: 'en', etag: '"v1"' })).toEqual({ status: 'unchanged' });
    expect(seen).toEqual([null, '"v1"']);
  });

  it('reports a site that answers with its web page, or an error status', async () => {
    const html = (async () => new Response('<!doctype html><title>app</title>', { status: 200 })) as unknown as typeof fetch;
    await expect(fetchCatalog({ fetch: html, apiUrl: API, lang: 'en' })).rejects.toMatchObject({ code: 'NETWORK' });
    const gone = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    await expect(fetchCatalog({ fetch: gone, apiUrl: API, lang: 'en' })).rejects.toMatchObject({ code: 'NETWORK' });
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    await expect(fetchCatalog({ fetch: down, apiUrl: API, lang: 'en' })).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('uses the bundled catalog and never touches the network unless "latest" is set', async () => {
    embed();
    let calls = 0;
    const fetch = (async () => (calls++, json(newer))) as unknown as typeof globalThis.fetch;
    const c = await loadProjectCatalog(deps({}, { fetch }));
    expect(c.catalogRevision).toBe(bundled.catalogRevision);
    expect(catalogOrigin(c)).toBe('bundled');
    expect(calls).toBe(0);
  });

  it('with "latest" fetches once, caches, then reuses the cache for a day', async () => {
    embed();
    let calls = 0;
    const fetch = (async () => (calls++, json(newer))) as unknown as typeof globalThis.fetch;
    const files = { '/p/initfinity.json': '{"catalog":"latest"}' };
    const d = deps(files, { fetch });
    const first = await loadProjectCatalog(d);
    expect(first.catalogRevision).toBe(newer.catalogRevision);
    expect(catalogOrigin(first)).toBe('cache');
    expect(calls).toBe(1);
    const again = await loadProjectCatalog({ ...d, now: () => d.now() + 3600_000 });
    expect(again.catalogRevision).toBe(newer.catalogRevision);
    expect(calls).toBe(1);
    await loadProjectCatalog({ ...d, now: () => d.now() + 2 * 86_400_000 });
    expect(calls).toBe(2);
  });

  it('with "latest" falls back silently to the bundled catalog when offline, and ignores an older refreshed one', async () => {
    embed();
    const files = { '/p/initfinity.json': '{"catalog":"latest"}' };
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof globalThis.fetch;
    expect(catalogOrigin(await loadProjectCatalog(deps(files, { fetch: down })))).toBe('bundled');
    const older = (async () => json(at('2025-01-01T00:00:00.000Z', 'cccccccccccccccc'))) as unknown as typeof globalThis.fetch;
    expect((await loadProjectCatalog(deps(files, { fetch: older }))).catalogRevision).toBe(bundled.catalogRevision);
  });

  it('does not use a cache written for another API address', async () => {
    embed();
    const files = { '/p/initfinity.json': '{"catalog":"latest"}' };
    const f = deps(files, { fetch: (async () => json(newer)) as unknown as typeof globalThis.fetch });
    await loadProjectCatalog(f);
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof globalThis.fetch;
    const other = await loadProjectCatalog({ ...f, fs: f.fs, apiUrl: () => 'https://staging.example.com', fetch: offline });
    expect(catalogOrigin(other)).toBe('bundled');
  });
});

describe('catalog update', () => {
  const reg = createRegistry();
  it('downloads into the cache and reports unchanged the second time', async () => {
    const ctx = testContext({});
    ctx.env = { XDG_CACHE_HOME: '/cache' };
    let n = 0;
    ctx.fetch = (async (_u: string, init: RequestInit) => (n++ === 0 ? json(newer) : new Response(null, { status: 304, headers: { etag: (init.headers as Record<string, string>)['if-none-match'] } }))) as unknown as typeof fetch;
    const a = (await reg.run(['catalog', 'update'], ctx)).envelope as { data: Record<string, unknown> };
    expect(a.data).toMatchObject({ status: 'updated', nodes: newer.nodes.length, revision: 'bbbbbbbbbbbbbbbb' });
    expect(await ctx.fs.exists(a.data.cache as string)).toBe(true);
    const b = (await reg.run(['catalog', 'update'], ctx)).envelope as { data: Record<string, unknown> };
    expect(b.data.status).toBe('unchanged');
  });

  it('fails clearly without network access', async () => {
    const r = await reg.run(['catalog', 'update'], testContext({}));
    expect(r.exit).not.toBe(0);
  });
});

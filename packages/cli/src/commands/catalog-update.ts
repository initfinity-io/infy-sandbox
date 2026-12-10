// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { DEFAULT_API_URL, resolveApiUrl } from '../api.js';
import { catalogCacheFile, fetchCatalog, readCatalogCache, writeCatalogCache } from '../catalog-cache.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';

export default defineCommand({
  path: ['catalog', 'update'],
  summary: 'Download the current node catalog into the local cache',
  description:
    'Fetches the node catalog the server publishes (<api>/cli/catalog.json, or catalog.<lang>.json) and stores it in your cache directory, using ETags so an unchanged catalog costs one small request. Commands use the cached copy only when initfinity.json sets "catalog": "latest" (they then also refresh it once a day by themselves); the bundled catalog stays the default so results do not change underneath you. Needs no sign-in.',
  examples: [
    { cmd: 'initfinity catalog update', why: 'Refresh the cached catalog now' },
    { cmd: 'initfinity catalog update --api-url https://staging.example.com', why: 'Fetch from another server' },
  ],
  input: z.object({
    'api-url': z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, a profile, or INITFINITY_API_URL)` }),
    lang: z.string().regex(/^[a-z]{2}$/).optional().meta({ description: 'Catalog language (default INITFINITY_LANG, else en)' }),
  }),
  output: z.object({
    status: z.enum(['updated', 'unchanged']),
    source: z.string(),
    lang: z.string(),
    nodes: z.number(),
    revision: z.string(),
    appVersion: z.string(),
    generatedAt: z.string(),
    cache: z.string(),
  }),
  errors: ['NETWORK'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const lang = input.lang ?? ctx.env.INITFINITY_LANG ?? 'en';
    const fetchFn = ctx.fetch;
    if (!fetchFn) throw new CliError('NETWORK', 'Network access is not available here');
    const file = catalogCacheFile(ctx.env, process.platform, apiUrl, lang);
    const existing = await readCatalogCache(ctx.fs, file, apiUrl);
    const got = await fetchCatalog({ fetch: fetchFn, apiUrl, lang, etag: existing?.etag, signal: ctx.signal });
    const catalog = got.status === 'updated' ? got.catalog : existing!.catalog;
    await writeCatalogCache(ctx.fs, file, { apiUrl, etag: got.status === 'updated' ? got.etag : existing?.etag, fetchedAt: new Date(ctx.now?.() ?? Date.now()).toISOString(), catalog });
    return {
      status: got.status === 'updated' && existing?.catalog.catalogRevision === catalog.catalogRevision ? ('unchanged' as const) : got.status,
      source: `${apiUrl}/cli/${lang === 'en' ? 'catalog.json' : `catalog.${lang}.json`}`,
      lang: catalog.lang,
      nodes: catalog.nodes.length,
      revision: catalog.catalogRevision,
      appVersion: catalog.appVersion,
      generatedAt: catalog.generatedAt,
      cache: file,
    };
  },
  render: (d) => `${d.status}: ${d.nodes} nodes (${d.lang}), revision ${d.revision}, app ${d.appVersion}\nsource ${d.source}\ncache  ${d.cache}`,
});

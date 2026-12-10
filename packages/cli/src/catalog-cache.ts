// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import os from 'node:os';
import path from 'node:path';
import { parseCatalog, type Catalog } from '@initfinity/catalog';
import { CliError } from './errors.js';
import type { FileSystem } from './fs.js';

type Env = Readonly<Record<string, string | undefined>>;

/** A refreshed catalog is looked at again after this long when `"catalog": "latest"` is set. */
export const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** `doctor` warns when the catalog in use was generated longer ago than this. */
export const CATALOG_STALE_DAYS = 90;

interface CacheEntry {
  /** The API address it came from, so a staging catalog never stands in for production. */
  apiUrl: string;
  etag?: string;
  fetchedAt: string;
  catalog: Catalog;
}

const ORIGINS = new WeakMap<Catalog, 'bundled' | 'cache'>();
/** Where the catalog in use came from. Extra catalogs keep the origin of the base they extend. */
export const catalogOrigin = (catalog: Catalog): 'bundled' | 'cache' => ORIGINS.get(catalog) ?? 'bundled';
export const markCatalogOrigin = (catalog: Catalog, origin: 'bundled' | 'cache'): Catalog => (ORIGINS.set(catalog, origin), catalog);

export function catalogCacheFile(env: Env, platform: NodeJS.Platform, apiUrl: string, lang: string, home = os.homedir()): string {
  const base = platform === 'win32' ? (env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')) : (env.XDG_CACHE_HOME ?? path.join(home, '.cache'));
  const host = new URL(apiUrl).host.replace(/[^a-z0-9.-]/gi, '_');
  return path.join(base, 'initfinity', 'catalog', host, `catalog.${lang}.json`);
}

export async function readCatalogCache(fs: FileSystem, file: string, apiUrl: string): Promise<CacheEntry | undefined> {
  try {
    if (!(await fs.exists(file))) return undefined;
    const entry = JSON.parse(await fs.readText(file)) as CacheEntry;
    const parsed = parseCatalog(entry.catalog);
    if (entry.apiUrl !== apiUrl || !parsed.ok) return undefined;
    return { ...entry, catalog: parsed.catalog };
  } catch {
    return undefined; // a damaged cache is just a cache miss
  }
}

export type CatalogFetch = { status: 'unchanged' } | { status: 'updated'; catalog: Catalog; etag?: string };

/** Fetches `<apiUrl>/cli/catalog[.lang].json`. A host that answers with its web page instead of a catalog is reported as missing. */
export async function fetchCatalog(opts: { fetch: typeof fetch; apiUrl: string; lang: string; etag?: string; signal?: AbortSignal; timeoutMs?: number }): Promise<CatalogFetch> {
  const url = `${opts.apiUrl}/cli/${opts.lang === 'en' ? 'catalog.json' : `catalog.${opts.lang}.json`}`;
  const signal = AbortSignal.any([...(opts.signal ? [opts.signal] : []), AbortSignal.timeout(opts.timeoutMs ?? 10_000)]);
  let res: Response;
  try {
    res = await opts.fetch(url, { signal, headers: { accept: 'application/json', 'user-agent': 'initfinity-cli', ...(opts.etag ? { 'if-none-match': opts.etag } : {}) } });
  } catch (err) {
    const why = err instanceof Error ? (err.name === 'TimeoutError' || err.name === 'AbortError' ? 'timed out' : err.message) : String(err);
    throw new CliError('NETWORK', `Could not reach ${opts.apiUrl}: ${why}`, { cause: err, hint: 'Check --api-url, or work offline with the bundled catalog.' });
  }
  if (res.status === 304) return { status: 'unchanged' };
  if (!res.ok) throw new CliError('NETWORK', `${url} answered ${res.status}`, { hint: 'That server does not publish a node catalog for this language.' });
  const parsed = parseCatalog(await res.json().catch(() => null));
  if (!parsed.ok) throw new CliError('NETWORK', `${url} did not return a node catalog`, { hint: 'That server does not publish one.' });
  return { status: 'updated', catalog: parsed.catalog, etag: res.headers.get('etag') ?? undefined };
}

export async function writeCatalogCache(fs: FileSystem, file: string, entry: CacheEntry): Promise<void> {
  await fs.writeFile(file, JSON.stringify(entry));
}

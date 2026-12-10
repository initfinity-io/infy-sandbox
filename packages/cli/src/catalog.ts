// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCatalog, type Catalog } from '@initfinity/catalog';
import { CliError } from './errors.js';
import type { FileSystem } from './fs.js';

/**
 * Catalogs compiled into a single-file binary, by language (`en`, `de`...). Set by the binary entry point, which
 * is the only place that can embed the JSON; it is undefined everywhere else.
 */
export const EMBEDDED_CATALOGS = '__INITFINITY_CATALOGS__';

/** Folders that may hold `catalog*.json`: the catalog package in a workspace or `node_modules`, then `data/` beside the published bundle. */
function catalogDirs(): string[] {
  const dirs: string[] = [];
  try {
    dirs.push(path.join(path.dirname(createRequire(import.meta.url).resolve('@initfinity/catalog/package.json')), 'data'));
  } catch {
    /* not installed as a package; the published CLI ships its own copy */
  }
  dirs.push(fileURLToPath(new URL('../../data/', import.meta.url)));
  return dirs;
}

/** Reads the catalog shipped next to `@initfinity/catalog`, or beside the published bundle. `lang` picks `catalog.<lang>.json` when present. */
export async function loadInstalledCatalog(fs: FileSystem, lang = 'en'): Promise<Catalog> {
  const embedded = (globalThis as Record<string, unknown>)[EMBEDDED_CATALOGS] as Record<string, Catalog> | undefined;
  const hit = embedded?.[lang] ?? embedded?.en;
  if (hit) return hit;
  const dirs = catalogDirs();
  const candidates = lang === 'en' ? ['catalog.json'] : [`catalog.${lang}.json`, 'catalog.json'];
  for (const name of candidates) for (const dir of dirs) {
    const file = path.join(dir, name);
    if (!(await fs.exists(file))) continue;
    // The shipped catalog is generated and validated when the catalog package is built, so start-up only
    // checks its shape; full validation (about 10 ms) is kept for files users bring (`extraCatalogs`).
    const raw = JSON.parse(await fs.readText(file)) as Catalog;
    if (raw?.catalogSchema !== 1 || !Array.isArray(raw.nodes)) throw new CliError('CATALOG_MISSING', `Catalog ${name} has an unexpected shape`);
    return raw;
  }
  throw new CliError('CATALOG_MISSING', 'No catalog.json found in @initfinity/catalog', {
    hint: 'Reinstall the CLI.',
  });
}

const EXTRA_KEYS = new WeakMap<Catalog, ReadonlySet<string>>();

/** True when the node type came from a project-local catalog (`extraCatalogs`) rather than the shipped one. */
export const isExtraNode = (catalog: Catalog, typeKey: string): boolean => EXTRA_KEYS.get(catalog)?.has(typeKey) ?? false;

/** Adds project-local catalogs (plugin or custom nodes). A type key that already exists is an error. */
export async function loadExtraCatalogs(fs: FileSystem, base: Catalog, files: readonly string[]): Promise<Catalog> {
  const nodes = [...base.nodes];
  const seen = new Set(nodes.map((n) => n.typeKey));
  const extra = new Set<string>();
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(await fs.readText(file));
    } catch (err) {
      throw new CliError('CONFIG_INVALID', `Cannot read extra catalog ${file}`, { pointer: file, cause: err });
    }
    const parsed = parseCatalog(raw);
    if (!parsed.ok) throw new CliError('CONFIG_INVALID', `${file}: ${parsed.errors[0]}`, { pointer: file });
    for (const n of parsed.catalog.nodes) {
      if (seen.has(n.typeKey)) throw new CliError('CONFIG_INVALID', `${file}: node type "${n.typeKey}" already exists in the catalog`, { pointer: file });
      seen.add(n.typeKey);
      extra.add(n.typeKey);
      nodes.push(n);
    }
  }
  const merged = { ...base, nodes };
  EXTRA_KEYS.set(merged, extra);
  return merged;
}

export interface LoadCatalogDeps {
  fs: FileSystem;
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** The API address catalogs are refreshed from. */
  apiUrl: () => string;
  now?: () => number;
  platform?: NodeJS.Platform;
}

/**
 * The catalog commands use: the bundled snapshot, or with `"catalog": "latest"` in initfinity.json the newest
 * refreshed copy from the cache (looked at again at most once a day, with a short timeout, and a failure is
 * silent: the bundled catalog is always there). Project-local `extraCatalogs` are merged in last.
 */
export async function loadProjectCatalog(deps: LoadCatalogDeps): Promise<Catalog> {
  const { findConfig } = await import('./config.js');
  const cache = await import('./catalog-cache.js');
  const lang = deps.env.INITFINITY_LANG ?? 'en';
  let base = cache.markCatalogOrigin(await loadInstalledCatalog(deps.fs, lang), 'bundled');
  const found = await findConfig(deps.fs, deps.cwd);
  if (found.config.catalog === 'latest') {
    const apiUrl = deps.apiUrl();
    const file = cache.catalogCacheFile(deps.env, deps.platform ?? process.platform, apiUrl, base.lang);
    let entry = await cache.readCatalogCache(deps.fs, file, apiUrl);
    const now = (deps.now ?? Date.now)();
    if (deps.fetch && (!entry || now - Date.parse(entry.fetchedAt) > cache.CATALOG_MAX_AGE_MS)) {
      try {
        const got = await cache.fetchCatalog({ fetch: deps.fetch, apiUrl, lang: base.lang, etag: entry?.etag, signal: deps.signal, timeoutMs: 3000 });
        const next = { apiUrl, etag: got.status === 'updated' ? got.etag : entry?.etag, fetchedAt: new Date(now).toISOString(), catalog: got.status === 'updated' ? got.catalog : entry!.catalog };
        await cache.writeCatalogCache(deps.fs, file, next);
        entry = next;
      } catch {
        /* offline or the server publishes no catalog: keep what we have */
      }
    }
    if (entry && Date.parse(entry.catalog.generatedAt) >= Date.parse(base.generatedAt)) base = cache.markCatalogOrigin(entry.catalog, 'cache');
  }
  if (!found.config.extraCatalogs?.length) return base;
  const merged = await loadExtraCatalogs(deps.fs, base, found.config.extraCatalogs.map((f) => path.resolve(found.dir, f)));
  return cache.markCatalogOrigin(merged, cache.catalogOrigin(base));
}

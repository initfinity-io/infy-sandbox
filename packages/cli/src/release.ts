// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createHash } from 'node:crypto';
import { chmod, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './errors.js';
import { parsePublicKey, verifyMinisign } from './minisign.js';
import { parseVersion } from './semver.js';

export const PACKAGE_NAME = 'initfinity';
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org';
export const DEFAULT_RELEASE_BASE = 'https://github.com/initfinity-io/infy/releases/download';
export type ReleaseChannel = 'stable' | 'next';
export type Fetch = typeof fetch;

/** What the registry calls each channel. */
export const DIST_TAG: Record<ReleaseChannel, string> = { stable: 'latest', next: 'next' };

function networkError(what: string, err: unknown): CliError {
  const reason = err instanceof Error ? (err.name === 'TimeoutError' || err.name === 'AbortError' ? 'timed out' : err.message) : String(err);
  return new CliError('NETWORK', `${what}: ${reason}`, { cause: err });
}

/** Rejects anything but https, or http to a local machine (used by tests and mirrors on loopback). */
export function checkRemoteUrl(text: string, flag: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new CliError('USAGE_INVALID_VALUE', `${flag} is not a URL`, { pointer: flag });
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new CliError('USAGE_INVALID_VALUE', `${flag} must be an https URL (http is allowed only for localhost)`, { pointer: flag });
  }
  return text.replace(/\/+$/, '');
}

export interface LatestOptions {
  fetch: Fetch;
  registry?: string;
  channel?: ReleaseChannel;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** The version a channel points at, or null when the package (or the tag) is not published yet. */
export async function fetchLatestVersion(opts: LatestOptions): Promise<string | null> {
  const registry = (opts.registry ?? DEFAULT_REGISTRY).replace(/\/+$/, '');
  const tag = DIST_TAG[opts.channel ?? 'stable'];
  const signal = AbortSignal.any([...(opts.signal ? [opts.signal] : []), AbortSignal.timeout(opts.timeoutMs ?? 5000)]);
  const get = async (url: string, accept: string) => {
    try {
      return await opts.fetch(url, { signal, headers: { accept, 'user-agent': `${PACKAGE_NAME}-cli` } });
    } catch (err) {
      throw networkError('Could not reach the package registry', err);
    }
  };
  const read = async (res: Response): Promise<unknown> => {
    try {
      return await res.json();
    } catch (err) {
      throw networkError('The package registry sent an unreadable answer', err);
    }
  };
  const pick = (tags: unknown): string | null => {
    const v = tags && typeof tags === 'object' ? (tags as Record<string, unknown>)[tag] : undefined;
    return typeof v === 'string' && parseVersion(v) ? v : null;
  };

  const tagsRes = await get(`${registry}/-/package/${PACKAGE_NAME}/dist-tags`, 'application/json');
  if (tagsRes.ok) return pick(await read(tagsRes));
  if (tagsRes.status !== 404) throw new CliError('NETWORK', `The package registry answered ${tagsRes.status}`);
  // Mirrors often lack the dist-tags endpoint; the package document always has the tags.
  const docRes = await get(`${registry}/${PACKAGE_NAME}`, 'application/vnd.npm.install-v1+json');
  if (docRes.status === 404) return null;
  if (!docRes.ok) throw new CliError('NETWORK', `The package registry answered ${docRes.status}`);
  const doc = (await read(docRes)) as { 'dist-tags'?: unknown };
  return pick(doc['dist-tags']);
}

/** `sha256sum` format: `<64 hex>  <name>` (a `*` before the name marks binary mode). */
export function parseChecksums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim());
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

export interface DownloadOptions {
  fetch: Fetch;
  /** Base URL that holds `v<version>/...`; defaults to the GitHub release location. */
  releaseBase?: string;
  version: string;
  asset: string;
  keys: readonly string[];
  signal?: AbortSignal;
  /** Largest download accepted, in bytes. */
  maxBytes?: number;
}

/** Downloads the asset and returns its bytes only when the signed checksums list this exact file. */
export async function downloadVerified(opts: DownloadOptions): Promise<Uint8Array> {
  if (opts.keys.length === 0) {
    throw new CliError('UPGRADE_FAILED', 'This build has no release signing key, so it cannot verify a download', {
      hint: 'Install the new version with your package manager or from the releases page instead.',
    });
  }
  const keys = opts.keys.map((k) => parsePublicKey(k));
  const base = `${(opts.releaseBase ?? DEFAULT_RELEASE_BASE).replace(/\/+$/, '')}/v${opts.version}`;
  const get = async (name: string, limit: number): Promise<Uint8Array> => {
    let res: Response;
    try {
      res = await opts.fetch(`${base}/${name}`, { signal: opts.signal, headers: { 'user-agent': `${PACKAGE_NAME}-cli` } });
    } catch (err) {
      throw networkError(`Could not download ${name}`, err);
    }
    if (res.status === 404) {
      throw new CliError('NOT_FOUND', `${name} is not part of release ${opts.version} yet`, { hint: 'The release may still be uploading; try again in a few minutes.' });
    }
    if (!res.ok) throw new CliError('NETWORK', `Downloading ${name} answered ${res.status}`);
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > limit) throw new CliError('UPGRADE_FAILED', `${name} is larger than the ${limit} byte limit`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > limit) throw new CliError('UPGRADE_FAILED', `${name} is larger than the ${limit} byte limit`);
    return bytes;
  };

  const checksums = await get('checksums.txt', 1024 * 1024);
  const signature = new TextDecoder().decode(await get('checksums.txt.minisig', 16 * 1024));
  const verdict = verifyMinisign(checksums, signature, keys);
  if (!verdict.ok) throw new CliError('INTEGRITY_FAILED', `Release checksums are not trusted: ${verdict.reason}`);
  // The signed comment names the release, so an old signed file cannot be replayed under a newer version.
  if (verdict.trustedComment !== `${PACKAGE_NAME} ${opts.version}`) {
    throw new CliError('INTEGRITY_FAILED', `The signed checksums are for "${verdict.trustedComment}", not release ${opts.version}`);
  }
  const expected = parseChecksums(new TextDecoder().decode(checksums)).get(opts.asset);
  if (!expected) throw new CliError('NOT_FOUND', `The signed checksums do not list ${opts.asset}`, { hint: 'No binary was published for this platform.' });
  const bytes = await get(opts.asset, opts.maxBytes ?? 300 * 1024 * 1024);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) throw new CliError('INTEGRITY_FAILED', `${opts.asset} does not match its signed checksum`);
  return bytes;
}

/**
 * Replaces the file at `target` with `bytes`. The new file is written beside it and renamed over it, so a failure
 * leaves the old binary in place. Windows cannot overwrite a running exe, so the old one is moved aside first.
 */
export async function replaceBinary(target: string, bytes: Uint8Array, platform: NodeJS.Platform = process.platform): Promise<void> {
  const fresh = `${target}.new-${process.pid}`;
  const aside = `${target}.old`;
  try {
    await writeFile(fresh, bytes, { mode: 0o755 });
    await chmod(fresh, 0o755);
    if (platform === 'win32') {
      await rm(aside, { force: true }).catch(() => undefined);
      await rename(target, aside);
      try {
        await rename(fresh, target);
      } catch (err) {
        await rename(aside, target).catch(() => undefined);
        throw err;
      }
    } else {
      await rename(fresh, target);
    }
  } catch (err) {
    await rm(fresh, { force: true }).catch(() => undefined);
    const code = (err as { code?: string }).code;
    throw new CliError('UPGRADE_FAILED', `Could not replace ${path.basename(target)}: ${err instanceof Error ? err.message : String(err)}`, {
      hint: code === 'EACCES' || code === 'EPERM' ? `Check that you can write to ${path.dirname(target)}, or update with the tool that installed it.` : undefined,
      cause: err,
    });
  }
}



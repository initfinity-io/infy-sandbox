// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createHash, sign } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// A throwaway release key. The mocked key list below is what the command trusts in these tests.
const signer = await vi.hoisted(async () => {
  const { generateKeyPairSync, randomBytes } = await import('node:crypto');
  const make = () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    const keyId = randomBytes(8);
    return { privateKey, raw, keyId, pub: Buffer.concat([Buffer.from('Ed'), keyId, raw]).toString('base64') };
  };
  return { main: make(), other: make() };
});
vi.mock('./release-keys.js', () => ({ RELEASE_PUBLIC_KEYS: [signer.main.pub] }));

import upgrade from './commands/self-update.js';
import doctor from './commands/doctor.js';
import { assetName, detectChannel, type InstallInfo } from './install.js';
import { parsePublicKey, verifyMinisign } from './minisign.js';
import { DEFAULT_RELEASE_BASE, checkRemoteUrl, downloadVerified, fetchLatestVersion, parseChecksums, replaceBinary } from './release.js';
import { compareVersions } from './semver.js';
import { testContext } from './testing.js';
import { CLI_VERSION } from './version.js';
import { Registry } from './registry.js';

type Key = typeof signer.main;

/** Signs the way `minisign -S -t <comment>` does (prehashed, BLAKE2b-512), so the verifier is tested against the format. */
function minisign(data: Uint8Array, key: Key, comment: string, prehashed = true): string {
  const message = prehashed ? createHash('blake2b512').update(data).digest() : Buffer.from(data);
  const sig = sign(null, message, key.privateKey);
  const header = Buffer.concat([Buffer.from(prehashed ? 'ED' : 'Ed'), key.keyId, sig]);
  const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), key.privateKey);
  return `untrusted comment: signature\n${header.toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`;
}

const ASSET = 'initfinity-9.9.9-linux-x64';
const BINARY = new TextEncoder().encode('#!new-binary');
const checksumsFor = (bytes: Uint8Array, name = ASSET) => new TextEncoder().encode(`${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`);

interface FakeOptions {
  registry?: Record<string, unknown> | 'down' | '404' | '500';
  tags?: Record<string, unknown> | '404';
  files?: Record<string, Uint8Array | string>;
  seen?: string[];
}

/** Stands in for the registry and the release host. */
function fakeFetch(o: FakeOptions): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    o.seen?.push(url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('/-/package/')) {
      if (o.registry === 'down') throw new TypeError('fetch failed');
      if (o.tags === '404' || o.tags === undefined) return new Response('', { status: 404 });
      return json(o.tags);
    }
    if (url.endsWith('/initfinity')) {
      if (o.registry === 'down') throw new TypeError('fetch failed');
      if (o.registry === '404' || o.registry === undefined) return new Response('', { status: 404 });
      if (o.registry === '500') return new Response('', { status: 500 });
      return json({ 'dist-tags': o.registry });
    }
    const name = url.split('/').pop() as string;
    const file = o.files?.[name];
    if (file === undefined) return new Response('', { status: 404 });
    return new Response(file as BodyInit, { status: 200 });
  }) as typeof fetch;
}

function release(version = '9.9.9', opts: { bytes?: Uint8Array; key?: Key; comment?: string; listed?: string } = {}) {
  const bytes = opts.bytes ?? BINARY;
  const checksums = checksumsFor(BINARY, opts.listed ?? `initfinity-${version}-linux-x64`);
  return {
    bytes,
    files: {
      'checksums.txt': checksums,
      'checksums.txt.minisig': minisign(checksums, opts.key ?? signer.main, opts.comment ?? `initfinity ${version}`),
      [`initfinity-${version}-linux-x64`]: bytes,
    } as Record<string, Uint8Array | string>,
  };
}

const LINUX: InstallInfo = { execPath: '/usr/local/bin/initfinity', moduleUrl: 'file:///$bunfs/root/initfinity', platform: 'linux', arch: 'x64', musl: false, sea: false };

describe('release location', () => {
  it('downloads from the public repository', () => {
    expect(DEFAULT_RELEASE_BASE).toBe('https://github.com/initfinity-io/infy/releases/download');
  });
});

describe('compareVersions', () => {
  it.each([
    ['1.2.3', '1.2.3', 0],
    ['1.2.4', '1.2.3', 1],
    ['1.10.0', '1.9.0', 1],
    ['1.0.0', '1.0.0-rc.1', 1],
    ['1.0.0-rc.2', '1.0.0-rc.10', -1],
    ['1.0.0-alpha', '1.0.0-1', 1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['v2.0.0', '1.9.9', 1],
    ['1.0.0+build', '1.0.0', 0],
  ])('%s vs %s', (a, b, sign) => expect(Math.sign(compareVersions(a, b))).toBe(sign));

  it('rejects text that is not a version', () => expect(() => compareVersions('latest', '1.0.0')).toThrow());
});

describe('detectChannel and assetName', () => {
  const info = (over: Partial<InstallInfo>): InstallInfo => ({ ...LINUX, execPath: '/usr/bin/node', moduleUrl: '', ...over });
  it('tells the install channels apart', () => {
    expect(detectChannel(info({ moduleUrl: 'file:///usr/lib/node_modules/initfinity/dist/main.js' }), {})).toBe('npm');
    expect(detectChannel(info({ moduleUrl: 'file:///opt/homebrew/Cellar/initfinity/1.0.0/libexec/lib/node_modules/initfinity/dist/main.js' }), {})).toBe('homebrew');
    expect(detectChannel(info({ moduleUrl: 'file:///home/me/code/initfinity/packages/cli/dist/main.js' }), {})).toBe('dev');
    expect(detectChannel(info({ moduleUrl: 'file:///$bunfs/root/initfinity', execPath: '/home/me/.initfinity/bin/initfinity' }), {})).toBe('binary');
    expect(detectChannel(info({ sea: true, moduleUrl: 'file:///x' }), {})).toBe('binary');
    expect(detectChannel(info({ moduleUrl: '' }), {})).toBe('unknown');
  });
  it('lets an environment variable force the channel, but only to a known one', () => {
    expect(detectChannel(LINUX, { INITFINITY_INSTALL_CHANNEL: 'npm' })).toBe('npm');
    expect(detectChannel(LINUX, { INITFINITY_INSTALL_CHANNEL: 'weird' })).toBe('binary');
  });
  it('names release assets per platform', () => {
    expect(assetName('1.0.0', { platform: 'linux', arch: 'x64', musl: false })).toBe('initfinity-1.0.0-linux-x64');
    expect(assetName('1.0.0', { platform: 'linux', arch: 'arm64', musl: true })).toBe('initfinity-1.0.0-linux-arm64-musl');
    expect(assetName('1.0.0', { platform: 'darwin', arch: 'arm64', musl: false })).toBe('initfinity-1.0.0-darwin-arm64');
    expect(assetName('1.0.0', { platform: 'win32', arch: 'x64', musl: false })).toBe('initfinity-1.0.0-windows-x64.exe');
    expect(assetName('1.0.0', { platform: 'win32', arch: 'arm64', musl: false })).toBeNull();
    expect(assetName('1.0.0', { platform: 'freebsd', arch: 'x64', musl: false })).toBeNull();
  });
});

describe('minisign verification', () => {
  const data = new TextEncoder().encode('checksums');
  const keys = [parsePublicKey(`untrusted comment: minisign public key\n${signer.main.pub}\n`)];

  it('accepts a good signature, prehashed or legacy, and returns the trusted comment', () => {
    expect(verifyMinisign(data, minisign(data, signer.main, 'initfinity 1.0.0'), keys)).toMatchObject({ ok: true, trustedComment: 'initfinity 1.0.0' });
    expect(verifyMinisign(data, minisign(data, signer.main, 'x', false), keys)).toMatchObject({ ok: true });
  });
  it('rejects changed data, a different key, an edited comment and junk', () => {
    const sig = minisign(data, signer.main, 'initfinity 1.0.0');
    expect(verifyMinisign(new TextEncoder().encode('checksumz'), sig, keys)).toMatchObject({ ok: false });
    expect(verifyMinisign(data, minisign(data, signer.other, 'initfinity 1.0.0'), keys)).toMatchObject({ ok: false, reason: expect.stringContaining('does not trust') });
    expect(verifyMinisign(data, sig.replace('initfinity 1.0.0', 'initfinity 9.9.9'), keys)).toMatchObject({ ok: false, reason: expect.stringContaining('comment') });
    expect(verifyMinisign(data, 'not a signature', keys)).toMatchObject({ ok: false });
  });
  it('rejects a key id collision with a forged key', () => {
    const forged = { ...signer.other, keyId: signer.main.keyId };
    expect(verifyMinisign(data, minisign(data, forged, 'c'), keys)).toMatchObject({ ok: false, reason: expect.stringContaining('does not match') });
  });
  it('parses sha256sum files', () => {
    const h = 'a'.repeat(64);
    expect([...parseChecksums(`${h}  one\n${h.toUpperCase()} *two\nbad line\n`)]).toEqual([['one', h], ['two', h]]);
  });
});

describe('fetchLatestVersion', () => {
  it('reads the dist-tag for the channel', async () => {
    const f = fakeFetch({ tags: { latest: '1.2.3', next: '1.3.0-rc.1' } });
    expect(await fetchLatestVersion({ fetch: f })).toBe('1.2.3');
    expect(await fetchLatestVersion({ fetch: f, channel: 'next' })).toBe('1.3.0-rc.1');
  });
  it('falls back to the package document, and returns null when the package or tag is missing', async () => {
    expect(await fetchLatestVersion({ fetch: fakeFetch({ tags: '404', registry: { latest: '2.0.0' } }) })).toBe('2.0.0');
    expect(await fetchLatestVersion({ fetch: fakeFetch({}) })).toBeNull();
    expect(await fetchLatestVersion({ fetch: fakeFetch({ tags: { latest: '1.0.0' } }), channel: 'next' })).toBeNull();
    expect(await fetchLatestVersion({ fetch: fakeFetch({ tags: { latest: 'not-a-version' } }) })).toBeNull();
  });
  it('turns an unreachable or failing registry into NETWORK', async () => {
    await expect(fetchLatestVersion({ fetch: fakeFetch({ registry: 'down' }) })).rejects.toMatchObject({ code: 'NETWORK' });
    await expect(fetchLatestVersion({ fetch: fakeFetch({ tags: '404', registry: '500' }) })).rejects.toMatchObject({ code: 'NETWORK' });
  });
  it('allows https and loopback http only', () => {
    expect(checkRemoteUrl('https://mirror.example/npm/', '--registry')).toBe('https://mirror.example/npm');
    expect(checkRemoteUrl('http://localhost:4873', '--registry')).toBe('http://localhost:4873');
    expect(() => checkRemoteUrl('http://evil.example', '--registry')).toThrow(/https/);
    expect(() => checkRemoteUrl('ftp://x', '--registry')).toThrow();
    expect(() => checkRemoteUrl('nope', '--registry')).toThrow(/not a URL/);
  });
});

describe('downloadVerified', () => {
  const run = (files: Record<string, Uint8Array | string>, over: { keys?: string[]; version?: string; asset?: string } = {}) =>
    downloadVerified({ fetch: fakeFetch({ files }), version: over.version ?? '9.9.9', asset: over.asset ?? ASSET, keys: over.keys ?? [signer.main.pub], releaseBase: 'https://releases.test' });

  it('returns the bytes of a correctly signed release', async () => {
    expect(await run(release().files)).toEqual(BINARY);
  });
  it('refuses when no signing key is built in', async () => {
    await expect(run(release().files, { keys: [] })).rejects.toMatchObject({ code: 'UPGRADE_FAILED' });
  });
  it('refuses checksums signed by another key', async () => {
    await expect(run(release('9.9.9', { key: signer.other }).files)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
  });
  it('refuses a validly signed file from another release (replay)', async () => {
    await expect(run(release('9.9.9', { comment: 'initfinity 1.0.0' }).files)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED', message: expect.stringContaining('not release 9.9.9') });
  });
  it('refuses a binary that differs from the signed checksum', async () => {
    const tampered = release('9.9.9', { bytes: new TextEncoder().encode('#!evil') });
    await expect(run(tampered.files)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED', message: expect.stringContaining('signed checksum') });
  });
  it('reports a missing signature, missing asset and unlisted asset', async () => {
    const r = release();
    await expect(run({ ...r.files, 'checksums.txt.minisig': undefined as never })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const { [ASSET]: _gone, ...noAsset } = r.files;
    await expect(run(noAsset)).rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('not part of release') });
    await expect(run(release('9.9.9', { listed: 'other-name' }).files)).rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('do not list') });
  });
});

describe('replaceBinary', () => {
  it('swaps the file, keeps it executable and leaves nothing behind', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'infy-upgrade-'));
    try {
      const target = path.join(dir, 'initfinity');
      await writeFile(target, 'old', { mode: 0o755 });
      await replaceBinary(target, BINARY);
      expect(await readFile(target, 'utf8')).toBe('#!new-binary');
      // Windows has no executable bit.
      if (process.platform !== 'win32') expect((await stat(target)).mode & 0o111).not.toBe(0);
      // Windows cannot delete a running program, so the old one is left beside the new one.
      expect(await readdir(dir)).toEqual(process.platform === 'win32' ? ['initfinity', 'initfinity.old'] : ['initfinity']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('keeps the old binary when the swap fails', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'infy-upgrade-'));
    try {
      const target = path.join(dir, 'initfinity');
      await writeFile(target, 'old');
      // Windows path with a missing target: the move-aside step fails, and no stray files remain.
      await expect(replaceBinary(path.join(dir, 'missing'), BINARY, 'win32')).rejects.toMatchObject({ code: 'UPGRADE_FAILED' });
      expect(await readFile(target, 'utf8')).toBe('old');
      expect(await readdir(dir)).toEqual(['initfinity']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('self-update command', () => {
  const registry = new Registry().register(upgrade, doctor);
  const withNet = (o: FakeOptions, install: Partial<InstallInfo> = {}) => Object.assign(testContext(), { fetch: fakeFetch(o), install: { ...LINUX, ...install } });
  const NPM = { moduleUrl: 'file:///usr/lib/node_modules/initfinity/dist/main.js', execPath: '/usr/bin/node' };
  const data = (r: { envelope: unknown }) => (r.envelope as { data: Record<string, unknown> }).data;

  it('has no network in tests or MCP unless a context provides one', async () => {
    const r = await registry.run(['self-update'], testContext());
    expect(r.envelope).toMatchObject({ ok: false, error: { code: 'NETWORK' } });
  });
  it('prints the command for npm and Homebrew installs and never touches them', async () => {
    const tags = { tags: { latest: '9.9.9', next: '10.0.0-rc.1' } };
    expect(data(await registry.run(['self-update'], withNet(tags, NPM)))).toMatchObject({ channel: 'npm', updateAvailable: true, action: 'run-command', command: 'npm install -g initfinity@latest' });
    expect(data(await registry.run(['self-update', '--channel', 'next'], withNet(tags, NPM)))).toMatchObject({ command: 'npm install -g initfinity@next' });
    const brew = { moduleUrl: 'file:///opt/homebrew/Cellar/initfinity/1/libexec/dist/main.js', execPath: '/usr/bin/node' };
    expect(data(await registry.run(['self-update'], withNet(tags, brew)))).toMatchObject({ channel: 'homebrew', command: 'brew upgrade initfinity' });
  });
  it('says so when there is nothing newer, nothing published, or a dev checkout', async () => {
    expect(data(await registry.run(['self-update'], withNet({ tags: { latest: CLI_VERSION } }, NPM)))).toMatchObject({ updateAvailable: false, action: 'none' });
    expect(data(await registry.run(['self-update'], withNet({}, NPM)))).toMatchObject({ latest: null, updateAvailable: false });
    const dev = { moduleUrl: 'file:///home/me/code/initfinity/packages/cli/dist/main.js', execPath: '/usr/bin/node' };
    expect(data(await registry.run(['self-update'], withNet({ tags: { latest: '9.9.9' } }, dev)))).toMatchObject({ channel: 'dev', updateAvailable: true, action: 'none' });
  });
  it('--check reports a binary update without downloading anything', async () => {
    const seen: string[] = [];
    const r = await registry.run(['self-update', '--check'], withNet({ tags: { latest: '9.9.9' }, files: release().files, seen }));
    expect(data(r)).toMatchObject({ channel: 'binary', updateAvailable: true, action: 'none', command: 'initfinity self-update' });
    expect(seen.every((u) => u.includes('registry.npmjs.org'))).toBe(true);
  });
  it('replaces a binary install with a verified download', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'infy-upgrade-'));
    try {
      const execPath = path.join(dir, 'initfinity');
      await writeFile(execPath, 'old', { mode: 0o755 });
      const ctx = withNet({ tags: { latest: '9.9.9' }, files: release().files }, { execPath });
      const r = await registry.run(['self-update', '--from', 'http://localhost:9'], ctx);
      expect(data(r)).toMatchObject({ action: 'upgraded', latest: '9.9.9', installedTo: execPath });
      expect(await readFile(execPath, 'utf8')).toBe('#!new-binary');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('installs nothing when verification fails', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'infy-upgrade-'));
    try {
      const execPath = path.join(dir, 'initfinity');
      await writeFile(execPath, 'old', { mode: 0o755 });
      const bad = release('9.9.9', { key: signer.other });
      const r = await registry.run(['self-update'], withNet({ tags: { latest: '9.9.9' }, files: bad.files }, { execPath }));
      expect(r.envelope).toMatchObject({ ok: false, error: { code: 'INTEGRITY_FAILED' } });
      expect(await readFile(execPath, 'utf8')).toBe('old');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('rejects an unsafe --registry', async () => {
    const r = await registry.run(['self-update', '--registry', 'http://evil.example'], withNet({ tags: { latest: '9.9.9' } }, NPM));
    expect(r.envelope).toMatchObject({ ok: false, error: { code: 'USAGE_INVALID_VALUE' } });
  });
});

describe('doctor update check', () => {
  const registry = new Registry().register(doctor);
  const checks = async (ctx: ReturnType<typeof testContext>, extra: string[] = []) =>
    ((await registry.run(['doctor', ...extra], ctx)).envelope as { data: { checks: { name: string; status: string; detail: string }[]; ok: boolean } }).data;
  const net = (o: FakeOptions) => Object.assign(testContext(), { fetch: fakeFetch(o), install: { ...LINUX, moduleUrl: 'file:///usr/lib/node_modules/initfinity/dist/main.js', execPath: '/usr/bin/node' } });

  it('skips the check without network access (tests, MCP)', async () => {
    expect((await checks(testContext())).checks.some((c) => c.name === 'update')).toBe(false);
  });
  it('warns when a newer version exists, and is quiet when current', async () => {
    const newer = await checks(net({ tags: { latest: '9.9.9' } }));
    expect(newer.checks.find((c) => c.name === 'update')).toMatchObject({ status: 'warn', detail: expect.stringContaining('9.9.9') });
    expect(newer.checks.find((c) => c.name === 'update')?.detail).toContain('`initfinity self-update`');
    expect(newer.checks.find((c) => c.name === 'install')?.detail).toBe('npm');
    expect(newer.ok).toBe(true);
    expect((await checks(net({ tags: { latest: CLI_VERSION } }))).checks.find((c) => c.name === 'update')).toMatchObject({ status: 'ok' });
  });
  it('treats an unreachable registry as a warning, never a failure, and --offline skips it', async () => {
    const down = await checks(net({ registry: 'down' }));
    expect(down.checks.find((c) => c.name === 'update')?.status).toBe('warn');
    expect(down.ok).toBe(true);
    expect((await checks(net({ registry: 'down' }), ['--offline'])).checks.some((c) => c.name === 'update')).toBe(false);
  });
});


// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { orgsList } from './commands/orgs.js';
import { describe, expect, it, vi } from 'vitest';
import { createRegistry } from './index.js';
import { credentialsFile, createCredentialStore, type RunResult, type RunTool } from './credentials.js';
import { resolveApiUrl } from './api.js';
import { flowsRuns, slugify } from './commands/flows.js';
import { memoryFs } from './fs.js';
import { FAKE_CREDENTIAL_ID, FAKE_EXECUTION_ID, FAKE_FLOW_ID, FAKE_HANDOFF_ID, FAKE_NEW_FLOW_ID, FAKE_SCRATCH_ID, FAKE_TOKEN, HELLO_FDL, fakeApi, memoryCredentials, testContext, type FakeApiOptions } from './testing.js';

const API = 'https://initfinity.io';
const reg = createRegistry();

/** A sign-in saved earlier, which the fake API still accepts. */
const OLD_TOKEN = 'infy_' + 'O'.repeat(49);
function cloud(options: FakeApiOptions = {}, env: Record<string, string> = {}, files?: Record<string, string>) {
  const api = fakeApi({ alsoValid: [OLD_TOKEN], ...options });
  const credentials = memoryCredentials();
  const sleeps: number[] = [];
  const ctx = Object.assign(testContext(files), {
    env,
    credentials,
    fetch: api.fetch,
    sleep: async (ms: number) => void sleeps.push(ms),
    openUrl: vi.fn(async () => true),
  });
  return { ctx, api, credentials, sleeps };
}
const run = (c: ReturnType<typeof cloud>, argv: string[]) => reg.run(argv, c.ctx);
const err = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { error: { code: string; message: string; hint: string } }).error;

describe('credential store', () => {
  function runner(handlers: Record<string, (args: readonly string[], input?: string) => RunResult>) {
    const calls: Array<{ cmd: string; args: readonly string[]; input?: string }> = [];
    const run: RunTool = async (cmd, args, input) => {
      calls.push({ cmd, args, input });
      return handlers[cmd]?.(args, input) ?? { code: 127, stdout: '' };
    };
    return { run, calls };
  }
  const cred = { token: FAKE_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['flows:read'] };

  it('keeps the secret off the macOS command line and reads it back', async () => {
    let stored = '';
    const r = runner({
      security: (args, input) => {
        if (args[0] === '-i') {
          stored = /-w "([^"]+)"/.exec(input ?? '')![1]!;
          return { code: 0, stdout: '' };
        }
        return args[0] === 'find-generic-password' && stored ? { code: 0, stdout: stored + '\n' } : { code: 44, stdout: '' };
      },
    });
    const store = createCredentialStore({ fs: memoryFs(), env: {}, platform: 'darwin', run: r.run });
    expect(await store.save(API, cred)).toBe('keychain');
    expect(r.calls.every((c) => !c.args.join(' ').includes(FAKE_TOKEN))).toBe(true);
    expect(JSON.stringify(r.calls.map((c) => c.args))).not.toContain(Buffer.from(JSON.stringify(cred)).toString('base64'));
    expect(await store.load(API)).toEqual({ credential: cred, store: 'keychain' });
  });

  it('gives secret-tool the secret on stdin on Linux', async () => {
    let stored = '';
    const r = runner({
      'secret-tool': (args, input) => {
        if (args[0] === 'store') {
          stored = input!;
          return { code: 0, stdout: '' };
        }
        return args[0] === 'lookup' ? { code: 0, stdout: stored } : { code: 0, stdout: '' };
      },
    });
    const store = createCredentialStore({ fs: memoryFs(), env: {}, platform: 'linux', run: r.run });
    await store.save(API, cred);
    expect(r.calls[0]!.args.join(' ')).not.toContain(FAKE_TOKEN);
    expect(r.calls[0]!.input).toBeTruthy();
    expect((await store.load(API))?.credential.token).toBe(FAKE_TOKEN);
  });

  it('falls back to a private file when the keychain fails, and reads it back', async () => {
    const fs = memoryFs();
    const store = createCredentialStore({ fs, env: { XDG_CONFIG_HOME: '/cfg' }, platform: 'linux', run: runner({}).run });
    expect(await store.save(API, cred)).toBe('file');
    expect(fs.modes.get('/cfg/initfinity/credentials.json')).toBe(0o600);
    expect(await store.load(API)).toEqual({ credential: cred, store: 'file' });
  });

  it('uses the file when INITFINITY_NO_KEYCHAIN=1, without calling any tool', async () => {
    const r = runner({ security: () => ({ code: 0, stdout: '' }) });
    const store = createCredentialStore({ fs: memoryFs(), env: { INITFINITY_NO_KEYCHAIN: '1' }, platform: 'darwin', run: r.run, home: '/home/u' });
    expect(await store.save(API, cred)).toBe('file');
    expect(r.calls).toHaveLength(0);
  });

  it('removes the file copy once a keychain save succeeds, and removes from both on logout', async () => {
    const fs = memoryFs();
    await createCredentialStore({ fs, env: { XDG_CONFIG_HOME: '/cfg' }, platform: 'linux', run: runner({}).run }).save(API, cred);
    let stored = '';
    const r = runner({
      'secret-tool': (args, input) => {
        if (args[0] === 'store') stored = input!;
        if (args[0] === 'clear') stored = '';
        return args[0] === 'lookup' ? { code: stored ? 0 : 1, stdout: stored } : { code: 0, stdout: '' };
      },
    });
    const store = createCredentialStore({ fs, env: { XDG_CONFIG_HOME: '/cfg' }, platform: 'linux', run: r.run });
    expect(await store.save(API, cred)).toBe('keychain');
    expect(JSON.parse(await fs.readText('/cfg/initfinity/credentials.json'))).toEqual({});
    expect(await store.remove(API)).toBe(true);
    expect(await store.load(API)).toBeNull();
    expect(await store.remove(API)).toBe(false);
  });

  it('picks the per-platform file location', () => {
    expect(credentialsFile({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')).toContain('initfinity');
    expect(credentialsFile({}, 'linux', '/home/u')).toBe(path.join('/home/u/.config/initfinity/credentials.json'));
  });

  it('ignores a damaged file', async () => {
    const fs = memoryFs({ '/cfg/initfinity/credentials.json': '{nope' });
    const store = createCredentialStore({ fs, env: { XDG_CONFIG_HOME: '/cfg', INITFINITY_NO_KEYCHAIN: '1' }, platform: 'linux' });
    expect(await store.load(API)).toBeNull();
  });
});

describe('api address', () => {
  it('accepts https and local http, and nothing that could carry a path or credentials', () => {
    expect(resolveApiUrl({ env: {} })).toBe(API);
    expect(resolveApiUrl({ env: {} }, 'http://localhost:8787')).toBe('http://localhost:8787');
    expect(resolveApiUrl({ env: { INITFINITY_API_URL: 'https://staging.example.com/' } })).toBe('https://staging.example.com');
    for (const bad of ['http://example.com', 'ftp://x', 'https://user:pw@example.com', 'https://example.com/x', 'https://example.com/?a=1', 'nope']) {
      expect(() => resolveApiUrl({ env: {} }, bad), bad).toThrow();
    }
  });
});

describe('org use', () => {
  it('signs in again for the organization with the scopes of the current sign-in, and replaces the token', async () => {
    const c = cloud();
    c.credentials.saved.set(API, { token: OLD_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['account:read', 'flows:read'] });
    const r = await run(c, ['org', 'use', 'acme', '--no-browser']);
    expect(r.exit).toBe(0);
    const start = c.api.requests.find((q) => q.path.endsWith('/auth/device'))!;
    expect(start.body).toMatchObject({ organization: 'acme', scopes: ['account:read', 'flows:read'] });
    expect(c.credentials.saved.get(API)?.token).toBe(FAKE_TOKEN);
    expect(r.envelope).toMatchObject({ data: { organizationId: 'org_acme' } });
    expect(JSON.stringify(r.envelope)).not.toContain(FAKE_TOKEN);
  });

  it('revokes the old token with itself once the new one is saved', async () => {
    const c = cloud();
    c.credentials.saved.set(API, { token: OLD_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['account:read', 'flows:read'] });
    const r = await run(c, ['org', 'use', 'acme', '--no-browser']);
    expect(r.envelope).toMatchObject({ data: { oldTokenRevoked: true } });
    const revoke = c.api.requests.filter((q) => q.path.endsWith('/token/revoke'));
    expect(revoke).toHaveLength(1);
    expect(revoke[0]!.headers.get('authorization')).toBe(`Bearer ${OLD_TOKEN}`);
    expect(c.api.requests.indexOf(revoke[0]!)).toBeGreaterThan(c.api.requests.findIndex((q) => q.path.endsWith('/auth/token')));
    expect(c.credentials.saved.get(API)?.token).toBe(FAKE_TOKEN);
  });

  it('keeps the new sign-in and says so when the old token cannot be revoked', async () => {
    const c = cloud({ override: (q) => (q.path.endsWith('/token/revoke') ? new Response(JSON.stringify({ error: { code: 'unavailable', message: 'down' } }), { status: 503, headers: { 'content-type': 'application/json' } }) : undefined) });
    c.credentials.saved.set(API, { token: OLD_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['account:read'] });
    const r = await run(c, ['org', 'use', 'acme', '--no-browser']);
    expect(r.exit).toBe(0);
    expect(r.envelope).toMatchObject({ data: { oldTokenRevoked: false } });
    expect(c.credentials.saved.get(API)?.token).toBe(FAKE_TOKEN);
    expect(c.ctx.logs.join('\n')).toContain('could not be revoked');
  });

  it('never revokes an INITFINITY_TOKEN', async () => {
    const c = cloud({}, { INITFINITY_TOKEN: 'infy_from_env' });
    await run(c, ['org', 'use', 'acme', '--no-browser']);
    expect(c.api.requests.some((q) => q.path.endsWith('/token/revoke'))).toBe(false);
  });

  it('needs an existing sign-in, and warns that INITFINITY_TOKEN still takes precedence', async () => {
    const none = await run(cloud(), ['org', 'use', 'acme']);
    expect(none.exit).toBe(4);
    const env = cloud({}, { INITFINITY_TOKEN: FAKE_TOKEN });
    await run(env, ['org', 'use', 'acme', '--no-browser']);
    expect(env.ctx.logs.join('\n')).toContain('INITFINITY_TOKEN is set');
  });
});

describe('login', () => {
  it('waits through pending polls, then stores the token and never prints it', async () => {
    const c = cloud({ pending: 2 });
    const r = await run(c, ['login']);
    expect(r.envelope.ok).toBe(true);
    expect(r.envelope).toMatchObject({ data: { apiUrl: API, scopes: ['account:read', 'flows:read', 'executions:read'], stored: 'keychain' } });
    expect(c.credentials.saved.get(API)?.token).toBe(FAKE_TOKEN);
    expect(JSON.stringify(r.envelope)).not.toContain(FAKE_TOKEN);
    expect(c.ctx.logs.join('\n')).not.toContain(FAKE_TOKEN);
    expect(c.ctx.logs.join('\n')).toContain('BCDF-GHJK');
    expect(c.sleeps).toEqual([5000, 5000, 5000]);
    expect(c.ctx.openUrl).toHaveBeenCalledWith('https://initfinity.io/auth/cli?code=BCDF-GHJK');
  });

  it('prints the link and starts no browser with --no-browser', async () => {
    const c = cloud();
    await run(c, ['login', '--no-browser']);
    expect(c.ctx.openUrl).not.toHaveBeenCalled();
    expect(c.ctx.logs.join('\n')).toContain('https://initfinity.io/auth/cli?code=BCDF-GHJK');
  });

  it('asks for the preset and sends the host name for the approval page', async () => {
    const c = cloud();
    await run(c, ['login', '--preset', 'author']);
    const start = c.api.requests.find((q) => q.path.endsWith('/auth/device'))!;
    expect(start.body).toMatchObject({ client_name: 'Initfinity CLI', scopes: expect.arrayContaining(['flows:write']) });
    expect((start.body as { hostname: string }).hostname).toBeTruthy();
  });

  it('adds --scope to the preset, to read-only without one, and rejects an unknown scope', async () => {
    const scopesOf = async (argv: string[]) => {
      const c = cloud();
      await run(c, ['login', ...argv]);
      return (c.api.requests.find((q) => q.path.endsWith('/auth/device'))!.body as { scopes?: string[] }).scopes;
    };
    expect(await scopesOf(['--preset', 'author', '--scope', 'credentials:manage', '--scope', 'flows:publish'])).toEqual(['account:read', 'flows:read', 'flows:write', 'executions:read', 'credentials:manage', 'flows:publish']);
    expect(await scopesOf(['--scope', 'credentials:use', '--scope', 'account:read'])).toEqual(['account:read', 'flows:read', 'executions:read', 'credentials:use']);
    expect(await scopesOf([])).toBeUndefined();
    const bad = await run(cloud(), ['login', '--scope', 'root']);
    expect(bad.exit).toBe(2);
    expect(err(bad).code).toBe('USAGE_INVALID_VALUE');
  });

  it('asks for an organization with --org and reports the one it was bound to', async () => {
    const c = cloud();
    const r = await run(c, ['login', '--org', 'acme']);
    const start = c.api.requests.find((q) => q.path.endsWith('/auth/device'))!;
    expect(start.body).toMatchObject({ organization: 'acme' });
    expect(r.envelope).toMatchObject({ data: { organizationId: 'org_acme' } });
    const plain = cloud();
    await run(plain, ['login']);
    expect(plain.api.requests.find((q) => q.path.endsWith('/auth/device'))!.body).not.toHaveProperty('organization');
  });

  it('polls slower after slow_down', async () => {
    const c = cloud({ slowDown: 10 });
    await run(c, ['login']);
    expect(c.sleeps).toEqual([5000, 10000]);
  });

  it.each([
    ['access_denied', 'denied'],
    ['expired_token', 'expired'],
  ] as const)('stops with exit 4 on %s and stores nothing', async (outcome, word) => {
    const c = cloud({ outcome });
    const r = await run(c, ['login']);
    expect(r.exit).toBe(4);
    expect(err(r).message.toLowerCase()).toContain(word);
    expect(c.credentials.saved.size).toBe(0);
  });

  it('gives up when the request expires', async () => {
    const c = cloud({ pending: 1000 });
    let t = 0;
    c.ctx.now = () => (t += 200_000);
    const r = await run(c, ['login']);
    expect(r.exit).toBe(4);
    expect(err(r).message).toContain('expired');
  });

  it('is unavailable where there is no network or store (MCP)', async () => {
    const ctx = testContext();
    const r = await reg.run(['login'], ctx);
    expect(r.exit).toBe(8);
  });

  it('refuses a non-https API address before sending anything', async () => {
    const c = cloud();
    const r = await run(c, ['login', '--api-url', 'http://evil.example.com']);
    expect(r.exit).toBe(2);
    expect(c.api.requests).toHaveLength(0);
  });
});

describe('credentials in use', () => {
  it('whoami reports the account, access and where the credential came from', async () => {
    const c = cloud({}, { INITFINITY_TOKEN: FAKE_TOKEN });
    const r = await run(c, ['whoami']);
    expect(r.envelope).toMatchObject({ data: { email: 'dev@example.com', plan: 'pro', auth: 'token', credential: { source: 'env' } } });
    expect(c.api.requests[0]!.headers.get('authorization')).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(c.api.requests[0]!.headers.get('user-agent')).toMatch(/^initfinity-cli\//);
  });

  it('prefers INITFINITY_TOKEN over a saved sign-in', async () => {
    const c = cloud({}, { INITFINITY_TOKEN: FAKE_TOKEN });
    c.credentials.saved.set(API, { token: 'infy_saved', expiresAt: '2099-01-01T00:00:00.000Z', scopes: [] });
    await run(c, ['whoami']);
    expect(c.api.requests[0]!.headers.get('authorization')).toBe(`Bearer ${FAKE_TOKEN}`);
  });

  it('uses the saved sign-in', async () => {
    const c = cloud();
    c.credentials.saved.set(API, { token: FAKE_TOKEN, expiresAt: '2099-01-01T00:00:00.000Z', scopes: ['account:read'] });
    const r = await run(c, ['whoami']);
    expect(r.envelope).toMatchObject({ data: { credential: { source: 'keychain', expiresAt: '2099-01-01T00:00:00.000Z' } } });
  });

  it('exits 4 and sends nothing when not signed in', async () => {
    const c = cloud();
    const r = await run(c, ['whoami']);
    expect(r.exit).toBe(4);
    expect(c.api.requests).toHaveLength(0);
    expect(err(r).message).toContain('not signed in');
  });

  it('exits 4 with a login hint when the saved sign-in has expired', async () => {
    const c = cloud();
    c.credentials.saved.set(API, { token: FAKE_TOKEN, expiresAt: '2020-01-01T00:00:00.000Z', scopes: [] });
    const r = await run(c, ['whoami']);
    expect(r.exit).toBe(4);
    expect(err(r).hint).toContain('initfinity login');
    expect(c.api.requests).toHaveLength(0);
  });

  it('names the missing scope', async () => {
    const c = cloud({ scopes: ['account:read'] }, { INITFINITY_TOKEN: FAKE_TOKEN });
    const r = await run(c, ['flows', 'list']);
    expect(r.exit).toBe(4);
    expect(err(r).message).toContain('flows:read');
    expect(err(r).message).toContain('req-test');
  });

  it('maps rate limits, missing flows, conflicts, server errors and network failures to exit codes', async () => {
    const cases: Array<[number, number]> = [[429, 7], [404, 5], [409, 6], [503, 8], [401, 4]];
    for (const [status, exit] of cases) {
      const c = cloud({ override: () => new Response(JSON.stringify({ error: { code: 'x', message: 'nope' } }), { status, headers: { 'retry-after': '60' } }) }, { INITFINITY_TOKEN: FAKE_TOKEN });
      expect((await run(c, ['whoami'])).exit, String(status)).toBe(exit);
    }
    const down = cloud({ override: () => { throw new TypeError('fetch failed'); } }, { INITFINITY_TOKEN: FAKE_TOKEN });
    expect((await run(down, ['whoami'])).exit).toBe(8);
  });

  it('refuses a redirect instead of following it with the token', async () => {
    const c = cloud({ override: () => new Response(null, { status: 302, headers: { location: 'https://evil.example.com' } }) }, { INITFINITY_TOKEN: FAKE_TOKEN });
    const r = await run(c, ['whoami']);
    expect(r.exit).toBe(8);
    expect(err(r).message).toContain('redirect');
  });

  it('logout --revoke ends the token on the server, then removes it; plain logout does not call the server', async () => {
    const c = cloud();
    c.credentials.saved.set(API, { token: OLD_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['account:read'] });
    const r = await run(c, ['logout', '--revoke']);
    expect(r.envelope).toMatchObject({ data: { removed: true, revoked: true } });
    expect(c.api.requests.find((q) => q.path.endsWith('/token/revoke'))!.headers.get('authorization')).toBe(`Bearer ${OLD_TOKEN}`);
    expect(c.credentials.saved.has(API)).toBe(false);
    const plain = cloud();
    plain.credentials.saved.set(API, { token: OLD_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['account:read'] });
    expect((await run(plain, ['logout'])).envelope).toMatchObject({ data: { removed: true, revoked: false } });
    expect(plain.api.requests).toHaveLength(0);
  });

  it('logout removes the saved sign-in and says when an env token remains', async () => {
    const c = cloud({}, { INITFINITY_TOKEN: FAKE_TOKEN });
    c.credentials.saved.set(API, { token: FAKE_TOKEN, expiresAt: '2099-01-01T00:00:00.000Z', scopes: [] });
    const r = await run(c, ['logout']);
    expect(r.envelope).toMatchObject({ data: { removed: true, envToken: true } });
    expect(c.credentials.saved.size).toBe(0);
    expect((await run(c, ['logout'])).envelope).toMatchObject({ data: { removed: false } });
  });
});

describe('flows list and pull', () => {
  const signedIn = { INITFINITY_TOKEN: FAKE_TOKEN };

  it('lists flows and marks names as untrusted', async () => {
    const c = cloud({}, signedIn);
    const r = await run(c, ['flows', 'list']);
    expect(r.envelope).toMatchObject({ ok: true, data: { flows: [{ id: FAKE_FLOW_ID, name: 'Cloud flow' }], nextCursor: null }, untrusted: ['flows[].name'] });
  });

  it('follows cursors with --all', async () => {
    let page = 0;
    const c = cloud(
      {
        override: (req) =>
          req.path === '/api/cli/v1/flows'
            ? new Response(
                JSON.stringify({
                  flows: [{ id: `id${page}`, name: `f${page}`, enabled: false, bytes: 1, createdAt: 'a', updatedAt: 'b' }],
                  nextCursor: ++page < 3 ? `c${page}` : null,
                }),
                { status: 200 },
              )
            : undefined,
      },
      signedIn,
    );
    const r = await run(c, ['flows', 'list', '--all', '--limit', '1']);
    expect((r.envelope as { data: { flows: unknown[] } }).data.flows).toHaveLength(3);
    expect(c.api.requests.map((q) => q.query.get('cursor'))).toEqual([null, 'c1', 'c2']);
  });

  it('pulls a flow into a named file, records the link, and keeps links out of git', async () => {
    const c = cloud({}, signedIn);
    const r = await run(c, ['flows', 'pull', FAKE_FLOW_ID]);
    expect(r.envelope).toMatchObject({ ok: true, data: { id: FAKE_FLOW_ID, file: 'cloud-flow.fdl', etag: '"abc123"' }, untrusted: ['name', 'text', 'file'] });
    expect(await c.ctx.fs.readText('/work/cloud-flow.fdl')).toContain('flow "Hello"');
    const links = JSON.parse(await c.ctx.fs.readText('/work/.initfinity/links.json'));
    expect(links.links[API]['cloud-flow.fdl']).toEqual({ id: FAKE_FLOW_ID, etag: '"abc123"' });
    expect(await c.ctx.fs.readText('/work/.initfinity/.gitignore')).toBe('*\n');
  });

  it('updates the same file on a second pull, but will not overwrite an unlinked file', async () => {
    const c = cloud({}, signedIn);
    expect((await run(c, ['flows', 'pull', FAKE_FLOW_ID])).envelope.ok).toBe(true);
    expect((await run(c, ['flows', 'pull', FAKE_FLOW_ID])).envelope.ok).toBe(true);

    await c.ctx.fs.writeFile('/work/mine.fdl', 'precious');
    const blocked = await run(c, ['flows', 'pull', FAKE_FLOW_ID, '--out', 'mine.fdl']);
    expect(blocked.exit).toBe(6);
    expect(await c.ctx.fs.readText('/work/mine.fdl')).toBe('precious');
    expect((await run(c, ['flows', 'pull', FAKE_FLOW_ID, '--out', 'mine.fdl', '--force'])).envelope.ok).toBe(true);
  });

  it('writes into the configured flows directory', async () => {
    const c = cloud({}, signedIn, { '/work/initfinity.json': '{"flows":"flows"}' });
    const r = await run(c, ['flows', 'pull', FAKE_FLOW_ID]);
    expect((r.envelope as { data: { file: string } }).data.file).toBe('flows/cloud-flow.fdl');
  });

  it('prints the FDL with --stdout and writes nothing', async () => {
    const c = cloud({}, signedIn);
    const r = await run(c, ['flows', 'pull', FAKE_FLOW_ID, '--stdout']);
    expect((r.envelope as { data: { text: string } }).data.text).toContain('flow "Hello"');
    expect(await c.ctx.fs.exists('/work/.initfinity/links.json')).toBe(false);
  });

  it('rejects a bad id before any request, and a non-.fdl --out', async () => {
    const c = cloud({}, signedIn);
    expect((await run(c, ['flows', 'pull', 'nope'])).exit).toBe(2);
    expect(c.api.requests).toHaveLength(0);
    expect((await run(c, ['flows', 'pull', FAKE_FLOW_ID, '--out', 'x.sh'])).exit).toBe(2);
    expect(await c.ctx.fs.exists('/work/x.sh')).toBe(false);
  });

  it('turns a hostile flow name into a safe file name', async () => {
    expect(slugify('../../etc/passwd')).toBe('etc-passwd');
    expect(slugify('  Ünïcode & Spaces!! ')).toBe('unicode-spaces');
    expect(slugify('....')).toBe('flow');
    expect(slugify('a'.repeat(200)).length).toBeLessThanOrEqual(60);
    const c = cloud(
      {
        override: (req) =>
          req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}`
            ? new Response(JSON.stringify({ id: FAKE_FLOW_ID, name: '../../escape', definition: JSON.stringify({ format: 'initfinity.flow/1', nodes: [], edges: [] }), etag: '"e"' }), { status: 200 })
            : undefined,
      },
      signedIn,
    );
    const r = await run(c, ['flows', 'pull', FAKE_FLOW_ID]);
    expect((r.envelope as { data: { file: string } }).data.file).toBe('escape.fdl');
  });

  it('reports a stored flow that cannot be read as exit 3', async () => {
    const c = cloud(
      { override: (req) => (req.path.endsWith(FAKE_FLOW_ID) ? new Response(JSON.stringify({ id: FAKE_FLOW_ID, name: 'x', definition: '{"nodes": 1}', etag: '"e"' }), { status: 200 }) : undefined) },
      signedIn,
    );
    expect((await run(c, ['flows', 'pull', FAKE_FLOW_ID])).exit).toBe(3);
  });
});

describe('flows push, diff, versions, link and unlink', () => {
  const write = ['account:read', 'flows:read', 'flows:write'];
  const base = { '/work/flows/hello.fdl': HELLO_FDL, '/work/.git/HEAD': 'ref: refs/heads/main\n' };
  const linked = (etag = '"abc123"') => ({ ...base, '/work/.initfinity/links.json': JSON.stringify({ version: 1, links: { [API]: { 'flows/hello.fdl': { id: FAKE_FLOW_ID, etag } } } }) });
  const env = { INITFINITY_TOKEN: FAKE_TOKEN };
  const setup = (files: Record<string, string>, options: FakeApiOptions = {}) => cloud({ scopes: write, ...options }, env, files);
  const sent = (c: ReturnType<typeof cloud>, method: string) => c.api.requests.filter((r) => r.method === method);
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;
  const links = async (c: ReturnType<typeof cloud>) => JSON.parse(await c.ctx.fs.readText('/work/.initfinity/links.json')).links[API];

  it('creates a cloud flow from an unlinked file and links it', async () => {
    const c = setup(base);
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(r.exit).toBe(0);
    expect(data(r)).toMatchObject({ action: 'created', id: FAKE_NEW_FLOW_ID, name: 'Hello', file: 'flows/hello.fdl' });
    const post = sent(c, 'POST')[0]!;
    expect(post.path).toBe('/api/cli/v1/flows');
    expect(JSON.parse((post.body as { definition: string }).definition).nodes).toHaveLength(3);
    expect((await links(c))['flows/hello.fdl']).toEqual({ id: FAKE_NEW_FLOW_ID, etag: '"new1"' });
  });

  it('sends nothing with --dry-run', async () => {
    const c = setup(base);
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl', '--dry-run']);
    expect(data(r)).toMatchObject({ action: 'created', dryRun: true });
    expect(c.api.requests).toHaveLength(0);
    expect(await c.ctx.fs.exists('/work/.initfinity/links.json')).toBe(false);
  });

  it('reports unchanged when the file matches the cloud copy and does not write', async () => {
    const c = setup(linked());
    c.api.remote.name = 'Hello';
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(data(r)).toMatchObject({ action: 'unchanged' });
    expect(sent(c, 'PUT')).toHaveLength(0);
  });

  it('renames the cloud flow when the file has a different name', async () => {
    const c = setup(linked());
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(data(r)).toMatchObject({ action: 'updated', name: 'Hello' });
  });

  it('updates with If-Match and sends the file as the new flow', async () => {
    const c = setup(linked());
    const cloudCopy = JSON.parse(c.api.remote.definition);
    c.api.remote.definition = JSON.stringify({ ...cloudCopy });
    const changed = HELLO_FDL.replace('value=10', 'value=11');
    await c.ctx.fs.writeFile('/work/flows/hello.fdl', changed);
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(data(r)).toMatchObject({ action: 'updated', etag: '"saved1"' });
    const put = sent(c, 'PUT')[0]!;
    expect(put.headers.get('if-match')).toBe('"abc123"');
    const sentDef = JSON.parse((put.body as { definition: string }).definition);
    expect(sentDef.format).toBe('initfinity.flow/1');
    expect(sentDef.nodes.find((n: { id: string }) => n.id === 'a').config.value).toBe(11);
    expect((await links(c))['flows/hello.fdl'].etag).toBe('"saved1"');
  });

  it('stops with exit 6 when the cloud copy changed, and writes nothing', async () => {
    const c = setup(linked('"older"'));
    await c.ctx.fs.writeFile('/work/flows/hello.fdl', HELLO_FDL.replace('value=10', 'value=11'));
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(r.exit).toBe(6);
    expect(err(r).code).toBe('CONFLICT');
    expect(err(r).hint).toContain('flows diff');
    expect(sent(c, 'PUT')).toHaveLength(0);
  });

  it('overwrites a changed cloud copy with --force, using the etag it just read', async () => {
    const c = setup(linked('"older"'));
    await c.ctx.fs.writeFile('/work/flows/hello.fdl', HELLO_FDL.replace('value=10', 'value=11'));
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl', '--force']);
    expect(r.exit).toBe(0);
    expect(sent(c, 'PUT')[0]!.headers.get('if-match')).toBe('"abc123"');
  });

  it('turns a 412 from a save that raced it into exit 6', async () => {
    const c = setup(linked(), {
      override: (req) => (req.method === 'PUT' ? new Response(JSON.stringify({ error: { code: 'precondition_failed', message: 'The flow changed since you last read it' } }), { status: 412 }) : undefined),
    });
    await c.ctx.fs.writeFile('/work/flows/hello.fdl', HELLO_FDL.replace('value=10', 'value=11'));
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(r.exit).toBe(6);
  });

  it('needs the flows:write scope', async () => {
    const c = setup(base, { scopes: ['account:read', 'flows:read'] });
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(r.exit).toBe(4);
    expect(err(r).hint).toContain('flows:write');
  });

  it('refuses a file with FDL errors before any request', async () => {
    const c = setup({ ...base, '/work/flows/hello.fdl': '#fdl 1\nflow "x"\na(std.const) value="oops\n' });
    const r = await run(c, ['flows', 'push', 'flows/hello.fdl']);
    expect(r.exit).toBe(3);
    expect(c.api.requests).toHaveLength(0);
  });

  it('only takes .fdl files', async () => {
    const c = setup({ ...base, '/work/a.json': '{}' });
    expect((await run(c, ['flows', 'push', 'a.json'])).exit).toBe(2);
  });

  it('diff shows what a push would change and whether the cloud copy moved', async () => {
    const c = setup(linked('"older"'));
    await c.ctx.fs.writeFile('/work/flows/hello.fdl', HELLO_FDL.replace('value=10', 'value=11'));
    const r = await run(c, ['flows', 'diff', 'flows/hello.fdl']);
    expect(data(r)).toMatchObject({ identical: false, remoteChanged: true });
    expect(String(data(r).text)).toContain('a');
    expect(c.api.requests.every((q) => q.method === 'GET')).toBe(true);

    const same = setup(linked());
    expect(data(await run(same, ['flows', 'diff', 'flows/hello.fdl']))).toMatchObject({ identical: true, remoteChanged: false });
  });

  it('diff needs a link', async () => {
    const r = await run(setup(base), ['flows', 'diff', 'flows/hello.fdl']);
    expect(r.exit).toBe(5);
    expect(err(r).hint).toContain('flows link');
  });

  it('versions takes an id or a linked file', async () => {
    const c = setup(linked());
    const byId = await run(c, ['flows', 'versions', FAKE_FLOW_ID]);
    expect((data(byId).versions as unknown[]).length).toBe(1);
    const byFile = await run(c, ['flows', 'versions', 'flows/hello.fdl']);
    expect(data(byFile).id).toBe(FAKE_FLOW_ID);
    expect((await run(setup(base), ['flows', 'versions', 'flows/hello.fdl'])).exit).toBe(5);
  });

  it('link starts in step when the file matches, and out of step when it does not', async () => {
    const same = setup(base);
    expect(data(await run(same, ['flows', 'link', 'flows/hello.fdl', FAKE_FLOW_ID]))).toMatchObject({ inStep: true });
    expect((await links(same))['flows/hello.fdl']).toEqual({ id: FAKE_FLOW_ID, etag: '"abc123"' });

    const other = setup({ ...base, '/work/flows/hello.fdl': HELLO_FDL.replace('value=10', 'value=99') });
    expect(data(await run(other, ['flows', 'link', 'flows/hello.fdl', FAKE_FLOW_ID]))).toMatchObject({ inStep: false });
    // Out of step: the first push stops until the person has looked.
    expect((await run(other, ['flows', 'push', 'flows/hello.fdl'])).exit).toBe(6);
  });

  it('unlink forgets the link and leaves the file alone', async () => {
    const c = setup(linked());
    expect((await run(c, ['flows', 'unlink', 'flows/hello.fdl'])).exit).toBe(0);
    expect(await links(c)).toBeUndefined();
    expect(await c.ctx.fs.exists('/work/flows/hello.fdl')).toBe(true);
    expect((await run(c, ['flows', 'unlink', 'flows/hello.fdl'])).exit).toBe(5);
    expect(c.api.requests).toHaveLength(0);
  });
});

describe('flows enable, disable, run, runs and usage', () => {
  const all = ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'executions:read'];
  const env = { INITFINITY_TOKEN: FAKE_TOKEN };
  const base = { '/work/flows/hello.fdl': HELLO_FDL, '/work/.git/HEAD': 'ref: refs/heads/main\n' };
  const linked = (etag = '"abc123"') => ({ ...base, '/work/.initfinity/links.json': JSON.stringify({ version: 1, links: { [API]: { 'flows/hello.fdl': { id: FAKE_FLOW_ID, etag } } } }) });
  /** A context whose clock moves only when the command sleeps, so timeouts are exact. */
  const setup = (files: Record<string, string> = base, options: FakeApiOptions = {}) => {
    const c = cloud({ scopes: all, ...options }, env, files);
    let clock = 1_000_000;
    c.ctx.now = () => clock;
    c.ctx.sleep = async (ms: number) => void (clock += ms, c.sleeps.push(ms));
    return c;
  };
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;
  const sent = (c: ReturnType<typeof cloud>, m: string, p: string) => c.api.requests.filter((r) => r.method === m && r.path.endsWith(p));

  describe('enable and disable', () => {
    it('switches the flow on and off by id', async () => {
      const c = setup();
      expect(data(await run(c, ['flows', 'enable', FAKE_FLOW_ID]))).toMatchObject({ id: FAKE_FLOW_ID, enabled: true });
      expect(c.api.remote.enabled).toBe(true);
      expect(sent(c, 'POST', '/deploy')[0]!.headers.get('if-match')).toBeNull();
      expect(data(await run(c, ['flows', 'disable', FAKE_FLOW_ID]))).toMatchObject({ enabled: false });
      expect(c.api.remote.enabled).toBe(false);
    });

    it('pins a linked file to the version it was last in step with', async () => {
      const c = setup(linked());
      await run(c, ['flows', 'enable', 'flows/hello.fdl']);
      expect(sent(c, 'POST', '/deploy')[0]!.headers.get('if-match')).toBe('"abc123"');

      const moved = setup(linked('"older"'));
      const r = await run(moved, ['flows', 'enable', 'flows/hello.fdl']);
      expect(r.exit).toBe(6);
      expect(moved.api.remote.enabled).toBe(false);
    });

    it('will not deploy a file that is out of step, before any request', async () => {
      const c = setup(linked(''));
      const r = await run(c, ['flows', 'enable', 'flows/hello.fdl']);
      expect(r.exit).toBe(6);
      expect(err(r).hint).toContain('flows diff');
      expect(c.api.requests).toHaveLength(0);
    });

    it('reports a flow that cannot go live as exit 3 with the reason', async () => {
      const c = setup(base, { deployBlocked: 'Flow is missing credentials: http' });
      const r = await run(c, ['flows', 'enable', FAKE_FLOW_ID]);
      expect(r.exit).toBe(3);
      expect(err(r).code).toBe('DEPLOY_BLOCKED');
      expect(err(r).message).toContain('missing credentials');
    });

    it('needs the flows:deploy scope', async () => {
      const r = await run(setup(base, { scopes: ['account:read', 'flows:read', 'flows:write'] }), ['flows', 'enable', FAKE_FLOW_ID]);
      expect(r.exit).toBe(4);
      expect(err(r).hint).toContain('flows:deploy');
    });

    it('rejects something that is neither an id nor a linked file', async () => {
      const r = await run(setup(), ['flows', 'enable', 'flows/hello.fdl']);
      expect(r.exit).toBe(5);
      expect(err(r).hint).toContain('flows link');
    });
  });

  describe('restore', () => {
    const OTHER = '5c9d4e2f-0a1b-4c3d-8e7f-6a5b4c3d2e1f';

    it('reads the current etag, restores with it, and does not touch local files', async () => {
      const c = setup(linked());
      const r = await run(c, ['flows', 'restore', FAKE_FLOW_ID, FAKE_NEW_FLOW_ID]);
      expect(r.exit).toBe(0);
      expect(data(r)).toMatchObject({ id: FAKE_FLOW_ID, version: FAKE_NEW_FLOW_ID });
      expect(sent(c, 'POST', '/restore')[0]!.headers.get('if-match')).toBe('"abc123"');
      expect(await c.ctx.fs.readText('/work/flows/hello.fdl')).toBe(HELLO_FDL);
    });

    it('accepts a linked file in place of the flow id', async () => {
      const c = setup(linked());
      expect((await run(c, ['flows', 'restore', 'flows/hello.fdl', FAKE_NEW_FLOW_ID])).exit).toBe(0);
    });

    it('leaves the link out of step, so the next push is refused until a pull', async () => {
      const c = setup(linked());
      await run(c, ['flows', 'restore', FAKE_FLOW_ID, FAKE_NEW_FLOW_ID]);
      expect((await run(c, ['flows', 'push', 'flows/hello.fdl'])).exit).toBe(6);
    });

    it('is exit 5 for an unknown version and exit 2 for something that is not an id', async () => {
      expect((await run(setup(), ['flows', 'restore', FAKE_FLOW_ID, OTHER])).exit).toBe(5);
      const bad = setup();
      expect((await run(bad, ['flows', 'restore', FAKE_FLOW_ID, 'latest'])).exit).toBe(2);
      expect(bad.api.requests).toHaveLength(0);
    });

    it('needs the flows:write scope', async () => {
      const r = await run(setup(base, { scopes: ['account:read', 'flows:read'] }), ['flows', 'restore', FAKE_FLOW_ID, FAKE_NEW_FLOW_ID]);
      expect(r.exit).toBe(4);
      expect(err(r).hint).toContain('flows:write');
    });
  });

  describe('run', () => {
    const live = (c: ReturnType<typeof setup>) => void (c.api.remote.enabled = true);

    it('starts a run and returns at once without --wait', async () => {
      const c = setup();
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--payload', '{"n":3}', '--target', 'start']);
      expect(data(r)).toMatchObject({ executionId: FAKE_EXECUTION_ID, status: 'queued' });
      expect(sent(c, 'POST', '/run')[0]!.body).toEqual({ payload: { n: 3 }, target: 'start' });
      expect(c.api.requests.filter((q) => q.path.includes('/executions/'))).toHaveLength(0);
    });

    it('reads a payload from a file and rejects both flags together, non-objects and bad JSON', async () => {
      const c = setup({ ...base, '/work/in.json': '{"a":1}', '/work/arr.json': '[1]' });
      live(c);
      await run(c, ['flows', 'run', FAKE_FLOW_ID, '--payload-file', 'in.json']);
      expect(sent(c, 'POST', '/run')[0]!.body).toEqual({ payload: { a: 1 } });
      for (const argv of [['--payload', '{}', '--payload-file', 'in.json'], ['--payload', '[1]'], ['--payload', '{nope'], ['--payload-file', 'arr.json']]) {
        expect((await run(c, ['flows', 'run', FAKE_FLOW_ID, ...argv])).exit).toBe(2);
      }
      expect((await run(c, ['flows', 'run', FAKE_FLOW_ID, '--payload-file', 'missing.json'])).exit).toBe(5);
      expect(sent(c, 'POST', '/run')).toHaveLength(1);
    });

    it('with --wait follows the run to the result, backing off between reads', async () => {
      const c = setup(base, { runStatuses: ['queued', 'running', 'completed'] });
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--wait']);
      expect(r.exit).toBe(0);
      expect(data(r)).toMatchObject({ status: 'completed', result: '{"sum":15}', durationMs: 42 });
      expect(c.sleeps).toEqual([500, 750, 1125]);
      expect((r.envelope as { untrusted?: string[] }).untrusted).toEqual(['result', 'error']);
    });

    it('with --wait exits 1 when the run fails, and says why', async () => {
      const c = setup(base, { runStatuses: ['failed'], runError: 'HTTP node: 500' });
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--wait']);
      expect(r.exit).toBe(1);
      expect(err(r).code).toBe('RUN_FAILED');
      expect(err(r).message).toContain('HTTP node: 500');
    });

    it('with --wait gives up at the timeout without losing the execution id', async () => {
      const c = setup(base, { runStatuses: ['running'] });
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--wait', '--timeout', '3']);
      expect(r.exit).toBe(1);
      expect(err(r).code).toBe('RUN_TIMEOUT');
      expect(err(r).message).toContain(FAKE_EXECUTION_ID);
      expect(err(r).hint).toContain(FAKE_EXECUTION_ID);
      expect(c.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3000 + 3000);
    });

    it('stops waiting on a run that is suspended, and does not call that a failure', async () => {
      const c = setup(base, { runStatuses: ['running', 'waiting'] });
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--wait']);
      expect(r.exit).toBe(0);
      expect(data(r)).toMatchObject({ status: 'waiting' });
    });

    it('refuses a flow that is switched off with exit 6 and points at deploy', async () => {
      const r = await run(setup(), ['flows', 'run', FAKE_FLOW_ID]);
      expect(r.exit).toBe(6);
      expect(err(r).code).toBe('FLOW_NOT_LIVE');
      expect(err(r).hint).toContain('flows enable');
    });

    it('runs a switched-off flow with --draft, says so, and leaves the flow off', async () => {
      const c = setup();
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--draft']);
      expect(r.exit).toBe(0);
      expect(data(r)).toMatchObject({ status: 'queued' });
      expect(c.ctx.logs.join('\n')).toContain('draft run');
      expect(c.api.remote.enabled).toBe(false);
    });

    describe('--file', () => {
      it('runs the file as it is on disk, saves nothing, and tells where the record is kept', async () => {
        const c = setup();
        const r = await run(c, ['flows', 'run', '--file', 'flows/hello.fdl', '--payload', '{"n":2}', '--target', 'start']);
        expect(r.exit).toBe(0);
        expect(data(r)).toMatchObject({ id: FAKE_SCRATCH_ID, inline: true, executionId: FAKE_EXECUTION_ID, status: 'queued', expiresAt: '2026-01-06T10:00:00.000Z' });
        const body = sent(c, 'POST', '/runs')[0]!.body as { definition: string; name: string; payload: unknown; target: string };
        expect(JSON.parse(body.definition).nodes.length).toBeGreaterThan(0);
        expect(body).toMatchObject({ payload: { n: 2 }, target: 'start' });
        expect(c.ctx.logs.join('\n')).toContain(`flows runs ${FAKE_SCRATCH_ID}`);
        expect(c.ctx.logs.join('\n')).toContain('Nothing was saved');
        expect(sent(c, 'POST', '/run')).toHaveLength(0);
        expect(sent(c, 'POST', '/flows')).toHaveLength(0);
      });

      it('with --wait follows the scratch run to its result', async () => {
        const c = setup(base, { runStatuses: ['running', 'completed'] });
        const r = await run(c, ['flows', 'run', '--file', 'flows/hello.fdl', '--wait']);
        expect(r.exit).toBe(0);
        expect(data(r)).toMatchObject({ id: FAKE_SCRATCH_ID, inline: true, status: 'completed', result: '{"sum":15}' });
        expect(c.api.requests.some((q) => q.path === `/api/cli/v1/flows/${FAKE_SCRATCH_ID}/executions/${FAKE_EXECUTION_ID}`)).toBe(true);
      });

      it('needs exactly one of a flow and --file', async () => {
        const c = setup();
        const none = await run(c, ['flows', 'run']);
        expect(none.exit).toBe(2);
        const both = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--file', 'flows/hello.fdl']);
        expect(both.exit).toBe(2);
        expect(c.api.requests).toHaveLength(0);
      });

      it('checks the file before using the network: wrong type, missing, or invalid FDL', async () => {
        const c = setup({ ...base, '/work/flows/x.json': '{}', '/work/flows/bad.fdl': '#fdl 1\nflow "x"\na(std.const) value="oops\n' });
        expect((await run(c, ['flows', 'run', '--file', 'flows/x.json'])).exit).toBe(2);
        expect((await run(c, ['flows', 'run', '--file', 'flows/gone.fdl'])).exit).toBe(5);
        expect((await run(c, ['flows', 'run', '--file', 'flows/bad.fdl'])).exit).toBe(3);
        expect(c.api.requests).toHaveLength(0);
      });

      it('reports a full scratch allowance as a conflict with a way out', async () => {
        const r = await run(setup(base, { scratchFull: true }), ['flows', 'run', '--file', 'flows/hello.fdl']);
        expect(r.exit).toBe(6);
        expect(err(r).code).toBe('CONFLICT');
        expect(err(r).hint).toContain('flows run --draft');
      });

      it('needs flows:run', async () => {
        const r = await run(setup(base, { scopes: ['account:read', 'flows:read', 'executions:read'] }), ['flows', 'run', '--file', 'flows/hello.fdl']);
        expect(r.exit).toBe(4);
      });
    });

    it('needs flows:run', async () => {
      const c = setup(base, { scopes: ['account:read', 'flows:read', 'executions:read'] });
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID]);
      expect(r.exit).toBe(4);
      expect(err(r).hint).toContain('flows:run');
    });

    it('passes a rate limit through as exit 7 with the wait', async () => {
      const c = setup(base, {
        override: (req) => (req.path.endsWith('/run') ? new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Monthly limit reached' } }), { status: 429, headers: { 'retry-after': '90' } }) : undefined),
      });
      live(c);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID]);
      expect(r.exit).toBe(7);
      expect(err(r).hint).toContain('90');
    });
  });

  describe('runs and usage', () => {
    it('lists recent runs, and reads one in full', async () => {
      const c = setup();
      const list = await run(c, ['flows', 'runs', FAKE_FLOW_ID]);
      expect((data(list).executions as unknown[]).length).toBe(1);
      const one = await run(c, ['flows', 'runs', FAKE_FLOW_ID, '--execution', FAKE_EXECUTION_ID]);
      expect(data(one).execution).toMatchObject({ id: FAKE_EXECUTION_ID });
      expect((await run(c, ['flows', 'runs', FAKE_FLOW_ID, '--execution', 'nope'])).exit).toBe(2);
    });

    it('marks a draft run in the human listing and in the detail', () => {
      const run = { id: FAKE_EXECUTION_ID, status: 'completed', error: null, durationMs: 5, createdAt: '2026-01-05T10:00:00.000Z' };
      const show = (d: unknown) => flowsRuns.render?.(d as never, {} as never) ?? '';
      const plain = show({ id: FAKE_FLOW_ID, executions: [{ ...run }] });
      const draft = show({ id: FAKE_FLOW_ID, executions: [{ ...run, draft: true }] });
      expect(plain).not.toContain('(draft)');
      expect(draft).toContain('5 ms  (draft)');
      expect(show({ id: FAKE_FLOW_ID, execution: { ...run, draft: true } })).toContain('completed  (draft)');
    });

    it('works from a linked file', async () => {
      const r = await run(setup(linked()), ['flows', 'runs', 'flows/hello.fdl']);
      expect(data(r).id).toBe(FAKE_FLOW_ID);
    });

    it('reports usage and keeps an unreadable counter distinct from zero', async () => {
      const r = await run(setup(), ['usage']);
      expect(data(r)).toMatchObject({ plan: 'pro', runs: { used: 7, limit: 100 }, outbound: { used: null, limit: 5000 }, resetAt: '2026-12-01T00:00:00.000Z' });
    });

    it('lists organizations and needs account:read', async () => {
      const r = await run(setup(), ['orgs', 'list']);
      expect(data(r)).toEqual({ orgs: [{ id: 'org_acme', name: 'Acme', slug: 'acme', role: 'admin', plan: 'team', current: false }] });
      expect(orgsList.render?.(data(r) as never, {} as never)).toContain('org_acme  Acme  admin, team plan');
      const denied = await run(setup(base, { scopes: ['flows:read'] }), ['orgs', 'list']);
      expect(denied.exit).toBe(4);
    });
  });
});

describe('idempotency keys', () => {
  const all = ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'executions:read'];
  const env = { INITFINITY_TOKEN: FAKE_TOKEN };
  const base = { '/work/flows/hello.fdl': HELLO_FDL, '/work/.git/HEAD': 'ref: refs/heads/main\n' };
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;
  const keyOf = (req: { headers: Headers }) => req.headers.get('idempotency-key');
  const setup = (files: Record<string, string> = base, options: FakeApiOptions = {}) => {
    const c = cloud({ scopes: all, ...options }, env, files);
    c.api.remote.enabled = true;
    return c;
  };
  /** Makes the first `n` calls to a path fail the way a dropped connection does. */
  const dropFirst = (c: ReturnType<typeof cloud>, pathEnd: string, n: number, how: 'throw' | 503 | 500 = 'throw') => {
    const real = c.ctx.fetch!;
    let left = n;
    c.ctx.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      if (url.pathname.endsWith(pathEnd) && init?.method === 'POST' && left-- > 0) {
        // The server did the work; only the answer is lost, which is the case keys exist for.
        await real(input, init);
        if (how === 'throw') throw Object.assign(new TypeError('fetch failed'), { cause: new Error('ECONNRESET') });
        return new Response(JSON.stringify({ error: { code: 'unavailable', message: 'try later' } }), { status: how });
      }
      return real(input, init);
    }) as typeof fetch;
  };

  it('sends a fresh key on creating a flow and starting a run, and a different one each call', async () => {
    const c = setup();
    await run(c, ['flows', 'push', 'flows/hello.fdl']);
    await run(c, ['flows', 'run', FAKE_FLOW_ID]);
    await run(c, ['flows', 'run', FAKE_FLOW_ID]);
    const keys = c.api.requests.filter((r) => r.method === 'POST').map(keyOf);
    expect(keys).toHaveLength(3);
    expect(keys.every((k) => /^[0-9a-f-]{36}$/.test(k ?? ''))).toBe(true);
    expect(new Set(keys).size).toBe(3);
  });

  it('sends no key on reads or on updates, which already have If-Match', async () => {
    const c = setup({ ...base, '/work/.initfinity/links.json': JSON.stringify({ version: 1, links: { [API]: { 'flows/hello.fdl': { id: FAKE_FLOW_ID, etag: '"abc123"' } } } }) });
    await c.ctx.fs.writeFile('/work/flows/hello.fdl', HELLO_FDL.replace('value=10', 'value=11'));
    await run(c, ['flows', 'push', 'flows/hello.fdl']);
    await run(c, ['flows', 'runs', FAKE_FLOW_ID]);
    expect(c.api.requests.some((r) => keyOf(r) !== null)).toBe(false);
  });

  it('uses the key it is given, and a repeat with it replays instead of running again', async () => {
    const c = setup();
    const first = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--idempotency-key', 'job-9']);
    expect(data(first)).toMatchObject({ replayed: false, executionId: FAKE_EXECUTION_ID });
    const again = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--idempotency-key', 'job-9']);
    expect(data(again)).toMatchObject({ replayed: true, executionId: FAKE_EXECUTION_ID });
    expect(c.ctx.logs.join('\n')).toContain('already started');
    expect(c.api.requests.filter((r) => r.method === 'POST').every((r) => keyOf(r) === 'job-9')).toBe(true);
  });

  it('a replayed push-create still links the file', async () => {
    const c = setup();
    await run(c, ['flows', 'push', 'flows/hello.fdl', '--idempotency-key', 'p1']);
    c.ctx.fs.files.delete('/work/.initfinity/links.json');
    const again = await run(c, ['flows', 'push', 'flows/hello.fdl', '--idempotency-key', 'p1']);
    expect(data(again)).toMatchObject({ action: 'created', replayed: true, id: FAKE_NEW_FLOW_ID });
    expect(JSON.parse(await c.ctx.fs.readText('/work/.initfinity/links.json')).links[API]['flows/hello.fdl'].id).toBe(FAKE_NEW_FLOW_ID);
  });

  it('refuses a key reused for a different request, as a usage error', async () => {
    const c = setup();
    await run(c, ['flows', 'run', FAKE_FLOW_ID, '--payload', '{"a":1}', '--idempotency-key', 'k']);
    const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--payload', '{"a":2}', '--idempotency-key', 'k']);
    expect(r.exit).toBe(2);
    expect(err(r).hint).toContain('different --idempotency-key');
  });

  it.each(['', 'has space', 'a/b', 'x'.repeat(129)])('rejects the malformed key %j before sending anything', async (key) => {
    const c = setup();
    const r = await run(c, ['flows', 'run', FAKE_FLOW_ID, '--idempotency-key', key]);
    expect(r.exit).toBe(2);
    expect(c.api.requests).toHaveLength(0);
  });

  describe('retries', () => {
    it('after a lost response retries with the same key and gets the first run back, not a second', async () => {
      const c = setup();
      dropFirst(c, '/run', 1);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID]);
      expect(r.exit).toBe(0);
      expect(data(r)).toMatchObject({ replayed: true, executionId: FAKE_EXECUTION_ID });
      const posts = c.api.requests.filter((q) => q.method === 'POST');
      expect(posts).toHaveLength(2);
      expect(keyOf(posts[0]!)).toBe(keyOf(posts[1]!));
      expect(c.sleeps).toEqual([500]);
      expect(c.ctx.logs.join('\n')).toContain('retrying');
    });

    it.each([503, 500] as const)('also retries a %i', async (status) => {
      const c = setup();
      dropFirst(c, '/run', 1, status);
      expect((await run(c, ['flows', 'run', FAKE_FLOW_ID])).exit).toBe(0);
    });

    it('gives up after three attempts with the network exit code', async () => {
      const c = setup();
      dropFirst(c, '/run', 5);
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID]);
      expect(r.exit).toBe(8);
      expect(c.api.requests.filter((q) => q.method === 'POST')).toHaveLength(3);
      expect(c.sleeps).toEqual([500, 1500]);
    });

    it('waits and retries while the first request is still running', async () => {
      let busy = 1;
      const c = setup(base, {
        override: (req) => (req.method === 'POST' && req.path.endsWith('/run') && busy-- > 0
          ? new Response(JSON.stringify({ error: { code: 'idempotency_in_progress', message: 'still running' } }), { status: 409, headers: { 'retry-after': '1' } })
          : undefined),
      });
      expect((await run(c, ['flows', 'run', FAKE_FLOW_ID])).exit).toBe(0);
      expect(c.sleeps).toEqual([500]);
    });

    it('does not retry what a retry cannot fix', async () => {
      const c = setup(base, { scopes: ['account:read', 'flows:read'] });
      const r = await run(c, ['flows', 'run', FAKE_FLOW_ID]);
      expect(r.exit).toBe(4);
      expect(c.api.requests).toHaveLength(1);
      const off = setup();
      off.api.remote.enabled = false;
      expect((await run(off, ['flows', 'run', FAKE_FLOW_ID])).exit).toBe(6);
      expect(off.api.requests).toHaveLength(1);
    });

    it('never retries a request that has no key', async () => {
      const c = setup();
      const real = c.ctx.fetch!;
      let calls = 0;
      c.ctx.fetch = (async (...a: Parameters<typeof fetch>) => { calls++; if (calls === 1) throw new TypeError('fetch failed'); return real(...a); }) as typeof fetch;
      expect((await run(c, ['flows', 'list'])).exit).toBe(8);
      expect(calls).toBe(1);
    });
  });
});

describe('open, handing a large flow to the editor', () => {
  const WRITE = ['account:read', 'flows:write'];
  const nodes = Array.from({ length: 4000 }, (_, i) => ({ id: `n${i}`, type: 'std.const', version: 1, config: { value: `m${i}-${Math.sin(i)}` } }));
  const BIG = { '/work/big.flow': JSON.stringify({ format: 'initfinity.flow/1', id: 'b', name: 'big', nodes, edges: [] }) };
  const signedIn = async (c: ReturnType<typeof cloud>) => c.credentials.save(API, { token: FAKE_TOKEN, expiresAt: '2027-01-01T00:00:00.000Z', scopes: ['flows:write'] });

  it('stores the flow with the API and returns a link that carries only the handoff id', async () => {
    const c = cloud({ scopes: WRITE }, {}, BIG);
    await signedIn(c);
    const r = await run(c, ['open', 'big.flow']);
    expect(r.envelope).toMatchObject({ ok: true, data: { method: 'handoff', launched: true, expiresAt: '2026-01-06T00:05:00.000Z', url: `https://initfinity.io/app#open=h.${FAKE_HANDOFF_ID}` } });
    const post = c.api.requests.find((q) => q.path === '/api/cli/v1/handoffs');
    expect(post?.headers.get('x-initfinity-client')).toBe('cli');
    expect((post?.body as { payload: string }).payload.length).toBeGreaterThan(28 * 1024);
    expect(c.ctx.openUrl).toHaveBeenCalledWith(`https://initfinity.io/app#open=h.${FAKE_HANDOFF_ID}`);
  });

  it('also hands off with --print-url when the flow is over the link limit', async () => {
    const c = cloud({ scopes: WRITE }, { INITFINITY_TOKEN: FAKE_TOKEN }, BIG);
    const r = await run(c, ['open', 'big.flow', '--print-url']);
    expect(r.envelope).toMatchObject({ data: { method: 'handoff', launched: false } });
    expect(c.ctx.openUrl).not.toHaveBeenCalled();
  });

  it('keeps small flows on the fragment and never calls the API', async () => {
    const c = cloud();
    await signedIn(c);
    const r = await run(c, ['open', 'flows/hello.fdl']);
    expect(r.envelope).toMatchObject({ data: { method: 'fragment' } });
    expect(c.api.requests).toHaveLength(0);
  });

  it('says how to sign in, or to drag a file, when there is no sign-in', async () => {
    const c = cloud({ scopes: WRITE }, {}, BIG);
    const r = await run(c, ['open', 'big.flow']);
    expect(err(r)).toMatchObject({ code: 'USAGE_INVALID_VALUE' });
    expect(err(r).hint).toContain('initfinity login');
    expect(err(r).hint).toContain('convert');
    expect(c.api.requests).toHaveLength(0);
  });

  it('passes on the API refusing a token without flows:write', async () => {
    const c = cloud({ scopes: ['flows:read'] }, {}, BIG);
    await signedIn(c);
    const r = await run(c, ['open', 'big.flow']);
    expect(err(r).code).toBe('AUTH_REQUIRED');
    expect(c.ctx.openUrl).not.toHaveBeenCalled();
  });

  it('cannot reach the API without a network, as under MCP', async () => {
    const c = cloud({ scopes: WRITE }, {}, BIG);
    await signedIn(c);
    (c.ctx as { fetch?: unknown }).fetch = undefined;
    expect(err(await run(c, ['open', 'big.flow']))).toMatchObject({ code: 'USAGE_INVALID_VALUE' });
  });
});

describe('plugin publish, status and terms', () => {
  const plugin = (name = 'my-plugin') => ({
    [`/work/plugins/${name}/manifest.json`]: JSON.stringify({ name, version: '1.0.0', description: 'd', capabilities: ['ui'] }),
    [`/work/plugins/${name}/index.js`]: 'export async function register(api) {}\n',
  });
  const make = (options: FakeApiOptions = {}) => cloud({ scopes: ['account:read', 'plugins:publish'], ...options }, { INITFINITY_TOKEN: FAKE_TOKEN }, plugin());
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;

  it('refuses until the terms version is accepted, and says which version to accept', async () => {
    const c = make();
    const r = await run(c, ['plugin', 'publish', 'plugins/my-plugin']);
    expect(err(r).code).toBe('AUTH_REQUIRED');
    expect(err(r).hint).toContain('--accept-terms v-test');
    expect(data(await run(c, ['plugin', 'publish', 'plugins/my-plugin', '--accept-terms', 'v-test']))).toMatchObject({ name: 'my-plugin', version: '1.0.0', status: 'pending' });
    // Accepted once, it stays accepted.
    expect(data(await run(c, ['plugin', 'publish', 'plugins/my-plugin']))).toMatchObject({ status: 'pending' });
  });

  it('uploads a .ifp made by pack and refuses a path that is neither a folder nor a package', async () => {
    const c = make();
    await run(c, ['plugin', 'pack', 'plugins/my-plugin', '--out', 'my.ifp']);
    expect(data(await run(c, ['plugin', 'publish', 'my.ifp', '--accept-terms', 'v-test']))).toMatchObject({ name: 'my-plugin' });
    expect(err(await run(c, ['plugin', 'publish', 'nope.ifp'])).code).toBe('NOT_FOUND');
    expect(err(await run(c, ['plugin', 'publish', 'missing-folder'])).code).toBe('NOT_FOUND');
  });

  it('hides a plugin for its author and treats someone else\'s as not found', async () => {
    const c = make();
    expect(data(await run(c, ['plugin', 'withdraw', 'my-plugin']))).toEqual({ name: 'my-plugin', hidden: 2 });
    expect(err(await run(c, ['plugin', 'withdraw', 'other-plugin'])).code).toBe('NOT_FOUND');
  });

  it('needs the plugins:publish scope', async () => {
    const c = cloud({ scopes: ['account:read', 'flows:publish'] }, { INITFINITY_TOKEN: FAKE_TOKEN }, plugin());
    expect(err(await run(c, ['plugin', 'publish', 'plugins/my-plugin', '--accept-terms', 'v-test'])).hint).toContain('plugins:publish');
  });

  it('shows the terms and the status of a version, and a stranger\'s plugin as not found', async () => {
    const c = make();
    expect(data(await run(c, ['plugin', 'terms']))).toEqual({ version: 'v-test', text: 'Test terms' });
    expect(data(await run(c, ['plugin', 'status', 'my-plugin', '1.0.0']))).toMatchObject({ status: 'pending', reviewNote: null });
    expect(err(await run(c, ['plugin', 'status', 'other-plugin', '1.0.0'])).code).toBe('NOT_FOUND');
  });
});

describe('flows publish and unpublish', () => {
  const scopes = ['account:read', 'flows:read', 'flows:write', 'flows:publish'];
  const env = { INITFINITY_TOKEN: FAKE_TOKEN };
  const make = (options: FakeApiOptions = {}) => cloud({ scopes, ...options }, env);
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;

  it('publishes the stored flow, prints the public address and warns that it is public', async () => {
    const c = make();
    const logs: string[] = [];
    c.ctx.log = (m: string) => void logs.push(m);
    const r = await run(c, ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'daily-digest', '--title', 'Daily digest']);
    expect(r.exit).toBe(0);
    expect(data(r)).toEqual({ id: FAKE_FLOW_ID, slug: 'daily-digest', title: 'Daily digest', url: `${API}/f/dev/daily-digest` });
    expect(logs.join('\n')).toContain('this page is public');
    const sent = c.api.requests.find((q) => q.method === 'POST' && q.path.endsWith('/publish'));
    expect(sent?.body).toEqual({ slug: 'daily-digest', title: 'Daily digest' });
  });

  it('sends no definition: the server publishes what is stored', async () => {
    const c = make();
    await run(c, ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'daily-digest']);
    const sent = c.api.requests.find((q) => q.path.endsWith('/publish'));
    expect(Object.keys(sent?.body as object)).toEqual(['slug']);
  });

  it('unpublishes a page, then reports NOT_FOUND for a page that is already gone', async () => {
    const c = make();
    await run(c, ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'daily-digest']);
    const gone = await run(c, ['flows', 'unpublish', 'daily-digest']);
    expect(gone.exit).toBe(0);
    expect(data(gone)).toEqual({ slug: 'daily-digest', unpublished: true });
    const again = await run(c, ['flows', 'unpublish', 'daily-digest']);
    expect(err(again).code).toBe('NOT_FOUND');
  });

  it('lists published pages with full addresses, and shows the page that publish just added', async () => {
    const c = make();
    await run(c, ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'new-page']);
    const r = await run(c, ['flows', 'published']);
    expect(r.exit).toBe(0);
    const pages = (data(r) as { pages: Array<{ slug: string; url: string }> }).pages;
    expect(pages.map((p) => p.slug).sort()).toEqual(['daily-digest', 'new-page']);
    expect(pages.find((p) => p.slug === 'new-page')?.url).toBe(`${API}/f/dev/new-page`);
    expect(err(await run(c, ['flows', 'published', '--limit', '0'])).code).toBe('USAGE_INVALID_VALUE');
  });

  it('maps a blocked publish to PUBLISH_BLOCKED (exit 3)', async () => {
    const c = make({ publishBlocked: 'This flow has a plaintext secret in a field' });
    const r = await run(c, ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'daily-digest']);
    expect(err(r).code).toBe('PUBLISH_BLOCKED');
    expect(r.exit).toBe(3);
  });

  it('reports a bad slug as an invalid value', async () => {
    const r = await run(make(), ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'X']);
    expect(err(r).code).toBe('USAGE_INVALID_VALUE');
  });

  it('asks for the flows:publish scope when the token lacks it', async () => {
    const c = cloud({ scopes: ['account:read', 'flows:read', 'flows:write', 'flows:deploy'] }, env);
    const r = await run(c, ['flows', 'publish', FAKE_FLOW_ID, '--slug', 'daily-digest']);
    expect(err(r).code).toBe('AUTH_REQUIRED');
    expect(err(r).message + err(r).hint).toContain('flows:publish');
  });
});

describe('credentials', () => {
  const scopes = ['account:read', 'credentials:manage'];
  const env = { INITFINITY_TOKEN: FAKE_TOKEN };
  const SECRET = 'xoxb-never-print-this';
  const make = (options: FakeApiOptions = {}, secret: string | null = SECRET) => {
    const c = cloud({ scopes, ...options }, env);
    (c.ctx as { readSecret?: unknown }).readSecret = secret === null ? undefined : vi.fn(async () => secret);
    return c;
  };
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;

  it('lists names and ids only', async () => {
    const r = await run(make(), ['credentials', 'list']);
    expect(r.exit).toBe(0);
    expect(data(r)).toEqual({ credentials: [{ id: FAKE_CREDENTIAL_ID, name: 'Slack webhook', provider: 'slack', createdAt: '2026-01-04T00:00:00.000Z', updatedAt: '2026-01-04T00:00:00.000Z' }] });
  });

  it('sends the value in the body once and never prints it, in output, logs or the request path', async () => {
    const c = make();
    const logs: string[] = [];
    c.ctx.log = (m: string) => void logs.push(m);
    const r = await run(c, ['credentials', 'create', '--name', 'Stripe', '--provider', 'stripe']);
    expect(r.exit).toBe(0);
    expect(data(r)).toMatchObject({ name: 'Stripe', provider: 'stripe' });
    expect(c.api.secretsReceived).toEqual([SECRET]);
    expect(JSON.stringify(r.envelope)).not.toContain(SECRET);
    expect(logs.join('\n')).not.toContain(SECRET);
    for (const q of c.api.requests) {
      expect(q.path).not.toContain(SECRET);
      expect(q.query.toString()).not.toContain(SECRET);
    }
    expect(JSON.stringify(c.api.requests.filter((q) => q.method !== 'POST'))).not.toContain(SECRET);
  });

  it('refuses a value on the command line', async () => {
    const r = await run(make(), ['credentials', 'create', '--name', 'x', '--value', SECRET]);
    expect(err(r).code).toBe('USAGE_UNKNOWN_FLAG');
    expect(JSON.stringify(r.envelope)).not.toContain(SECRET);
  });

  it('asks for a value it cannot get without a terminal or pipe, and for an empty one', async () => {
    expect(err(await run(make({}, null), ['credentials', 'create', '--name', 'x'])).code).toBe('USAGE_MISSING_VALUE');
    const empty = make({}, '');
    expect(err(await run(empty, ['credentials', 'create', '--name', 'x'])).code).toBe('USAGE_MISSING_VALUE');
    expect(empty.api.secretsReceived).toEqual([]);
  });

  it('replaces a value, keeping the id', async () => {
    const c = make({}, 'rotated-value');
    const r = await run(c, ['credentials', 'replace', FAKE_CREDENTIAL_ID]);
    expect(r.exit).toBe(0);
    expect(data(r)).toMatchObject({ id: FAKE_CREDENTIAL_ID });
    expect(c.api.secretsReceived).toEqual(['rotated-value']);
    expect(JSON.stringify(r.envelope)).not.toContain('rotated-value');
  });

  it('deletes, reports a missing one, and needs --force while a live flow uses it', async () => {
    const plain = make();
    expect((await run(plain, ['credentials', 'delete', FAKE_CREDENTIAL_ID])).exit).toBe(0);
    expect(err(await run(plain, ['credentials', 'delete', FAKE_CREDENTIAL_ID])).code).toBe('NOT_FOUND');

    const used = make({ credentialInUse: true });
    const refused = await run(used, ['credentials', 'delete', FAKE_CREDENTIAL_ID]);
    expect(err(refused).code).toBe('CONFLICT');
    expect(err(refused).hint).toContain('--force');
    expect((await run(used, ['credentials', 'delete', FAKE_CREDENTIAL_ID, '--force'])).exit).toBe(0);
  });

  it('needs the credentials:manage scope', async () => {
    const c = cloud({ scopes: ['account:read', 'flows:read'] }, env);
    expect(err(await run(c, ['credentials', 'list'])).code).toBe('AUTH_REQUIRED');
  });

});

describe('backups', () => {
  const env = { INITFINITY_TOKEN: FAKE_TOKEN };
  const make = (options: FakeApiOptions = {}) => cloud({ scopes: ['account:read', 'backups:manage'], ...options }, env);
  const data = (r: Awaited<ReturnType<typeof run>>) => (r.envelope as { data: Record<string, unknown> }).data;
  const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6]);
  const withFile = async (c: ReturnType<typeof make>, name = 'nightly.zip', bytes: Uint8Array = ZIP) => {
    await c.ctx.fs.writeFile(`/work/${name}`, bytes);
    return c;
  };

  it('lists backups with the space used', async () => {
    const r = await run(make(), ['backups', 'list']);
    expect(r.exit).toBe(0);
    expect(data(r)).toMatchObject({ usedBytes: 2_000_000, quotaBytes: 50_000_000, backups: [{ name: 'old.zip', size: 2_000_000 }] });
  });

  it('uploads straight to storage without the token, then registers it', async () => {
    const c = await withFile(make());
    const r = await run(c, ['backups', 'create', 'nightly.zip']);
    expect(r.exit).toBe(0);
    expect(data(r)).toMatchObject({ backup: { name: 'nightly.zip', size: ZIP.length } });
    expect(c.api.uploads).toEqual([{ url: 'https://storage.example/put?sig=1', bytes: ZIP.length, authorized: false }]);
    const asked = c.api.requests.filter((q) => q.path === '/api/cli/v1/backups/uploads');
    expect(asked[0]!.body).toEqual({ name: 'nightly.zip', size: ZIP.length });
    expect(c.api.requests.find((q) => q.method === 'POST' && q.path === '/api/cli/v1/backups')!.body).toEqual({ key: 'backups/user/abc.zip', name: 'nightly.zip' });
  });

  it('uses --name when given', async () => {
    const c = await withFile(make());
    const r = await run(c, ['backups', 'create', 'nightly.zip', '--name', 'before-upgrade']);
    expect(data(r)).toMatchObject({ backup: { name: 'before-upgrade.zip' } });
  });

  it('checks the file before any network call', async () => {
    const c = await withFile(make(), 'notzip.zip', new Uint8Array([1, 2, 3, 4, 5]));
    expect(err(await run(c, ['backups', 'create', 'notzip.zip'])).code).toBe('USAGE_INVALID_VALUE');
    expect(err(await run(c, ['backups', 'create', 'readme.txt'])).code).toBe('USAGE_INVALID_VALUE');
    expect(err(await run(c, ['backups', 'create', 'missing.zip'])).code).toBe('NOT_FOUND');
    expect(err(await run(c, ['backups', 'create', 'notzip.zip', '--name', 'a/b'])).code).toBe('USAGE_INVALID_VALUE');
    expect(c.api.requests).toHaveLength(0);
  });

  it('maps a plan that does not include backups to exit 4 and registers nothing', async () => {
    const c = await withFile(make({ backupsNeedPlan: true }));
    const r = await run(c, ['backups', 'create', 'nightly.zip']);
    expect(err(r).code).toBe('AUTH_REQUIRED');
    expect(c.api.uploads).toHaveLength(0);
  });

  it('refuses a storage address that is not https', async () => {
    const c = await withFile(make({ override: (q) => (q.path === '/api/cli/v1/backups/uploads' ? new Response(JSON.stringify({ uploadUrl: 'http://storage.example/put', key: 'k', expiresIn: 900, name: 'a.zip' }), { status: 200, headers: { 'content-type': 'application/json' } }) : undefined) }));
    expect(err(await run(c, ['backups', 'create', 'nightly.zip'])).code).toBe('NETWORK');
    expect(c.api.uploads).toHaveLength(0);
  });

  it('needs the backups:manage scope', async () => {
    const c = cloud({ scopes: ['account:read'] }, env);
    expect(err(await run(c, ['backups', 'list'])).code).toBe('AUTH_REQUIRED');
  });
});

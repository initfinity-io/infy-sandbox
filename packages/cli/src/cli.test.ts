// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import { CliError, ERROR_TABLE, Registry, createRegistry, defineCommand, parseArgv, runExamples, tokenize, type CommandContext } from './index.js';

import { FAKE_FLOW_ID, FAKE_TOKEN, HELLO_FDL, HELLO_FLOW_JSON, TEST_CATALOG, TEST_PLUGIN_FILES, fakeApi, memoryCredentials, testContext } from './testing.js';
import { DEFAULT_API_URL } from './api.js';
import { CLI_VERSION } from './version.js';
const ctx = (): CommandContext => testContext();

const schema = z.object({
  paths: z.array(z.string()).default([]).meta({ positional: true, description: 'Files' }),
  format: z.enum(['text', 'json']).default('text').meta({ alias: 'f' }),
  limit: z.number().int().default(10),
  strict: z.boolean().default(false),
  color: z.boolean().default(true),
  tag: z.array(z.string()).default([]),
});

describe('argv layer', () => {
  it('parses flags, =, aliases, repeats and positionals', () => {
    expect(parseArgv(schema, ['a.fdl', '--format=json', '--limit', '5', '--strict', '--tag', 'x', '--tag=y', 'b.fdl'])).toMatchObject({
      paths: ['a.fdl', 'b.fdl'],
      format: 'json',
      limit: 5,
      strict: true,
      tag: ['x', 'y'],
    });
    expect(parseArgv(schema, ['-f', 'json']).format).toBe('json');
    expect(parseArgv(schema, ['-f=json']).format).toBe('json');
  });

  it('supports --no-x for booleans and defaults', () => {
    expect(parseArgv(schema, ['--no-color']).color).toBe(false);
    expect(parseArgv(schema, []).color).toBe(true);
    expect(parseArgv(schema, ['--strict=false']).strict).toBe(false);
  });

  it('treats everything after -- as positional and allows negative numbers', () => {
    expect(parseArgv(schema, ['--', '--strict', '-x']).paths).toEqual(['--strict', '-x']);
    expect(parseArgv(schema, ['--limit', '-3']).limit).toBe(-3);
    expect(parseArgv(schema, ['-', 'a']).paths).toEqual(['-', 'a']);
  });

  const fails = (tokens: string[]) => {
    try {
      parseArgv(schema, tokens);
    } catch (e) {
      return e as CliError;
    }
    throw new Error('expected failure');
  };

  it('reports unknown flags with a suggestion', () => {
    const e = fails(['--formt', 'json']);
    expect(e.code).toBe('USAGE_UNKNOWN_FLAG');
    expect(e.hint).toBe('Did you mean --format?');
    expect(e.exit).toBe(2);
  });

  it('reports a missing value, bad number, bad enum and --no- misuse', () => {
    expect(fails(['--limit']).code).toBe('USAGE_MISSING_VALUE');
    expect(fails(['--limit', '--strict']).code).toBe('USAGE_MISSING_VALUE');
    expect(fails(['--limit', 'abc']).code).toBe('USAGE_INVALID_VALUE');
    const e = fails(['--format', 'xml']);
    expect(e.code).toBe('USAGE_INVALID_VALUE');
    expect(e.hint).toContain('text, json');
    expect(fails(['--no-strict=1']).code).toBe('USAGE_INVALID_VALUE');
  });

  it('rejects extra positionals when there is no array positional', () => {
    const one = z.object({ name: z.string().meta({ positional: true }) });
    expect(parseArgv(one, ['a']).name).toBe('a');
    expect(() => parseArgv(one, ['a', 'b'])).toThrowError(/Unexpected argument/);
    try {
      parseArgv(one, []);
    } catch (e) {
      expect((e as CliError).code).toBe('USAGE_MISSING_ARGUMENT');
    }
  });

  it('does not let a positional be set as a flag', () => {
    expect(() => parseArgv(schema, ['--paths', 'a'])).toThrowError(/Unknown option/);
  });
});

describe('registry', () => {
  const reg = createRegistry();

  it('wraps success and failure in one envelope with exit codes', async () => {
    const ok = await reg.run(['version'], ctx());
    expect(ok.envelope).toEqual({ ok: true, data: { version: CLI_VERSION } });
    expect(Registry.exitCode(ok.envelope)).toBe(0);

    const bad = await reg.run(['version', '--nope'], ctx());
    expect(bad.envelope.ok).toBe(false);
    expect(Registry.exitCode(bad.envelope)).toBe(2);
    if (!bad.envelope.ok) {
      expect(bad.envelope.error.code).toBe('USAGE_UNKNOWN_FLAG');
      expect(bad.envelope.error.docs).toBe('https://initfinity.io/docs/cli/errors#USAGE_UNKNOWN_FLAG');
    }
  });

  it('suggests a command for a typo', async () => {
    const r = await reg.run(['verson'], ctx());
    expect(r.envelope.ok).toBe(false);
    if (!r.envelope.ok) {
      expect(r.envelope.error.code).toBe('USAGE_UNKNOWN_COMMAND');
      expect(r.envelope.error.hint).toBe('Did you mean "version"?');
    }
  });

  it('turns handler exceptions into INTERNAL and checks output against the schema', async () => {
    const r2 = new Registry().register(
      defineCommand({ path: ['boom'], summary: 's', examples: [], input: z.object({}), output: z.object({ n: z.number() }), errors: [], scopes: [], effect: 'read', idempotent: true, handler: () => { throw new Error('x'); } }),
      defineCommand({ path: ['wrong'], summary: 's', examples: [], input: z.object({}), output: z.object({ n: z.number() }), errors: [], scopes: [], effect: 'read', idempotent: true, handler: () => ({ n: 'no' }) as never }),
    );
    for (const c of ['boom', 'wrong']) {
      const r = await r2.run([c], ctx());
      expect(r.envelope.ok).toBe(false);
      if (!r.envelope.ok) expect(r.envelope.error.code).toBe('INTERNAL');
    }
  });

  it('rejects duplicates, unknown error codes and bad definitions', () => {
    const base = { summary: 's', examples: [], input: z.object({}), output: z.object({}), errors: [], scopes: [], effect: 'read' as const, idempotent: true, handler: () => ({}) };
    const a = defineCommand({ path: ['a'], ...base });
    expect(() => new Registry().register(a, a)).toThrow(/Duplicate/);
    expect(() => new Registry().register({ ...a, path: ['b'], errors: ['NOPE' as never] })).toThrow(/unregistered/);
    expect(() => defineCommand({ path: [], ...base })).toThrow();
    expect(() => defineCommand({ path: ['Bad'], ...base })).toThrow();
    expect(() => defineCommand({ path: ['d'], ...base, effect: 'destructive' })).toThrow(/destructive/);
  });

  it('longest path wins', async () => {
    const mk = (path: string[], value: string) =>
      defineCommand({ path, summary: value, examples: [], input: z.object({}), output: z.object({ v: z.string() }), errors: [], scopes: [], effect: 'read', idempotent: true, handler: () => ({ v: value }) });
    const r = new Registry().register(mk(['flows'], 'root'), mk(['flows', 'list'], 'list'));
    const out = await r.run(['flows', 'list'], ctx());
    expect(out.envelope).toEqual({ ok: true, data: { v: 'list' } });
  });

  it('every registered error code is in the table with a hint', () => {
    for (const [code, info] of Object.entries(ERROR_TABLE)) {
      expect(info.hint.length, code).toBeGreaterThan(5);
      expect(info.exit, code).toBeGreaterThan(0);
    }
  });
});

describe('adapters', () => {
  const reg = createRegistry();

  it('renders help and a markdown reference', () => {
    expect(reg.helpTop()).toContain('version');
    const help = reg.helpFor(reg.list().find((c) => c.path[0] === 'version')!);
    expect(help).toContain('Usage: initfinity version [options]');
    expect(help).toContain('-v, --verbose');
    expect(reg.toMarkdown()).toContain('## initfinity version');
  });

  it('derives MCP tools with annotations', () => {
    const tool = reg.toMcpTools().find((t) => t.name === 'version')!;
    expect(tool.name).toBe('version');
    expect(tool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
    expect(JSON.stringify(tool.inputSchema)).toContain('verbose');
  });

  it('runs every example and all succeed', async () => {
    // Examples that reach the network (self-update) get a registry that answers with the current version.
    // Cloud examples (login, whoami, flows) talk to a stand-in for the API.
    const online = () => {
      const api = fakeApi({ scopes: ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'flows:publish', 'plugins:publish', 'credentials:manage', 'backups:manage', 'executions:read'] });
      // The example flow is already live, so the run examples have something to run.
      api.remote.enabled = true;
      // hello.fdl is already linked to the cloud flow, in step with it, so push, diff and unlink have something to act on.
      const files = {
        '/work/flows/hello.fdl': HELLO_FDL,
        '/work/flows/hello.json': HELLO_FLOW_JSON,
        '/work/candidates.json': JSON.stringify({ 'std.const': { version: '1.1.0' } }),
        '/work/.infy/packs.json': JSON.stringify({ installed: { 'std.const': { version: '1.0.0' } }, pins: { 'std.const': '1.0.0' } }),
        '/work/src/echo.js': 'export default { run() { return {}; } };',
        '/work/evals/hello.eval.json': JSON.stringify({ format: 'initfinity.eval/1', flow: '../flows/hello.json', cases: [{ name: 'greets', expected: { 'greeting.out': 'hello' } }] }),
        '/work/flows/hooked.json': JSON.stringify({ format: 'initfinity.flow/1', id: 'hooked', name: 'hooked', triggers: [{ id: 'hook', kind: 'webhook', config: { method: 'POST', path: '/x' } }], nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 1 } }], edges: [] }),
        '/work/base.fdl': HELLO_FDL,
        '/work/ours.fdl': HELLO_FDL,
        '/work/theirs.fdl': HELLO_FDL,
        '/work/nightly.zip': new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]),
        '/work/.git/HEAD': 'ref: refs/heads/main\n',
        ...TEST_PLUGIN_FILES,
        '/work/.initfinity/links.json': JSON.stringify({ version: 1, links: { [DEFAULT_API_URL]: { 'flows/hello.fdl': { id: FAKE_FLOW_ID, etag: '"abc123"' } } } }),
      };
      return Object.assign(testContext(files), {
        env: { INITFINITY_TOKEN: FAKE_TOKEN },
        credentials: memoryCredentials(),
        sleep: async () => undefined,
        readSecret: async () => 'example-secret-value',
        fetch: (async (input: URL | RequestInfo, init?: RequestInit) => {
          const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
          if (url.pathname === '/cli/catalog.json') return new Response(JSON.stringify(TEST_CATALOG), { headers: { etag: '"cat1"' } });
          return url.pathname.startsWith('/api/cli/v1') || url.host === 'storage.example' ? api.fetch(input, init) : new Response(JSON.stringify({ latest: '0.1.0' }));
        }) as typeof fetch,
        install: { execPath: '/usr/bin/node', moduleUrl: 'file:///usr/lib/node_modules/initfinity/dist/main.js', platform: 'linux' as const, arch: 'x64', musl: false, sea: false },
      });
    };
    const results = await runExamples(reg, online);
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) expect(r.envelope.ok, r.cmd + ' ' + JSON.stringify(r.envelope)).toBe(true);
  });

  it('tokenizes quotes', () => {
    expect(tokenize(`initfinity new "my flow" --name='a b' x\\ y ""`)).toEqual(['initfinity', 'new', 'my flow', '--name=a b', 'x y', '']);
    expect(() => tokenize('a "b')).toThrow();
  });
});

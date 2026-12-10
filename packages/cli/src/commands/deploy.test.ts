// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { hashJson } from '@initfinity/runtime';
import { createRegistry } from './index.js';
import { testContext } from '../testing.js';

const reg = createRegistry();
const FLOW = JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 1 } }], edges: [] });

/** A stand-in for the hosted endpoint. Built-in packs ship no bytes, so it checks the flow hash and answers as the hosted side would: awaiting the owner. */
const endpoint = () => {
  const seen: { auth?: string; url?: string } = {};
  const fetch: typeof globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    seen.url = String(input); seen.auth = (init?.headers as Record<string, string>).authorization;
    if (seen.auth !== 'Bearer good') return new Response('{}', { status: 401 });
    const body = JSON.parse(String(init!.body)) as { files: Record<string, { text?: string; base64?: string }> };
    const up = new Map<string, string | Uint8Array>(Object.entries(body.files).map(([k, v]) => [k, v.text ?? new Uint8Array(Buffer.from(v.base64!, 'base64'))]));
    const bundle = JSON.parse(String(up.get('bundle.json')));
    if (hashJson(bundle.flow) !== bundle.flowHash) return new Response(JSON.stringify({ accepted: false, diagnostics: [{ code: 'IF5301', message: 'flow hash mismatch' }] }));
    return new Response(JSON.stringify({ accepted: true, diagnostics: [], bundleHash: hashJson(bundle), awaitingOwnerApproval: true, triggersAttached: false }));
  }) as typeof fetch;
  return { fetch, seen };
};
const go = (argv: string[], env: Record<string, string> = { INFY_DEPLOY_TOKEN: 'good' }, e = endpoint()) =>
  reg.run(['deploy', ...argv], Object.assign(testContext({ '/work/f.json': FLOW }), { env, fetch: e.fetch })).then((r) => ({ ...r, e, data: (r.envelope as { data?: any }).data }));

describe('deploy', () => {
  it('uploads the bundle and reports that the owner still has to approve it', async () => {
    const r = await go(['f.json', '--url', 'https://flows.example.test']);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ accepted: true, awaitingOwnerApproval: true, triggersAttached: false });
    expect(r.e.seen.url).toBe('https://flows.example.test/v1/bundles');
  });
  it('--dry-run sends nothing, and a missing or wrong token is an auth error', async () => {
    const dry = await go(['f.json', '--url', 'https://x.test', '--dry-run'], {});
    expect(dry.exit).toBe(0);
    expect(dry.e.seen.url).toBeUndefined();
    expect((await go(['f.json', '--url', 'https://x.test'], {})).exit).toBe(4);
    expect((await go(['f.json', '--url', 'https://x.test'], { INFY_DEPLOY_TOKEN: 'bad' })).exit).toBe(4);
  });
  it('refuses plain http except on localhost, and exits 3 for a flow that does not compile', async () => {
    expect((await go(['f.json', '--url', 'http://flows.example.test'])).exit).toBe(2);
    expect((await go(['f.json', '--url', 'http://localhost:8787'])).exit).toBe(0);
    const bad = await reg.run(['deploy', 'b.json', '--url', 'https://x.test'], Object.assign(testContext({ '/work/b.json': FLOW.replace('std.const', 'std.nope') }), { env: { INFY_DEPLOY_TOKEN: 'good' } }));
    expect(bad.exit).toBe(3);
  });
});

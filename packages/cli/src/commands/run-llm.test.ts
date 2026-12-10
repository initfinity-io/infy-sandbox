// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import type { Logged } from '@initfinity/runtime';
import { createRegistry } from './index.js';
import { testContext } from '../testing.js';
import { isLoopback } from '../local-host.js';

const reg = createRegistry();
const node = (id: string, type: string, config: object = {}) => ({ id, type, version: 1, config });
const flow = (nodes: object[]) => JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes, edges: [] });
const PLATFORM = flow([node('ask', 'std.llm', { userPrompt: 'hi' })]);
const OWN_KEY = flow([node('ask', 'std.llm', { userPrompt: 'hi', model: 'm', apiKey: 'k', baseUrl: 'https://api.openai.com/v1' })]);

const memStore = () => { const logs = new Map<string, Logged[]>(); return { logs, append: async (id: string, e: Logged) => void logs.set(id, [...(logs.get(id) ?? []), e]), load: async (id: string) => logs.get(id) ?? [], list: async () => [...logs.keys()] }; };
const LLM_ENV = { INFY_LLM_MODEL: 'local-model', INFY_LLM_BASE_URL: 'http://models.example.test/v1', INFY_LLM_KEY: 'sk-test' };

const run = async (argv: string[], file: string, env: Record<string, string> = {}, saved?: { token: string; scopes: string[] }, seen: Array<{ url: string; auth?: string; body: any }> = []) => {
  const llmFetch = async (url: string, init: { body: string; headers?: Record<string, string> }) => { seen.push({ url, auth: init.headers?.authorization, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ choices: [{ message: { content: 'hello back' }, finish_reason: 'stop' }], model: 'local-model' }), { status: 200 }); };
  const credentials = saved ? { load: async () => ({ store: 'file', credential: { token: saved.token, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), scopes: saved.scopes } }), save: async () => 'file', remove: async () => true } : undefined;
  const ctx = { ...testContext({ '/work/f.json': file }), runStore: memStore(), env, llmFetch, ...(credentials ? { credentials } : {}) } as never as ReturnType<typeof testContext>;
  const r = await reg.run(['run', 'f.json', ...argv], ctx);
  if (process.env.DBG) console.log(JSON.stringify((r.envelope as any).data?.diagnostics ?? r.envelope));
  return { ...r, data: (r.envelope as { data?: any }).data, error: (r.envelope as { error?: any }).error, seen };
};

describe('run: std.llm on this machine', () => {
  it('asks for --allow-llm when the flow uses the platform model', async () => {
    const r = await run([], PLATFORM, LLM_ENV);
    expect(r.exit).toBe(13);
    expect(r.data.diagnostics[0].message).toMatch(/--allow-llm/);
    expect(r.seen).toHaveLength(0);
  });

  it('with --allow-llm sends the call to the INFY_LLM_* server and fills in its model', async () => {
    const r = await run(['--allow-llm'], PLATFORM, LLM_ENV);
    expect(r.data.status).toBe('succeeded');
    expect(r.seen).toHaveLength(1);
    expect(r.seen[0]!.url).toBe('http://models.example.test/v1/chat/completions');
    expect(r.seen[0]!.body.model).toBe('local-model');
  });

  it('with no INFY_LLM_* server it uses the signed-in account through the CLI route, with the token and no model', async () => {
    const r = await run(['--allow-llm'], PLATFORM, {}, { token: 'infy_tok', scopes: ['ai:use', 'account:read'] });
    expect(r.data.status).toBe('succeeded');
    expect(r.seen[0]!.url).toBe('https://initfinity.io/api/cli/v1/llm/chat/completions');
    expect(r.seen[0]!.auth).toBe('Bearer infy_tok');
    expect(r.seen[0]!.body).not.toHaveProperty('model');
  });

  it('says to sign in, or to set a server, when there is neither', async () => {
    const r = await run(['--allow-llm'], PLATFORM, {});
    expect(r.data.status).toBe('failed');
    expect(r.data.error.message).toMatch(/infy login.*INFY_LLM_BASE_URL/);
  });

  it('says to approve the ai:use scope when the saved sign-in lacks it', async () => {
    const r = await run(['--allow-llm'], PLATFORM, {}, { token: 'infy_tok', scopes: ['account:read'] });
    expect(r.data.status).toBe('failed');
    expect(r.data.error.message).toMatch(/ai:use/);
  });

  it('names the missing variable when INFY_LLM_* is half set', async () => {
    const r = await run(['--allow-llm'], PLATFORM, { INFY_LLM_MODEL: 'm' });
    expect(r.exit).toBe(2);
    expect(JSON.stringify(r.error)).toMatch(/INFY_LLM_MODEL is set but INFY_LLM_BASE_URL is not/);
  });

  it('a flow with its own key needs no --allow-llm, only the credential variable and its host', async () => {
    const noCred = await run(['--allow-net', 'api.openai.com'], OWN_KEY);
    expect(noCred.exit).toBe(13);
    expect(noCred.data.diagnostics[0].message).toMatch(/INFY_CRED_<NAME>/);
    const noHost = await run([], OWN_KEY, { INFY_CRED_K: 'sk-x' });
    expect(noHost.exit).toBe(13);
    expect(noHost.data.diagnostics[0].message).toMatch(/--allow-net <host>/);
    const ok = await run(['--allow-net', 'api.openai.com'], OWN_KEY, { INFY_CRED_K: 'sk-x' });
    expect(ok.data.status).not.toBe('permission-needed');
  });

  it('knows which hosts are this machine', () => {
    for (const h of ['localhost', '127.0.0.1', '127.9.9.9', '::1', '[::1]', 'api.localhost']) expect(isLoopback(h), h).toBe(true);
    for (const h of ['10.0.0.5', 'example.com', 'localhost.example.com', '128.0.0.1']) expect(isLoopback(h), h).toBe(false);
  });
});

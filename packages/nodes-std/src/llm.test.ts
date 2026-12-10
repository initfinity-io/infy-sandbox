// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, type Permissions } from '@initfinity/runtime';
import { chatMessages, toolSpecs, LLM_MODEL_NEEDED } from './nodes/llm.js';
import { chatRequestBody } from './nodes/llm-openai.js';
import { stdImpls, stdRegistry } from './index.js';

const perms: Permissions = { net: {}, fs: false, env: false, exec: false, code: true, secrets: false, caps: ['llm'] };
type Req = { messages: Array<{ role: string; content: string }>; tools?: unknown[] };
const flowOf = (config: object, inputs: Array<[string, unknown]>) => ({
  format: 'initfinity.flow/1', id: 'f', name: 'f',
  nodes: [...inputs.map(([port, value]) => ({ id: `i_${port}`, type: 'std.const', version: 1, config: { value } })), { id: 'm', type: 'std.llm', version: 1, config: { model: 'x', ...config } }],
  edges: inputs.map(([port]) => ({ from: `i_${port}.out`, to: `m.${port}` })),
});
const go = async (config: object, inputs: Array<[string, unknown]>, reply: object) => {
  const seen: Req[] = [];
  const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, llm: { complete: async (r: never) => { seen.push(r); return reply as never; } } });
  const c = compile(flowOf(config, inputs) as never, stdRegistry(), nh.info);
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const r = await (await runFlow(c.plan!, nh)).done;
  nh.dispose();
  return { r, seen };
};

describe('std.llm tools and messages', () => {
  it('sends tools and the conversation, and returns the model turn and its tool calls', async () => {
    const tools = [{ name: 'search', description: 'Find', inputSchema: { type: 'object' } }];
    const calls = [{ id: 'c1', name: 'search', args: { q: 'x' } }];
    const { r, seen } = await go({ tools }, [['messages', [{ role: 'user', content: 'go' }]]], { text: '', toolCalls: calls });
    expect(seen[0]).toMatchObject({ messages: [{ role: 'user', content: 'go' }], tools });
    expect(r.state.outputs).toMatchObject({ 'm.toolCalls': calls, 'm.message': { role: 'assistant', content: '', toolCalls: calls } });
  });
  it('without tool calls toolCalls is an empty list and the message has no toolCalls key', async () => {
    const { r } = await go({}, [['prompt', 'hi']], { text: 'hello' });
    expect(r.state.outputs).toMatchObject({ 'm.text': 'hello', 'm.toolCalls': [], 'm.message': { role: 'assistant', content: 'hello' } });
    expect(r.state.outputs['m.message']).not.toHaveProperty('toolCalls');
  });
  it('puts system first and the prompt last, around the messages', async () => {
    const { seen } = await go({}, [['system', 'be brief'], ['messages', [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]], ['prompt', 'c']], { text: 'ok' });
    expect(seen[0]!.messages.map((m) => `${m.role}:${m.content}`)).toEqual(['system:be brief', 'user:a', 'assistant:b', 'user:c']);
  });
  it('fails with bad-messages when there is nothing to send, and the compile rejects nothing', async () => {
    const { r } = await go({}, [['system', 's']], { text: 'x' });
    expect(r.status).toBe('failed');
    expect(r.error?.slug).toBe('bad-messages');
  });
  it('validates tools and messages', () => {
    expect(toolSpecs(undefined)).toEqual([]);
    expect(() => toolSpecs('x')).toThrow('list');
    expect(() => toolSpecs([{ name: 'a b' }])).toThrow('unique name');
    expect(() => toolSpecs([{ name: 'a' }, { name: 'a' }])).toThrow('unique name');
    expect(() => toolSpecs([{ name: 'a', inputSchema: 3 }])).toThrow('inputSchema');
    expect(() => chatMessages([{ role: 'robot', content: 'x' }])).toThrow('role must be');
    expect(() => chatMessages([{ role: 'tool', content: 'x' }])).toThrow('toolCallId');
    expect(() => chatMessages([{ role: 'assistant', content: '', toolCalls: [{ id: 1 }] }])).toThrow('toolCalls');
    expect(chatMessages([{ role: 'tool', toolCallId: 'a', content: 'r' }])).toEqual([{ role: 'tool', toolCallId: 'a', content: 'r' }]);
  });
});

describe('std.llm prompts', () => {
  it('fills {{in}} in the configured prompts and reports tokens', async () => {
    const { r, seen } = await go({ systemPrompt: 'Be brief about {{in}}.', userPrompt: 'Rate "{{in}}"' }, [['in', 'tea']], { text: 'ok', usage: { inputTokens: 3, outputTokens: 4 } });
    expect(seen[0]!.messages).toEqual([{ role: 'system', content: 'Be brief about tea.' }, { role: 'user', content: 'Rate "tea"' }]);
    expect([r.state.outputs['m.text'], r.state.outputs['m.tokens'], r.state.outputs['m.json']]).toEqual(['ok', 7, null]);
  });
  it('a wired prompt wins over the configured one, and objects fill as JSON', async () => {
    const a = await go({ userPrompt: 'cfg' }, [['prompt', 'wired']], { text: 'x' });
    expect(a.seen[0]!.messages).toEqual([{ role: 'user', content: 'wired' }]);
    const b = await go({ userPrompt: '{{in}}' }, [['in', { a: 1 }]], { text: 'x' });
    expect(b.seen[0]!.messages).toEqual([{ role: 'user', content: '{"a":1}' }]);
  });
  it('json mode asks the provider for JSON, parses the reply, and fails on text', async () => {
    const ok = await go({ userPrompt: 'q', json: true }, [], { text: '{"s":"pos"}' });
    expect((ok.seen[0] as unknown as { json: boolean }).json).toBe(true);
    expect(ok.r.state.outputs['m.json']).toEqual({ s: 'pos' });
    const bad = await go({ userPrompt: 'q', json: true }, [], { text: 'not json' });
    expect(bad.r.status).toBe('failed');
  });
});

describe('std.llm with the flow author\'s own key', () => {
  const serve = async (status: number, answer: unknown) => {
    const seen: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
    const server = http.createServer((req, res) => {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => { seen.push({ url: req.url ?? '', auth: String(req.headers.authorization ?? ''), body: JSON.parse(b) }); res.statusCode = status; res.end(JSON.stringify(answer)); });
    });
    await new Promise<void>((r) => server.listen(0, r));
    return { seen, port: (server.address() as { port: number }).port, close: () => server.close() };
  };
  const run = async (port: number, creds: Record<string, string>, config: object = {}) => {
    let proxied = 0;
    const nh = createNodeHost({ nodes: stdImpls(), permissions: { ...perms, secrets: true }, allowPrivate: true, credentials: { resolve: (n: string) => creds[n] }, llm: { complete: async () => { proxied++; return { text: 'from proxy' }; } } });
    const f = flowOf({ apiKey: 'my-key', baseUrl: `http://localhost:${port}/v1/`, ...config }, [['prompt', 'hi']]);
    (f.nodes[1] as { needs?: object }).needs = { net: ['localhost'] };
    const c = compile(f as never, stdRegistry(), nh.info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const r = await (await runFlow(c.plan!, nh)).done;
    nh.dispose();
    return { r, proxied };
  };

  it('calls the endpoint with the key, not the proxy, and keeps the key out of the log', async () => {
    const s = await serve(200, { model: 'gpt-x', choices: [{ message: { content: 'hello' } }], usage: { prompt_tokens: 2, completion_tokens: 3 } });
    try {
      const { r, proxied } = await run(s.port, { 'my-key': 'sk-SECRET' }, { temperature: 0.1 });
      expect(r.state.outputs).toMatchObject({ 'm.text': 'hello', 'm.tokens': 5 });
      expect(proxied).toBe(0);
      expect(s.seen[0]).toMatchObject({ url: '/v1/chat/completions', auth: 'Bearer sk-SECRET', body: { model: 'x', temperature: 0.1, messages: [{ role: 'user', content: 'hi' }] } });
      expect(JSON.stringify(r.events)).not.toContain('sk-SECRET');
    } finally { s.close(); }
  });

  it('fails with the provider\'s reason on a refusal, and without a call when the credential is missing', async () => {
    const s = await serve(401, { error: { message: 'Incorrect API key provided' } });
    try {
      const bad = await run(s.port, { 'my-key': 'nope' });
      expect(bad.r.status).toBe('failed');
      expect(bad.r.error).toMatchObject({ slug: 'llm-failed', message: expect.stringContaining('Incorrect API key provided') });
      s.seen.length = 0;
      const none = await run(s.port, {});
      expect(none.r.error).toMatchObject({ slug: 'credential-unavailable' });
      expect(s.seen).toEqual([]);
    } finally { s.close(); }
  });
});

describe('std.llm model', () => {
  const flow = (config: object) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'm', type: 'std.llm', version: 1, config }], edges: [] });
  const check = (config: object) => compile(flow(config) as never, stdRegistry(), createNodeHost({ nodes: stdImpls(), permissions: perms }).info).diagnostics.filter((d) => d.code === 'IF1003');

  it('lets the platform pick when no model is set and no own key or endpoint is named', async () => {
    expect(check({ userPrompt: 'hi' })).toEqual([]);
    const seen: Array<{ model: string }> = [];
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, llm: { complete: async (r: never) => { seen.push(r); return { text: 'ok' } as never; } } });
    const c = compile(flow({ userPrompt: 'hi' }) as never, stdRegistry(), nh.info);
    const r = await (await runFlow(c.plan!, nh)).done;
    nh.dispose();
    expect(r.status).toBe('succeeded');
    expect(seen[0]!.model).toBe('');
    expect(chatRequestBody({ model: '', messages: [{ role: 'user', content: 'hi' }] })).not.toHaveProperty('model');
    expect(chatRequestBody({ model: 'm1', messages: [{ role: 'user', content: 'hi' }] })).toHaveProperty('model', 'm1');
  });

  it('asks for a model at compile time when the node names its own key or base URL', () => {
    for (const own of [{ apiKey: 'k' }, { baseUrl: 'http://localhost:1/v1' }, { apiKey: 'k', model: '  ' }]) {
      expect(check({ userPrompt: 'hi', ...own })).toMatchObject([{ code: 'IF1003', node: 'm', path: '/nodes/0/config/model', message: LLM_MODEL_NEEDED }]);
    }
    expect(check({ userPrompt: 'hi', apiKey: 'k', model: 'gpt-x' })).toEqual([]);
  });
});

describe('std.llm needs follow the config', () => {
  const flow = (config: object) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'm', type: 'std.llm', version: 1, config }], edges: [] });
  const host = (p: Partial<Permissions>) => createNodeHost({ nodes: stdImpls(), permissions: { ...perms, ...p } });
  const denied = (config: object, p: Partial<Permissions>) => compile(flow(config) as never, stdRegistry(), host(p).info).diagnostics.filter((d) => d.code === 'IF1201').map((d) => d.found);

  it('the platform model needs only the model capability, not the network', () => {
    expect(denied({ userPrompt: 'hi' }, { net: false })).toEqual([]);
    expect(denied({ userPrompt: 'hi' }, { caps: [] })).toEqual(['cap:llm']);
  });

  it('an own key needs the network and the credential but not the model capability, and declares its endpoint host', () => {
    const own = { userPrompt: 'hi', model: 'm', apiKey: 'k', baseUrl: 'https://models.example.test/v1' };
    expect(denied(own, { caps: [], secrets: true, net: { allow: ['models.example.test'] } })).toEqual([]);
    expect(denied(own, { caps: [], secrets: true, net: { allow: ['other.test'] } })).toEqual(['net']);
    const c = compile(flow(own) as never, stdRegistry(), host({ caps: [], secrets: true }).info);
    expect(c.plan!.declaration.hosts).toEqual(['models.example.test']);
    expect(c.plan!.nodes[0]!.node.needs?.net).toEqual(['models.example.test']);
  });

  it('an own key with no base URL declares the OpenAI host', () => {
    const c = compile(flow({ userPrompt: 'hi', model: 'm', apiKey: 'k' }) as never, stdRegistry(), host({ secrets: true }).info);
    expect(c.plan!.declaration.hosts).toEqual(['api.openai.com']);
  });

  it('rejects a base URL that is not an http or https address', () => {
    const d = compile(flow({ userPrompt: 'hi', model: 'm', apiKey: 'k', baseUrl: 'models.example.test' }) as never, stdRegistry(), host({ secrets: true }).info).diagnostics;
    expect(d.filter((x) => x.code === 'IF1003')).toMatchObject([{ path: '/nodes/0/config/baseUrl' }]);
  });
});


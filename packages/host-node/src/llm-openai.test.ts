// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { openAiCompatible } from './llm-openai.js';

let server: Server | undefined;
const seen: Array<{ url?: string; auth?: string; body: Record<string, unknown> }> = [];
async function serve(status: number, reply: unknown): Promise<string> {
  seen.length = 0;
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) }); res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(reply)); });
  });
  await new Promise<void>((r) => server!.listen(0, r));
  return `http://localhost:${(server.address() as AddressInfo).port}/v1`;
}
afterEach(() => { server?.close(); server = undefined; });

describe('openAiCompatible', () => {
  it('leaves the model out when the caller names none, so the server picks', async () => {
    const baseUrl = await serve(200, { choices: [{ message: { content: 'ok' } }] });
    const p = openAiCompatible({ baseUrl, allowPrivate: true });
    await p.complete({ model: '', messages: [{ role: 'user', content: 'hi' }] });
    expect(seen[0]!.body).not.toHaveProperty('model');
    await p.complete({ model: 'm1', messages: [{ role: 'user', content: 'hi' }] });
    expect(seen[1]!.body.model).toBe('m1');
  });

  it('asks for a JSON object only when json is set', async () => {
    const baseUrl = await serve(200, { choices: [{ message: { content: '{}' } }] });
    const p = openAiCompatible({ baseUrl, allowPrivate: true });
    await p.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }], json: true });
    await p.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect(seen[0]!.body.response_format).toEqual({ type: 'json_object' });
    expect(seen[1]!.body).not.toHaveProperty('response_format');
  });

  it('posts a chat completion with the bearer key and maps the reply', async () => {
    const baseUrl = await serve(200, { model: 'm-1', choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2 } });
    const p = openAiCompatible({ baseUrl, apiKey: () => 'sk-test', allowPrivate: true });
    const r = await p.complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }], temperature: 0.2, maxTokens: 50 });
    expect(r).toEqual({ text: 'hello', usage: { inputTokens: 4, outputTokens: 2 }, model: 'm-1', finishReason: 'stop' });
    expect(seen[0]).toMatchObject({ url: '/v1/chat/completions', auth: 'Bearer sk-test', body: { model: 'm', temperature: 0.2, max_tokens: 50 } });
  });

  it('maps 5xx and 429 to retryable net-error, other statuses to llm-failed, and never echoes the key', async () => {
    const a = openAiCompatible({ baseUrl: await serve(429, { error: 'slow down' }), apiKey: 'sk-secret', allowPrivate: true });
    await expect(a.complete({ model: 'm', messages: [] })).rejects.toMatchObject({ code: 'net-error' });
    const b = openAiCompatible({ baseUrl: await serve(401, { error: 'bad key' }), apiKey: 'sk-secret', allowPrivate: true });
    const e = await b.complete({ model: 'm', messages: [] }).catch((x: Error) => x);
    expect(e).toMatchObject({ code: 'llm-failed' });
    expect((e as Error).message).not.toContain('sk-secret');
  });

  it('refuses a private address unless allowed, and a reply with no text fails', async () => {
    const baseUrl = await serve(200, { choices: [] });
    await expect(openAiCompatible({ baseUrl }).complete({ model: 'm', messages: [] })).rejects.toMatchObject({ code: 'net-error' });
    await expect(openAiCompatible({ baseUrl, allowPrivate: true }).complete({ model: 'm', messages: [] })).rejects.toMatchObject({ code: 'llm-failed' });
  });

  it('sends tools, reads tool_calls, and sends tool turns with their call ids', async () => {
    const baseUrl = await serve(200, { choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search', arguments: '{"q":"x"}' } }] }, finish_reason: 'tool_calls' }] });
    const p = openAiCompatible({ baseUrl, allowPrivate: true });
    const r = await p.complete({
      model: 'm', tools: [{ name: 'search', description: 'Find', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }],
      messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: '', toolCalls: [{ id: 'c0', name: 'search', args: { q: '1' } }] }, { role: 'tool', toolCallId: 'c0', content: 'r1' }],
    });
    expect(r).toMatchObject({ text: '', toolCalls: [{ id: 'c1', name: 'search', args: { q: 'x' } }], finishReason: 'tool_calls' });
    expect(seen[0]!.body).toMatchObject({
      tools: [{ type: 'function', function: { name: 'search', description: 'Find', parameters: { type: 'object' } } }],
      messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: null, tool_calls: [{ id: 'c0', type: 'function', function: { name: 'search', arguments: '{"q":"1"}' } }] }, { role: 'tool', tool_call_id: 'c0', content: 'r1' }],
    });
  });
  it('fails the node when tool arguments are not a JSON object', async () => {
    const baseUrl = await serve(200, { choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 's', arguments: 'not json' } }] } }] });
    await expect(openAiCompatible({ baseUrl, allowPrivate: true }).complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ code: 'llm-failed' });
  });
});

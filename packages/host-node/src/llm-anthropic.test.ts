// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { anthropicMessages } from './llm-anthropic.js';

const reply = (status: number, body: unknown) => {
  const seen: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const fetch = (async (url: string, init: RequestInit) => { seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof globalThis.fetch;
  return { seen, fetch };
};

describe('anthropicMessages', () => {
  it('moves system turns to the top level, sends the key header and maps the reply', async () => {
    const r = reply(200, { model: 'm-1', content: [{ type: 'text', text: 'he' }, { type: 'text', text: 'llo' }], usage: { input_tokens: 4, output_tokens: 2 }, stop_reason: 'end_turn' });
    const p = anthropicMessages({ apiKey: () => 'k-test', fetch: r.fetch });
    const out = await p.complete({ model: 'm', messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }], temperature: 0.1 });
    expect(out).toEqual({ text: 'hello', usage: { inputTokens: 4, outputTokens: 2 }, model: 'm-1', finishReason: 'end_turn' });
    expect(r.seen[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': 'k-test', 'anthropic-version': '2023-06-01' }, body: { system: 'be brief', messages: [{ role: 'user', content: 'hi' }], max_tokens: 1024, temperature: 0.1 } });
  });

  it('maps overload and rate limits to net-error, other statuses to llm-failed, and never echoes the key', async () => {
    for (const s of [429, 529, 500]) await expect(anthropicMessages({ apiKey: 'k-secret', fetch: reply(s, {}).fetch }).complete({ model: 'm', messages: [] })).rejects.toMatchObject({ code: 'net-error' });
    const e = await anthropicMessages({ apiKey: 'k-secret', fetch: reply(401, { error: 'bad' }).fetch }).complete({ model: 'm', messages: [] }).catch((x: Error) => x);
    expect(e).toMatchObject({ code: 'llm-failed' });
    expect((e as Error).message).not.toContain('k-secret');
    await expect(anthropicMessages({ fetch: reply(200, { content: [] }).fetch }).complete({ model: 'm', messages: [] })).rejects.toMatchObject({ code: 'llm-failed' });
  });

  it('sends tools, reads tool_use blocks, and sends tool answers as one merged user turn', async () => {
    const r = reply(200, { content: [{ type: 'text', text: 'looking' }, { type: 'tool_use', id: 'tu_1', name: 'search', input: { q: 'x' } }], stop_reason: 'tool_use' });
    const p = anthropicMessages({ apiKey: () => 'k', fetch: r.fetch });
    const out = await p.complete({
      model: 'm', tools: [{ name: 'search', description: 'Find', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }],
      messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'ok', toolCalls: [{ id: 'a', name: 'search', args: { q: '1' } }, { id: 'b', name: 'search', args: { q: '2' } }] }, { role: 'tool', toolCallId: 'a', content: 'r1' }, { role: 'tool', toolCallId: 'b', content: 'r2' }],
    });
    expect(out).toMatchObject({ text: 'looking', toolCalls: [{ id: 'tu_1', name: 'search', args: { q: 'x' } }], finishReason: 'tool_use' });
    expect(r.seen[0]!.body).toMatchObject({
      tools: [{ name: 'search', description: 'Find', input_schema: { type: 'object' } }],
      messages: [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: [{ type: 'text', text: 'ok' }, { type: 'tool_use', id: 'a', name: 'search', input: { q: '1' } }, { type: 'tool_use', id: 'b', name: 'search', input: { q: '2' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'r1' }, { type: 'tool_result', tool_use_id: 'b', content: 'r2' }] },
      ],
    });
  });
  it('accepts a reply that is only tool calls, and rejects arguments that are not an object', async () => {
    const only = reply(200, { content: [{ type: 'tool_use', id: 't', name: 'n', input: {} }] });
    expect((await anthropicMessages({ fetch: only.fetch }).complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] })).toolCalls).toHaveLength(1);
    const bad = reply(200, { content: [{ type: 'tool_use', id: 't', name: 'n', input: 'nope' }] });
    await expect(anthropicMessages({ fetch: bad.fetch }).complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ code: 'llm-failed' });
  });
});

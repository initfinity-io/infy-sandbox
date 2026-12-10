// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { NodeError } from '@initfinity/node-api';
import type { LlmMessage, LlmProvider, LlmRequest, LlmResult, LlmToolCall } from './llm.js';
import { guardedFetch, type McpClientOptions } from './mcp-client.js';

export interface OpenAiCompatibleOptions extends Pick<McpClientOptions, 'allowPrivate' | 'resolve'> {
  /** API root, such as `https://api.example.com/v1` or a local `http://localhost:11434/v1`. */
  baseUrl: string;
  /** The key, or a function that reads it at call time. Sent as a bearer token and never logged or included in errors. */
  apiKey?: string | (() => string | undefined);
  /** Extra headers on every request. */
  headers?: { [name: string]: string };
  /** Test seam: replaces the guarded fetch. */
  fetch?: typeof fetch;
}

/** The wire form of one turn: tool calls become `tool_calls` with JSON-string arguments, and a tool answer carries its call id. */
export function openAiMessage(m: LlmMessage): { [k: string]: unknown } {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return { role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
  }
  return { role: m.role, content: m.content };
}

/** Reads `tool_calls` from a reply. Arguments that are not a JSON object fail the node. */
export function openAiToolCalls(raw: unknown): LlmToolCall[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((c: { id?: string; function?: { name?: string; arguments?: string } }) => {
    let args: unknown;
    try { args = JSON.parse(c.function?.arguments || '{}'); } catch { args = undefined; }
    if (!c.id || !c.function?.name || args === null || typeof args !== 'object' || Array.isArray(args)) throw new NodeError('llm-failed', 'The model returned a tool call that could not be read.');
    return { id: c.id, name: c.function.name, args: args as { [k: string]: unknown } };
  });
}

/**
 * A provider for any server that speaks the OpenAI chat completions API (hosted APIs, Ollama, vLLM, LM Studio, gateways).
 * Requests go through the same guarded fetch as every other host egress: the address is pinned and redirects are refused.
 */
export function openAiCompatible(o: OpenAiCompatibleOptions): LlmProvider {
  const f = o.fetch ?? guardedFetch(o);
  const url = `${o.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  return {
    async complete(req: LlmRequest): Promise<LlmResult> {
      const key = typeof o.apiKey === 'function' ? o.apiKey() : o.apiKey;
      let res: Response;
      try {
        res = await f(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...o.headers },
          body: JSON.stringify({ ...(req.model ? { model: req.model } : {}), messages: req.messages.map(openAiMessage), ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, ...(t.description ? { description: t.description } : {}), parameters: t.inputSchema ?? { type: 'object', properties: {} } } })) } : {}), ...(req.temperature === undefined ? {} : { temperature: req.temperature }), ...(req.maxTokens === undefined ? {} : { max_tokens: req.maxTokens }), ...(req.json ? { response_format: { type: 'json_object' } } : {}) }),
          ...(req.signal ? { signal: req.signal } : {}),
        });
      } catch (e) {
        if (req.signal?.aborted) throw e;
        throw new NodeError('net-error', `The model request failed: ${(e as Error).message}`);
      }
      if (!res.ok) {
        const text = (await res.text().catch(() => '')).slice(0, 200);
        throw new NodeError(res.status >= 500 || res.status === 429 ? 'net-error' : 'llm-failed', `The model server answered ${res.status}${text ? `: ${text}` : ''}`);
      }
      const body = (await res.json().catch(() => undefined)) as { choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: string }>; usage?: { prompt_tokens?: number; completion_tokens?: number }; model?: string } | undefined;
      const choice = body?.choices?.[0];
      const toolCalls = openAiToolCalls(choice?.message?.tool_calls);
      const content = choice?.message?.content;
      if (typeof content !== 'string' && !toolCalls.length) throw new NodeError('llm-failed', 'The model server returned no text.');
      return {
        text: typeof content === 'string' ? content : '',
        ...(toolCalls.length ? { toolCalls } : {}),
        ...(body?.usage ? { usage: { inputTokens: body.usage.prompt_tokens ?? 0, outputTokens: body.usage.completion_tokens ?? 0 } } : {}),
        ...(body?.model ? { model: body.model } : {}),
        ...(choice?.finish_reason ? { finishReason: choice.finish_reason } : {}),
      };
    },
  };
}

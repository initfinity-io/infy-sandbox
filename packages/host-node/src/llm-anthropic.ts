// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { NodeError } from '@initfinity/node-api';
import type { LlmMessage, LlmProvider, LlmRequest, LlmResult } from './llm.js';
import { guardedFetch } from './mcp-client.js';
import type { OpenAiCompatibleOptions } from './llm-openai.js';

export interface AnthropicOptions extends Omit<OpenAiCompatibleOptions, 'baseUrl'> {
  /** API root; defaults to the public Messages API host. */
  baseUrl?: string;
  /** Sent as the `anthropic-version` header. */
  version?: string;
}

type Block = { type: string; [k: string]: unknown };

/** The wire turns: tool calls become `tool_use` blocks, and consecutive tool answers merge into one user turn of `tool_result` blocks. */
export function anthropicTurns(messages: LlmMessage[]): Array<{ role: 'user' | 'assistant'; content: string | Block[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: string | Block[] }> = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      const block: Block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const last = out[out.length - 1];
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every((b) => b.type === 'tool_result')) last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }))] });
    } else out.push({ role: m.role, content: m.content });
  }
  return out;
}

/**
 * A provider for the Messages API shape (`/v1/messages`, `x-api-key`). System turns move to the top-level
 * `system` field. Egress goes through the same guarded fetch as every other host call.
 */
export function anthropicMessages(o: AnthropicOptions = {}): LlmProvider {
  const f = o.fetch ?? guardedFetch(o);
  const url = `${(o.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '')}/v1/messages`;
  return {
    async complete(req: LlmRequest): Promise<LlmResult> {
      const key = typeof o.apiKey === 'function' ? o.apiKey() : o.apiKey;
      const system = req.messages.flatMap((m) => (m.role === 'system' ? [m.content] : [])).join('\n\n');
      const messages = anthropicTurns(req.messages);
      let res: Response;
      try {
        res = await f(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'anthropic-version': o.version ?? '2023-06-01', ...(key ? { 'x-api-key': key } : {}), ...o.headers },
          body: JSON.stringify({ model: req.model, messages, max_tokens: req.maxTokens ?? 1024, ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), input_schema: t.inputSchema ?? { type: 'object', properties: {} } })) } : {}), ...(system ? { system } : {}), ...(req.temperature === undefined ? {} : { temperature: req.temperature }) }),
          ...(req.signal ? { signal: req.signal } : {}),
        });
      } catch (e) {
        if (req.signal?.aborted) throw e;
        throw new NodeError('net-error', `The model request failed: ${(e as Error).message}`);
      }
      if (!res.ok) {
        const text = (await res.text().catch(() => '')).slice(0, 200);
        throw new NodeError(res.status >= 500 || res.status === 429 || res.status === 529 ? 'net-error' : 'llm-failed', `The model server answered ${res.status}${text ? `: ${text}` : ''}`);
      }
      const body = (await res.json().catch(() => undefined)) as { content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>; usage?: { input_tokens?: number; output_tokens?: number }; model?: string; stop_reason?: string } | undefined;
      const text = body?.content?.filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('');
      const toolCalls = (body?.content ?? []).filter((c) => c.type === 'tool_use').map((c) => {
        if (!c.id || !c.name || c.input === null || typeof c.input !== 'object' || Array.isArray(c.input)) throw new NodeError('llm-failed', 'The model returned a tool call that could not be read.');
        return { id: c.id, name: c.name, args: c.input as { [k: string]: unknown } };
      });
      if (!text && !toolCalls.length) throw new NodeError('llm-failed', 'The model server returned no text.');
      return {
        text: text ?? '',
        ...(toolCalls.length ? { toolCalls } : {}),
        ...(body?.usage ? { usage: { inputTokens: body.usage.input_tokens ?? 0, outputTokens: body.usage.output_tokens ?? 0 } } : {}),
        ...(body?.model ? { model: body.model } : {}),
        ...(body?.stop_reason ? { finishReason: body.stop_reason } : {}),
      };
    },
  };
}

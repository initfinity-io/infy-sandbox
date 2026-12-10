// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '@initfinity/node-api';
import type { ChatMessage, ToolCall, ToolSpec } from './llm.js';

/** The OpenAI-style chat completion wire format, shared by every place that calls one (the node's own key, the proxy providers). */

/** `model` is empty when the platform provider should pick one. */
export interface ChatRequest { model: string; messages: ChatMessage[]; tools?: ToolSpec[]; temperature?: number; maxTokens?: number; json?: boolean }
export interface ChatReply { text: string; toolCalls?: ToolCall[]; usage?: { inputTokens: number; outputTokens: number }; model?: string; finishReason?: string }

const wireMessage = (m: ChatMessage): { [k: string]: Json } => {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant') {
    return { role: 'assistant', content: m.content, ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) };
  }
  return { role: m.role, content: m.content };
};

/** The JSON body of a non-streaming chat completion request. */
export function chatRequestBody(req: ChatRequest): { [k: string]: Json } {
  return {
    ...(req.model ? { model: req.model } : {}),
    messages: req.messages.map(wireMessage),
    stream: false,
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, ...(t.description ? { description: t.description } : {}), parameters: (t.inputSchema ?? { type: 'object', properties: {} }) as Json } })) } : {}),
    ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
    ...(req.maxTokens === undefined ? {} : { max_tokens: req.maxTokens }),
    ...(req.json ? { response_format: { type: 'json_object' } } : {}),
  };
}

const parseArgs = (text: unknown): { [k: string]: Json } => {
  try { const v = JSON.parse(String(text ?? '{}')) as Json; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

/** Reads a chat completion answer. A refusal (a non-2xx status) or an empty answer throws an Error that says why. */
export function readChatReply(status: number, text: string): ChatReply {
  let json: { [k: string]: unknown } = {};
  try { json = JSON.parse(text) as { [k: string]: unknown }; } catch { /* not JSON */ }
  if (status < 200 || status >= 300) {
    const reason = typeof json.error === 'string' ? json.error : (json.error as { message?: string } | undefined)?.message;
    throw new Error(reason ? `The model call was refused: ${reason}` : `The model call failed (HTTP ${status}).`);
  }
  const choice = (json.choices as Array<{ message?: { content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }; finish_reason?: string }> | undefined)?.[0];
  if (!choice?.message) throw new Error('The model answered with nothing.');
  const usage = json.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
  const toolCalls = choice.message.tool_calls?.map((c) => ({ id: c.id, name: c.function.name, args: parseArgs(c.function.arguments) }));
  return {
    text: choice.message.content ?? '',
    ...(toolCalls?.length ? { toolCalls } : {}),
    ...(usage ? { usage: { inputTokens: usage.prompt_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0 } } : {}),
    ...(typeof json.model === 'string' ? { model: json.model } : {}),
    ...(choice.finish_reason ? { finishReason: choice.finish_reason } : {}),
  };
}

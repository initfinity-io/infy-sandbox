// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';
import { chatRequestBody, readChatReply, type ChatReply } from './llm-openai.js';

/** What the host provides behind `ctx.cap('llm')`; mirrors the host's provider interface. */
export interface ToolCall { id: string; name: string; args: Json }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };
export interface ToolSpec { name: string; description?: string; inputSchema?: Json }

export interface LlmCapability {
  complete(req: { model: string; messages: ChatMessage[]; tools?: ToolSpec[]; temperature?: number; maxTokens?: number; json?: boolean }): Promise<{ text: string; toolCalls?: ToolCall[]; usage?: { inputTokens: number; outputTokens: number }; model?: string; finishReason?: string }>;
}

declare module '@initfinity/node-api' {
  interface Capabilities { llm: LlmCapability }
}

const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const isObj = (v: unknown): v is { [k: string]: Json } => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Checks `tools` config: a list of `{name, description?, inputSchema?}` with unique names. */
export function toolSpecs(value: unknown): ToolSpec[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new NodeError('bad-tools', 'tools must be a list.');
  const seen = new Set<string>();
  return value.map((t, i) => {
    if (!isObj(t) || typeof t.name !== 'string' || !TOOL_NAME.test(t.name) || seen.has(t.name)) throw new NodeError('bad-tools', `Tool ${i} needs a unique name of 1 to 64 letters, digits, - or _.`);
    if (t.description !== undefined && typeof t.description !== 'string') throw new NodeError('bad-tools', `Tool ${t.name}: description must be text.`);
    if (t.inputSchema !== undefined && !isObj(t.inputSchema)) throw new NodeError('bad-tools', `Tool ${t.name}: inputSchema must be an object.`);
    seen.add(t.name);
    return { name: t.name, ...(t.description === undefined ? {} : { description: t.description }), ...(t.inputSchema === undefined ? {} : { inputSchema: t.inputSchema }) };
  });
}

/** Checks a `messages` input: user, system, assistant (with optional toolCalls) and tool turns. */
export function chatMessages(value: unknown): ChatMessage[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new NodeError('bad-messages', 'messages must be a list.');
  return value.map((m, i) => {
    const bad = (why: string) => new NodeError('bad-messages', `Message ${i}: ${why}.`);
    if (!isObj(m) || typeof m.content !== 'string') throw bad('needs a role and text content');
    if (m.role === 'system' || m.role === 'user') return { role: m.role, content: m.content };
    if (m.role === 'tool') { if (typeof m.toolCallId !== 'string' || !m.toolCallId) throw bad('a tool turn needs toolCallId'); return { role: 'tool' as const, toolCallId: m.toolCallId, content: m.content }; }
    if (m.role === 'assistant') {
      if (m.toolCalls === undefined) return { role: 'assistant' as const, content: m.content };
      if (!Array.isArray(m.toolCalls) || !m.toolCalls.every((c) => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string' && isObj(c.args))) throw bad('toolCalls must be a list of {id, name, args}');
      return { role: 'assistant' as const, content: m.content, toolCalls: m.toolCalls as unknown as ToolCall[] };
    }
    throw bad('role must be system, user, assistant or tool');
  });
}

export const LLM_MODEL_NEEDED = 'This model node uses its own API key or base URL, so it needs a model name. Leave the model empty only to use the platform model.';

/** The compile-time half of the model rule: an own key or endpoint needs a model; the platform provider picks one itself. */
export function llmCheck(config: { [key: string]: unknown }): { path: string; message: string }[] {
  const model = typeof config.model === 'string' ? config.model.trim() : '';
  const out: { path: string; message: string }[] = !model && (config.apiKey || config.baseUrl) ? [{ path: 'model', message: LLM_MODEL_NEEDED }] : [];
  if (typeof config.baseUrl === 'string' && config.baseUrl && !hostOf(config.baseUrl)) out.push({ path: 'baseUrl', message: 'The base URL must be a full http or https address, such as https://api.openai.com/v1.' });
  return out;
}

const hostOf = (url: string): string | undefined => {
  try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? u.hostname : undefined; } catch { return undefined; }
};

/**
 * What a model node needs for this config. With its own key it calls the endpoint itself: network to that endpoint's host
 * (the OpenAI default when no base URL is set) and the credential. Without one the host's model capability makes the call.
 */
export function llmNeeds(config: { [key: string]: unknown }): { needs: string[]; hosts?: string[] } {
  if (typeof config.apiKey !== 'string' || !config.apiKey) return { needs: ['cap:llm'] };
  const host = hostOf(typeof config.baseUrl === 'string' && config.baseUrl ? config.baseUrl : 'https://api.openai.com/v1');
  return { needs: ['net'], ...(host ? { hosts: [host] } : {}) };
}

/**
 * One chat completion. `prompt` and `system` make a one-shot call. For a conversation (an agent loop), feed `messages`
 * and list `tools`: the model's calls come out on `toolCalls` and its own turn on `message`, ready to append to the
 * conversation before the tool results. The output is labeled `llm`, so downstream sinks need approval.
 */
export const llm = defineNode({
  type: 'llm', version: 1, needs: ['cap:llm', 'net'],
  inputs: { in: port.any({ optional: true }), prompt: port.string({ optional: true }), system: port.string({ optional: true }), messages: port.any({ optional: true }) },
  outputs: { text: port.string(), usage: port.any(), toolCalls: port.any(), message: port.any(), tokens: port.any(), json: port.any() },
  config: { model: field.string({ optional: true }), systemPrompt: field.string({ optional: true }), userPrompt: field.string({ optional: true }), json: field.boolean({ optional: true }), apiKey: field.credential({ optional: true }), baseUrl: field.string({ optional: true }), temperature: field.number({ optional: true }), maxTokens: field.number({ optional: true }), tools: field.json({ optional: true }) },
  run: async ({ in: item, prompt: promptIn, system: systemIn, messages: history }, ctx) => {
    // `{{in}}` in the configured prompts is the `in` input (objects as JSON); a wired `prompt` or `system` wins.
    const fill = (t: unknown): string => String(t).replace(/{{in}}/g, () => (item === undefined || item === null ? '' : typeof item === 'object' ? JSON.stringify(item) : String(item)));
    const prompt = promptIn ?? (typeof ctx.config.userPrompt === 'string' ? fill(ctx.config.userPrompt) : undefined);
    const system = systemIn ?? (typeof ctx.config.systemPrompt === 'string' ? fill(ctx.config.systemPrompt) : undefined);
    const tools = toolSpecs(ctx.config.tools);
    const turns = chatMessages(history);
    const messages: ChatMessage[] = [
      ...(system && !turns.some((m) => m.role === 'system') ? [{ role: 'system' as const, content: String(system) }] : []),
      ...turns,
      ...(prompt === undefined || prompt === null ? [] : [{ role: 'user' as const, content: String(prompt) }]),
    ];
    if (!messages.some((m) => m.role === 'user' || m.role === 'tool')) throw new NodeError('bad-messages', 'std.llm needs a prompt or messages.');
    const model = typeof ctx.config.model === 'string' ? ctx.config.model.trim() : '';
    const key = typeof ctx.config.apiKey === 'string' && ctx.config.apiKey ? ctx.config.apiKey : undefined;
    if (!model && (key || ctx.config.baseUrl)) throw new NodeError('bad-config', LLM_MODEL_NEEDED);
    const request = {
      model, messages, ...(tools.length ? { tools } : {}),
      ...(ctx.config.temperature === undefined ? {} : { temperature: Number(ctx.config.temperature) }),
      ...(ctx.config.maxTokens === undefined ? {} : { maxTokens: Number(ctx.config.maxTokens) }),
      ...(ctx.config.json ? { json: true } : {}),
    };
    let r: ChatReply;
    if (key) {
      // The author's own key: an OpenAI-compatible endpoint through the guarded fetch. The key is placed by the host, so it
      // never appears in the flow or the log, and the endpoint's host has to be declared like any other request's.
      if (!ctx.fetch) throw new NodeError('permission-denied', 'Network access is not granted.');
      const base = String(ctx.config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const res = await ctx.fetch(`${base}/chat/completions`, { method: 'POST', body: chatRequestBody(request), auth: { $credential: key } });
      try { r = readChatReply(res.status, await res.text()); } catch (e) { throw new NodeError('llm-failed', e instanceof Error ? e.message : 'The model call failed.', { retryable: res.status >= 500 || res.status === 429 }); }
    } else {
      r = await ctx.cap('llm').complete(request);
    }
    let parsed: Json = null;
    if (ctx.config.json) {
      try { parsed = JSON.parse(r.text) as Json; } catch { throw new NodeError('invalid-json', 'The model reply is not valid JSON.', { data: r.text }); }
    }
    const toolCalls = (r.toolCalls ?? []) as unknown as Json;
    return { text: r.text, tokens: r.usage ? r.usage.inputTokens + r.usage.outputTokens : null, json: parsed, usage: (r.usage ?? null) as Json, toolCalls, message: { role: 'assistant', content: r.text, ...(r.toolCalls?.length ? { toolCalls } : {}) } as Json };
  },
});

// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC

/** A tool the model may call: a name, a description and a JSON Schema for the arguments. */
export interface LlmTool { name: string; description?: string; inputSchema?: { [key: string]: unknown } }

/** One call the model asked for. `id` is the provider's own id and is sent back with the result. */
export interface LlmToolCall { id: string; name: string; args: { [key: string]: unknown } }

/** One chat turn handed to a provider. An assistant turn may carry the tool calls it made; a `tool` turn answers one of them. */
export type LlmMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface LlmRequest {
  model: string;
  messages: LlmMessage[];
  tools?: LlmTool[];
  temperature?: number;
  maxTokens?: number;
  /** Ask for a JSON object reply. Providers that cannot force it ignore this; the caller still parses the text. */
  json?: boolean;
  signal?: AbortSignal;
}

export interface LlmResult {
  /** The reply text. Empty when the model only asked for tool calls. */
  text: string;
  toolCalls?: LlmToolCall[];
  usage?: { inputTokens: number; outputTokens: number };
  /** The model that answered, when the provider maps aliases. */
  model?: string;
  finishReason?: string;
}

/** What a host plugs in behind the `llm` capability. The provider owns its key; flows never see it. */
export interface LlmProvider {
  complete(req: LlmRequest): Promise<LlmResult>;
}

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { defineCommand, type CommandContext } from '../define.js';
import { CliError } from '../errors.js';

const apiUrlInput = z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` });
const idInput = z.string().meta({ positional: true, description: 'Credential id from `credentials list` (cred_...)' });

const credential = z.object({ id: z.string(), name: z.string().nullable(), provider: z.string().nullable(), createdAt: z.string(), updatedAt: z.string() });
const shape = (c: { id: string; name: string | null; provider: string | null; createdAt: unknown; updatedAt: unknown }) => ({
  id: c.id,
  name: c.name,
  provider: c.provider,
  createdAt: String(c.createdAt),
  updatedAt: String(c.updatedAt),
});

/**
 * The value comes from stdin or a hidden prompt, never from an argument (arguments land in `ps` and shell history).
 * It is sent once, never printed, and no command returns it.
 */
async function secretValue(ctx: CommandContext, prompt: string): Promise<string> {
  if (!ctx.readSecret) throw new CliError('USAGE_MISSING_VALUE', 'A secret cannot be entered here', { hint: 'Run `initfinity credentials` in a terminal, or pipe the value on stdin.' });
  const value = await ctx.readSecret(prompt);
  if (value.length === 0) throw new CliError('USAGE_MISSING_VALUE', 'No value was given', { hint: 'Pipe the value on stdin, or type it at the prompt.' });
  return value;
}

const COMMON_ERRORS = ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'] as const;

export const credentialsList = defineCommand({
  path: ['credentials', 'list'],
  summary: 'List your stored credentials (names only)',
  description: 'Lists the credentials stored for your hosted flows: id, name and provider. Values are write-only and are never shown. Needs the credentials:manage scope, which no login preset includes. Not offered over MCP.',
  keywords: ['secrets', 'keys', 'tokens', 'vault', 'api key', 'cloud'],
  examples: [{ cmd: 'initfinity credentials list', why: 'See which credentials exist and their ids' }],
  input: z.object({
    limit: z.coerce.number().int().min(1).max(200).default(100).meta({ description: 'Most credentials to list (1 to 200)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ credentials: z.array(credential) }),
  errors: COMMON_ERRORS,
  scopes: ['credentials:manage'],
  untrusted: ['credentials.name', 'credentials.provider'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/credentials', { params: { query: { limit: input.limit } }, token: cred.token });
    return { credentials: data.credentials.map(shape) };
  },
  render: (d) => (d.credentials.length === 0 ? 'No stored credentials' : d.credentials.map((c) => `${c.id}  ${c.name ?? '(unnamed)'}${c.provider ? `  [${c.provider}]` : ''}`).join('\n')),
});

export const credentialsCreate = defineCommand({
  path: ['credentials', 'create'],
  summary: 'Store a new credential (the value is read from stdin or a hidden prompt)',
  description:
    'Stores a secret for your hosted flows and prints its id; put that id in a flow\'s credential field. The value is read from stdin when piped, or typed at a hidden prompt in a terminal. It is never accepted as an argument, never printed and never returned by the API, so a lost value cannot be recovered: replace it with `credentials replace`. Up to 200 credentials per account. Creating is not retried automatically, so after a network error run `credentials list` before trying again. Running or deploying a flow that uses a credential with a token also needs the credentials:use scope. Needs credentials:manage. Not offered over MCP, so a secret never passes through an agent.',
  keywords: ['secrets', 'add', 'new', 'api key', 'webhook', 'vault', 'cloud'],
  examples: [{ cmd: 'initfinity credentials create --name "Slack webhook" --provider slack', why: 'Store a secret; type or pipe the value' }],
  input: z.object({
    name: z.string().min(1).max(200).meta({ description: 'A name to recognise it by' }),
    provider: z.string().max(200).optional().meta({ description: 'Service it belongs to, for example slack' }),
    'api-url': apiUrlInput,
  }),
  output: credential,
  errors: [...COMMON_ERRORS, 'CONFLICT', 'NOT_FOUND'],
  scopes: ['credentials:manage'],
  untrusted: ['name', 'provider'],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const value = await secretValue(ctx, 'Credential value (hidden): ');
    const { data } = await apiRequest(ctx, apiUrl, 'post', '/credentials', {
      body: { name: input.name, ...(input.provider ? { provider: input.provider } : {}), value },
      token: cred.token,
    });
    ctx.log('note: the value is stored encrypted and cannot be read back. Use the id in a flow\'s credential field.');
    return shape(data);
  },
  render: (d) => `Stored "${d.name}" as ${d.id}`,
});

export const credentialsReplace = defineCommand({
  path: ['credentials', 'replace'],
  summary: 'Replace a credential\'s value (read from stdin or a hidden prompt)',
  description: 'Replaces the stored value, keeping the id so every flow that uses it keeps working. The new value is read from stdin when piped, or typed at a hidden prompt. Optionally rename it or change its provider at the same time. Needs credentials:manage. Not offered over MCP.',
  keywords: ['rotate', 'update', 'secrets', 'change', 'api key', 'cloud'],
  examples: [{ cmd: 'initfinity credentials replace cred_11111111-2222-4333-8444-555555555555', why: 'Rotate a secret; type or pipe the new value' }],
  input: z.object({
    id: idInput,
    name: z.string().min(1).max(200).optional().meta({ description: 'Also rename it' }),
    provider: z.string().max(200).optional().meta({ description: 'Also change its provider' }),
    'api-url': apiUrlInput,
  }),
  output: credential,
  errors: [...COMMON_ERRORS, 'NOT_FOUND'],
  scopes: ['credentials:manage'],
  untrusted: ['name', 'provider'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const value = await secretValue(ctx, 'New credential value (hidden): ');
    const { data } = await apiRequest(ctx, apiUrl, 'put', '/credentials/{id}', {
      params: { path: { id: input.id } },
      body: { value, ...(input.name ? { name: input.name } : {}), ...(input.provider ? { provider: input.provider } : {}) },
      token: cred.token,
    });
    return shape(data);
  },
  render: (d) => `Replaced the value of ${d.id}`,
});

export const credentialsDelete = defineCommand({
  path: ['credentials', 'delete'],
  summary: 'Delete a stored credential',
  description: 'Deletes the credential. Refused with exit 6 while a live flow uses it, because that flow would then silently skip it; switch those flows off, or pass --force. Needs credentials:manage. Not offered over MCP.',
  keywords: ['remove', 'revoke', 'secrets', 'cloud'],
  examples: [{ cmd: 'initfinity credentials delete cred_11111111-2222-4333-8444-555555555555', why: 'Remove a credential that nothing live uses' }],
  input: z.object({
    id: idInput,
    force: z.boolean().default(false).meta({ description: 'Delete even if live flows use it' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ id: z.string(), deleted: z.literal(true) }),
  errors: [...COMMON_ERRORS, 'NOT_FOUND', 'CONFLICT'],
  scopes: ['credentials:manage'],
  effect: 'destructive',
  idempotent: false,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'delete', '/credentials/{id}', {
      params: { path: { id: input.id }, query: { force: input.force } },
      token: cred.token,
    });
    return { id: data.id, deleted: data.deleted };
  },
  render: (d) => `Deleted ${d.id}`,
});

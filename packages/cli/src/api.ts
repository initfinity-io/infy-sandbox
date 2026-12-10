// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { ApiError, createClient, type AnyDataOf, type ApiResponse, type DataOf, type MethodOf, type Path, type RequestOptions } from '@initfinity/client';
import type { CommandContext } from './define.js';
import { CliError } from './errors.js';
import { CLI_VERSION } from './version.js';

export const DEFAULT_API_URL = 'https://initfinity.io';
export const TOKEN_ENV = 'INITFINITY_TOKEN';

/**
 * The API origin: `--api-url`, then `INITFINITY_API_URL`, then the chosen profile, then production. https only, except http on
 * localhost for development. A path, query or fragment is rejected so the value is an origin and nothing
 * else can ride along with a token.
 */
export function resolveApiUrl(ctx: Pick<CommandContext, 'env' | 'profile'>, flag?: string): string {
  const raw = flag ?? ctx.env.INITFINITY_API_URL ?? ctx.profile?.apiUrl ?? DEFAULT_API_URL;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new CliError('USAGE_INVALID_VALUE', `--api-url is not a URL: ${raw}`, { pointer: '--api-url' });
  }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) {
    throw new CliError('USAGE_INVALID_VALUE', '--api-url must be https (http only for localhost)', { pointer: '--api-url' });
  }
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) {
    throw new CliError('USAGE_INVALID_VALUE', '--api-url must be a bare address such as https://initfinity.io', { pointer: '--api-url' });
  }
  return u.origin;
}

export interface Credential {
  token: string;
  source: 'env' | 'keychain' | 'file';
  expiresAt?: string;
  scopes?: string[];
}

/** `INITFINITY_TOKEN` wins and is never stored; otherwise the saved sign-in for this API. */
export async function resolveCredential(ctx: CommandContext, apiUrl: string): Promise<Credential> {
  const fromEnv = ctx.env[TOKEN_ENV]?.trim();
  if (fromEnv) return { token: fromEnv, source: 'env' };
  const found = ctx.credentials ? await ctx.credentials.load(apiUrl) : null;
  if (!found) throw new CliError('AUTH_REQUIRED', 'You are not signed in');
  const now = ctx.now?.() ?? Date.now();
  if (Date.parse(found.credential.expiresAt) <= now) {
    throw new CliError('AUTH_REQUIRED', 'Your saved sign-in has expired', { hint: 'Run `initfinity login` again.' });
  }
  return { token: found.credential.token, source: found.store, expiresAt: found.credential.expiresAt, scopes: found.credential.scopes };
}

/**
 * One typed request to `/api/cli/v1`, made with the SDK client. Paths, parameters, bodies and answers are
 * checked against the OpenAPI document at compile time. Failures become `CliError`s with the right exit
 * code, and include the request id so a support ticket can quote it.
 *
 * With `idempotencyKey` the request is safe to repeat, so a network failure or a 5xx is retried (up to 3
 * attempts, same key) and the server replays the first success instead of doing the work twice. Use it only
 * for requests that are not naturally repeatable (creating a flow, starting a run). With `lenient`, error
 * responses come back to the caller instead of throwing (the OAuth device flow polls through them).
 */
export function apiRequest<P extends Path, M extends MethodOf<P>>(ctx: CommandContext, apiUrl: string, method: M, path: P, options: RequestOptions<P, M> & { lenient: true }): Promise<ApiResponse<AnyDataOf<P, M>>>;
export function apiRequest<P extends Path, M extends MethodOf<P>>(
  ctx: CommandContext,
  apiUrl: string,
  method: M,
  path: P,
  ...options: {} extends RequestOptions<P, M> ? [options?: RequestOptions<P, M>] : [options: RequestOptions<P, M>]
): Promise<ApiResponse<DataOf<P, M>>>;
export async function apiRequest(ctx: CommandContext, apiUrl: string, method: string, path: string, options: Record<string, unknown> = {}): Promise<ApiResponse<unknown>> {
  if (!ctx.fetch) throw new CliError('NETWORK', 'Network access is not available here', { hint: 'Run this command in a terminal.' });
  const client = createClient({
    baseUrl: apiUrl,
    fetch: ctx.fetch,
    client: ctx.client ?? 'cli',
    userAgent: `initfinity-cli/${CLI_VERSION}`,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
    onRetry: (err, attempt, attempts) => ctx.log(`warning: ${toCliError(err).message}; retrying (${attempt} of ${attempts})`),
  });
  try {
    return await (client.request as (m: string, p: string, o: Record<string, unknown>) => Promise<ApiResponse<unknown>>)(method, path, options);
  } catch (err) {
    throw err instanceof ApiError ? toCliError(err) : err;
  }
}

/** The CLI's view of an SDK failure: an exit code, a message, and a hint where there is one. */
function toCliError(err: ApiError): CliError {
  switch (err.kind) {
    case 'network':
      return new CliError('NETWORK', err.message, { cause: err.cause });
    case 'redirect':
      return new CliError('NETWORK', `${err.message}; check --api-url`, { pointer: '--api-url' });
    case 'too_large':
      return new CliError('NETWORK', err.message);
    case 'http':
      return mapApiError(err.status, err.body, err.headers ?? new Headers(), err.requestId);
  }
}

/** Turns an error response into a `CliError`. Exported for the device flow, which has its own error shape. */
export function mapApiError(status: number, body: unknown, headers: Headers, requestId?: string): CliError {
  const err = (body as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
  const code = typeof err === 'object' && err ? err.code : undefined;
  const message = typeof err === 'object' && err?.message ? err.message : `The API answered with status ${status}`;
  const suffix = requestId ? ` (request ${requestId})` : '';

  if (status === 401 || code === 'unauthorized') {
    return new CliError('AUTH_REQUIRED', `${message}${suffix}`, { hint: 'Run `initfinity login`, or set a valid INITFINITY_TOKEN.' });
  }
  if (code === 'scope_missing') {
    const scope = typeof err?.details?.scope === 'string' ? err.details.scope : 'the needed';
    return new CliError('AUTH_REQUIRED', `${message}${suffix}`, { hint: `Run \`initfinity login\` and approve the ${scope} scope, or create a token that has it.` });
  }
  if (code === 'credential_not_allowed') {
    return new CliError('AUTH_REQUIRED', `${message}${suffix}`, { hint: 'Run `initfinity login` and tick that credential on the approval page, or use a flow that avoids it.' });
  }
  if (code === 'idempotency_key_reused') {
    return new CliError('USAGE_INVALID_VALUE', `${message}${suffix}`, { pointer: '--idempotency-key', hint: 'Use a different --idempotency-key for a different request.' });
  }
  if (code === 'deploy_blocked') return new CliError('DEPLOY_BLOCKED', `${message}${suffix}`);
  if (code === 'credential_in_use') return new CliError('CONFLICT', `${message}${suffix}`, { hint: 'Switch those flows off first, or pass --force to delete the credential anyway.' });
  if (code === 'credential_limit_reached') return new CliError('CONFLICT', `${message}${suffix}`, { hint: 'Delete a credential you no longer use with `initfinity credentials delete <id>`.' });
  if (code === 'backup_quota_exceeded') return new CliError('CONFLICT', `${message}${suffix}`, { hint: 'Delete an old backup in the web app, or upload a smaller file.' });
  if (code === 'plan_required') return new CliError('AUTH_REQUIRED', `${message}${suffix}`, { hint: 'Upgrade your plan in the web app to use cloud backups.' });
  if (code === 'scratch_limit_reached') return new CliError('CONFLICT', `${message}${suffix}`, { hint: 'Wait for earlier inline runs to expire, or save the flow with `initfinity flows push` and use `flows run --draft`.' });
  if (code === 'terms_required') {
    const version = typeof err?.details?.version === 'string' ? err.details.version : '<version>';
    return new CliError('AUTH_REQUIRED', `${message}${suffix}`, { hint: `Read them with \`initfinity plugin terms\`, then publish again with --accept-terms ${version}.` });
  }
  if (code === 'publish_blocked') {
    const blocked = Array.isArray(err?.details?.blocked) ? ` (${(err.details.blocked as unknown[]).filter((b): b is string => typeof b === 'string').join('; ')})` : '';
    return new CliError('PUBLISH_BLOCKED', `${message}${blocked}${suffix}`);
  }
  if (code === 'flow_not_live') return new CliError('FLOW_NOT_LIVE', `${message}${suffix}`);
  if (status === 403) return new CliError('AUTH_REQUIRED', `${message}${suffix}`, { hint: 'This token is not allowed to do that.' });
  if (status === 404) return new CliError('NOT_FOUND', `${message}${suffix}`);
  if (status === 409 || status === 412 || status === 428) return new CliError('CONFLICT', `${message}${suffix}`);
  if (status === 429) {
    const wait = headers.get('retry-after');
    return new CliError('RATE_LIMITED', `${message}${suffix}`, { hint: wait ? `Wait ${wait} seconds and try again.` : undefined });
  }
  if (status === 400 || status === 413) return new CliError('USAGE_INVALID_VALUE', `${message}${suffix}`);
  if (status >= 500) return new CliError('NETWORK', `${message}${suffix}`);
  return new CliError('INTERNAL', `${message}${suffix}`);
}

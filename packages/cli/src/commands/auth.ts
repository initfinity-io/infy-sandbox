// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import os from 'node:os';
import { z } from 'zod/v4';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential, TOKEN_ENV } from '../api.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import type { CommandContext as Ctx } from '../define.js';

/** What each preset asks for on the approval page. The person approving still chooses; this is the starting point. */
const PRESETS = {
  'read-only': ['account:read', 'flows:read', 'executions:read'],
  author: ['account:read', 'flows:read', 'flows:write', 'executions:read'],
  ci: ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'executions:read'],
  agent: ['account:read', 'flows:read', 'flows:write', 'executions:read'],
} as const;

/** Every scope the API knows. Presets leave out the sensitive ones; `--scope` is how a person asks for them. */
const ALL_SCOPES = ['account:read', 'flows:read', 'flows:write', 'flows:deploy', 'flows:run', 'flows:publish', 'plugins:publish', 'executions:read', 'credentials:manage', 'credentials:use', 'ai:use', 'backups:manage'] as const;
type ScopeName = (typeof ALL_SCOPES)[number];

const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const apiUrlInput = z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` });

const sleepFor = (ctx: { sleep?: (ms: number) => Promise<void> }, ms: number) =>
  ctx.sleep ? ctx.sleep(ms) : new Promise<void>((resolve) => setTimeout(resolve, ms));

interface DeviceStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}
interface TokenGrant {
  access_token: string;
  expires_at: string;
  scopes: string[];
  organization_id?: string | null;
}

interface LoginInput {
  'api-url'?: string | undefined;
  org?: string | undefined;
  'no-browser': boolean;
}

/** The device login shared by `login` and `org use`. `scopes` is only what is asked for; the approver decides. */
export async function deviceLogin(input: LoginInput, ctx: Ctx, scopes?: string[]) {
  const apiUrl = resolveApiUrl(ctx, input['api-url']);
  if (!ctx.fetch || !ctx.credentials) throw new CliError('NETWORK', 'Signing in is not available here', { hint: 'Run `initfinity login` in a terminal.' });

  const started = (
    await apiRequest(ctx, apiUrl, 'post', '/auth/device', {
      body: { client_name: 'Initfinity CLI', hostname: os.hostname(), ...(scopes ? { scopes: scopes as ScopeName[] } : {}), ...(input.org ? { organization: input.org } : {}) },
    })
  ).data;

  ctx.log(`To sign in, open ${started.verification_uri_complete}`);
  ctx.log(`and confirm that the code is ${started.user_code}.`);
  if (!input['no-browser'] && ctx.openUrl) {
    if (!(await ctx.openUrl(started.verification_uri_complete))) ctx.log('Could not start a browser; open the link above yourself.');
  }
  ctx.log('Waiting for approval…');

  const now = () => ctx.now?.() ?? Date.now();
  const deadline = now() + started.expires_in * 1000;
  let interval = Math.max(1, started.interval) * 1000;
  for (;;) {
    await sleepFor(ctx, interval);
    if (ctx.signal?.aborted) throw new CliError('AUTH_REQUIRED', 'Sign-in was cancelled');
    if (now() > deadline) throw new CliError('AUTH_REQUIRED', 'The sign-in request expired', { hint: 'Run `initfinity login` again.' });

    const res = await apiRequest(ctx, apiUrl, 'post', '/auth/token', {
      body: { grant_type: DEVICE_GRANT, device_code: started.device_code },
      lenient: true,
    });
    const answer = res.data;
    if (res.status !== 200 || !answer || !('access_token' in answer)) {
      const failure = answer && 'error' in answer ? answer : undefined;
      const code = failure?.error;
      if (code === 'authorization_pending') continue;
      if (code === 'slow_down') {
        interval = (failure?.interval ?? interval / 1000 + 5) * 1000;
        continue;
      }
      if (code === 'expired_token') throw new CliError('AUTH_REQUIRED', 'The sign-in request expired', { hint: 'Run `initfinity login` again.' });
      if (code === 'access_denied') throw new CliError('AUTH_REQUIRED', 'Sign-in was denied', { hint: 'Run `initfinity login` and approve the request.' });
      if (code === 'invalid_grant') throw new CliError('AUTH_REQUIRED', 'The sign-in request is no longer valid', { hint: 'Run `initfinity login` again.' });
      throw new CliError(res.status >= 500 ? 'NETWORK' : 'INTERNAL', `Unexpected answer while signing in (status ${res.status})${res.requestId ? ` (request ${res.requestId})` : ''}`);
    }
    const grant = answer;
    const stored = await ctx.credentials.save(apiUrl, { token: grant.access_token, expiresAt: grant.expires_at, scopes: grant.scopes });
    return { apiUrl, expiresAt: grant.expires_at, scopes: grant.scopes, organizationId: grant.organization_id ?? null, stored };
  }
}

export const login = defineCommand({
  path: ['login'],
  summary: 'Sign in through your browser',
  description:
    'Starts a device login: the CLI shows a short code and opens a page where you approve it, choose the access to grant and how long it lasts. The token is kept in your OS keychain when there is one, otherwise in a private file. For CI set INITFINITY_TOKEN instead; nothing is stored then. Pass --no-browser on a remote machine and open the printed link anywhere.',
  keywords: ['sign in', 'authenticate', 'authorize', 'account', 'token', 'credentials', 'device', 'oauth'],
  examples: [
    { cmd: 'initfinity login', why: 'Sign in and keep the token in your keychain' },
    { cmd: 'initfinity login --no-browser', why: 'Sign in over SSH: open the printed link on any device' },
    { cmd: 'initfinity login --preset author', why: 'Ask for write access to flows' },
    { cmd: 'initfinity login --preset author --scope credentials:manage', why: 'Also ask to manage stored credentials (you tick the credentials on the approval page)' },
    { cmd: 'initfinity login --org acme', why: 'Sign in for an organization (its flows only; your role limits the access)' },
  ],
  input: z.object({
    'api-url': apiUrlInput,
    preset: z.enum(['read-only', 'author', 'ci', 'agent']).optional().meta({ description: 'Access to ask for; you can still change it on the approval page' }),
    scope: z.array(z.enum(ALL_SCOPES)).default([]).meta({ description: 'Extra access to ask for, on top of the preset (repeatable), for example credentials:manage, flows:publish or plugins:publish; without --preset it adds to read-only' }),
    org: z.string().optional().meta({ description: 'Organization (id or slug) to bind this sign-in to; you confirm it on the approval page' }),
    'no-browser': z.boolean().default(false).meta({ description: 'Print the link and do not launch a browser' }),
  }),
  output: z.object({
    apiUrl: z.string(),
    expiresAt: z.string(),
    scopes: z.array(z.string()),
    organizationId: z.string().nullable(),
    stored: z.enum(['keychain', 'file']),
  }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  handler: (input, ctx) => {
    // Asking is not granting: the approver sees these preticked and can untick any of them.
    const base: readonly string[] = input.preset ? PRESETS[input.preset] : input.scope.length > 0 ? PRESETS['read-only'] : [];
    const asked = [...new Set([...base, ...input.scope])];
    return deviceLogin(input, ctx, asked.length > 0 ? asked : undefined);
  },
  render: (d) => `Signed in to ${d.apiUrl}${d.organizationId ? ` for organization ${d.organizationId}` : ''}. Access: ${d.scopes.join(', ')}. Expires ${d.expiresAt.slice(0, 10)}. Stored in the ${d.stored === 'keychain' ? 'OS keychain' : 'credentials file'}.`,
});

export const logout = defineCommand({
  path: ['logout'],
  summary: 'Remove the saved sign-in from this machine',
  description:
    'Deletes the token this CLI saved. By default it does not revoke the token on the server; pass --revoke to end it there too (if the machine is lost, do that from the account page). INITFINITY_TOKEN is never touched or revoked.',
  keywords: ['sign out', 'remove token', 'forget'],
  examples: [{ cmd: 'initfinity logout', why: 'Forget the saved sign-in' }],
  input: z.object({ 'api-url': apiUrlInput, revoke: z.boolean().default(false).meta({ description: 'Also revoke the saved token on the server' }) }),
  output: z.object({ apiUrl: z.string(), removed: z.boolean(), envToken: z.boolean(), revoked: z.boolean() }),
  errors: ['USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    // Revoke first, while the token is still there to prove who is asking; a failure leaves the local copy to be removed anyway.
    let revoked = false;
    if (input.revoke) {
      const saved = ctx.credentials ? await ctx.credentials.load(apiUrl) : null;
      if (saved) {
        try {
          await apiRequest(ctx, apiUrl, 'post', '/token/revoke', { token: saved.credential.token });
          revoked = true;
        } catch (err) {
          ctx.log(`warning: the token could not be revoked (${err instanceof Error ? err.message : String(err)}); revoke it on the account page`);
        }
      }
    }
    const removed = ctx.credentials ? await ctx.credentials.remove(apiUrl) : false;
    return { apiUrl, removed, envToken: Boolean(ctx.env[TOKEN_ENV]?.trim()), revoked };
  },
  render: (d) =>
    [d.removed ? `Removed the saved sign-in for ${d.apiUrl}.` : `No saved sign-in for ${d.apiUrl}.`, d.revoked ? 'The token was revoked on the server.' : '', d.envToken ? `${TOKEN_ENV} is still set in this shell.` : '']
      .filter(Boolean)
      .join('\n'),
});

export const whoami = defineCommand({
  path: ['whoami'],
  summary: 'Show who you are signed in as',
  description: 'Asks the API who the current credential belongs to and what it may do. Exits 4 when you are not signed in.',
  keywords: ['account', 'user', 'plan', 'scopes', 'identity', 'status'],
  examples: [{ cmd: 'initfinity whoami', why: 'Check the sign-in and its access' }],
  input: z.object({ 'api-url': apiUrlInput }),
  output: z.object({
    apiUrl: z.string(),
    userId: z.string(),
    email: z.string().nullable(),
    plan: z.string(),
    organizationId: z.string().nullable(),
    auth: z.enum(['token', 'session']),
    scopes: z.array(z.string()),
    credential: z.object({ source: z.enum(['env', 'keychain', 'file']), expiresAt: z.string().optional() }),
  }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['account:read'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/whoami', { token: cred.token });
    return {
      apiUrl,
      userId: data.userId,
      email: data.email ?? null,
      plan: data.plan,
      organizationId: data.organizationId ?? null,
      auth: data.auth,
      scopes: data.token?.scopes ?? cred.scopes ?? [],
      credential: { source: cred.source, ...(cred.expiresAt ? { expiresAt: cred.expiresAt } : {}) },
    };
  },
  render: (d) =>
    [
      `${d.email ?? d.userId} (${d.plan} plan) at ${d.apiUrl}`,
      ...(d.organizationId ? [`Organization: ${d.organizationId}`] : []),
      `Access: ${d.scopes.join(', ') || 'full session'}`,
      `Credential: ${d.credential.source}${d.credential.expiresAt ? `, expires ${d.credential.expiresAt.slice(0, 10)}` : ''}`,
    ].join('\n'),
});

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { defineCommand } from '../define.js';
import { deviceLogin } from './auth.js';

const apiUrlInput = z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` });

export const orgsList = defineCommand({
  path: ['orgs', 'list'],
  summary: 'List the organizations you belong to',
  description: 'Shows each organization you are a member of, your role in it, its plan, and which one this sign-in is bound to (marked "current"). Read-only. A sign-in is bound to an organization when it is issued, so this command cannot switch it; flows stay owned by you either way.',
  keywords: ['organization', 'team', 'org', 'member', 'role', 'cloud'],
  examples: [{ cmd: 'initfinity orgs list', why: 'See your teams and whether this sign-in acts for one' }],
  input: z.object({ 'api-url': apiUrlInput }),
  output: z.object({
    orgs: z.array(z.object({ id: z.string(), name: z.string(), slug: z.string().nullable(), role: z.string(), plan: z.string().nullable(), current: z.boolean() })),
  }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['account:read'],
  untrusted: ['orgs.name'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/orgs', { token: cred.token });
    return { orgs: data.orgs };
  },
  render: (d) => (d.orgs.length === 0 ? 'You are not in any organization' : d.orgs.map((o) => `${o.current ? '*' : ' '} ${o.id}  ${o.name}  ${o.role}${o.plan ? `, ${o.plan} plan` : ''}`).join('\n')),
});

export const orgUse = defineCommand({
  path: ['org', 'use'],
  summary: 'Sign in again for an organization',
  description:
    'A sign-in is bound to one organization (or to your personal account) when it is issued, so switching means signing in again: this asks for the same access as your current sign-in, bound to the organization you name, and replaces the saved token. You confirm the organization on the approval page, and your role there can reduce the access granted. Once the new sign-in is saved, the old token is revoked, so it cannot be used from anywhere else; if that call fails the old token stays valid and the result says so (revoke it on the account page). A token from INITFINITY_TOKEN is never revoked. An organization sign-in sees only your flows attributed to that organization.',
  keywords: ['organization', 'team', 'switch', 'bind', 'login', 'org'],
  examples: [{ cmd: 'initfinity org use acme', why: 'Work on the flows of the acme organization' }],
  input: z.object({
    org: z.string().meta({ positional: true, description: 'Organization id or slug, from `orgs list`' }),
    'api-url': apiUrlInput,
    'no-browser': z.boolean().default(false).meta({ description: 'Print the link and do not launch a browser' }),
  }),
  output: z.object({ apiUrl: z.string(), expiresAt: z.string(), scopes: z.array(z.string()), organizationId: z.string().nullable(), stored: z.enum(['keychain', 'file']), oldTokenRevoked: z.boolean() }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['account:read'],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    if (cred.source === 'env') ctx.log('INITFINITY_TOKEN is set and still takes precedence over the sign-in saved here; unset it to use the organization sign-in.');
    const login = await deviceLogin({ 'api-url': input['api-url'], org: input.org, 'no-browser': input['no-browser'] }, ctx, cred.scopes);
    // Only a token this CLI saved is retired, and only after the new one is safely stored.
    let oldTokenRevoked = false;
    if (cred.source !== 'env') {
      const saved = await ctx.credentials?.load(apiUrl);
      if (saved && saved.credential.token !== cred.token) {
        try {
          await apiRequest(ctx, apiUrl, 'post', '/token/revoke', { token: cred.token });
          oldTokenRevoked = true;
        } catch (err) {
          ctx.log(`warning: the previous token could not be revoked (${err instanceof Error ? err.message : String(err)}); revoke it on the account page`);
        }
      }
    }
    return { ...login, oldTokenRevoked };
  },
  render: (d) =>
    `Signed in ${d.organizationId ? `for organization ${d.organizationId}` : 'for your personal account'}. Access: ${d.scopes.join(', ')}. Expires ${d.expiresAt.slice(0, 10)}.${d.oldTokenRevoked ? ' The previous token was revoked.' : ''}`,
});

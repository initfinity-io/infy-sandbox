// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { loadFlowV1 } from '../v1-flow.js';

const diag = z.object({ code: z.string(), severity: z.string(), message: z.string() });
const output = z.object({
  accepted: z.boolean(), bundleHash: z.string().optional(), awaitingOwnerApproval: z.boolean().optional(), triggersAttached: z.boolean().optional(),
  diagnostics: z.array(diag), url: z.string(),
});

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

export default defineCommand({
  path: ['deploy'],
  summary: 'Send a flow bundle to a hosted endpoint for the owner to approve',
  description: 'Compiles the flow, builds its bundle and uploads it unchanged with PUT <url>/v1/bundles (JSON: files by path, text or base64). The token comes from INFY_DEPLOY_TOKEN, never from an option. Local approvals do not carry over: the receipt says the bundle awaits the owner, pinned to its hash, and triggers attach only after approval. Exits 3 when the bundle is rejected, 4 for a bad token, 8 when the endpoint cannot be reached.',
  keywords: ['upload', 'hosted', 'bundle', 'publish', 'approve'],
  examples: [{ cmd: 'initfinity deploy flows/hello.json --url https://flows.example.test --dry-run', why: 'Build the bundle and show what would be sent' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (initfinity.flow/1 as JSON, or FDL 1)' }),
    url: z.string().meta({ description: 'Base URL of the hosted endpoint (https, or http on localhost)' }),
    dryRun: z.boolean().default(false).meta({ description: 'Build and check the bundle; send nothing' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'AUTH_REQUIRED', 'NETWORK'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  untrusted: ['diagnostics[].message'],
  exitCode: (d) => (d.accepted ? 0 : 3),
  async handler(input, ctx) {
    let base: URL;
    try { base = new URL(input.url); } catch { throw new CliError('USAGE_INVALID_VALUE', `Not a URL: ${input.url}`); }
    const local = base.hostname === 'localhost' || base.hostname === '127.0.0.1';
    if (base.protocol !== 'https:' && !(local && base.protocol === 'http:')) throw new CliError('USAGE_INVALID_VALUE', 'The endpoint must use https (http is allowed only on localhost)');
    const loaded = await loadFlowV1(ctx, input.file);
    const [tc, std] = await Promise.all([import('@initfinity/toolchain'), import('@initfinity/nodes-std')]);
    const r = tc.createBundle(loaded.flow as never, std.stdRegistry());
    const diagnostics = r.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message }));
    if (!r.bundle) return { accepted: false, diagnostics, url: input.url };
    if (input.dryRun) return { accepted: true, bundleHash: r.hash, diagnostics, url: input.url };
    const token = ctx.env?.INFY_DEPLOY_TOKEN;
    if (!token) throw new CliError('AUTH_REQUIRED', 'No deploy token', { hint: 'Set INFY_DEPLOY_TOKEN to a token from the hosted service.' });
    if (!ctx.fetch) throw new CliError('NETWORK', 'Network access is not available here');
    const files: Record<string, { text: string } | { base64: string }> = {};
    await tc.deploy({
      bundle: r.bundle, packBytes: {},
      target: { receive: async (up) => { for (const [k, v] of up) files[k] = typeof v === 'string' ? { text: v } : { base64: b64(v) }; return { accepted: true, diagnostics: [] }; } },
    });
    let res: Response;
    try {
      res = await ctx.fetch(new URL('v1/bundles', base.href.endsWith('/') ? base : new URL(base.href + '/')), {
        method: 'PUT', redirect: 'error', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ files }), ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
    } catch (e) {
      throw new CliError('NETWORK', `Could not reach ${base.origin}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 401 || res.status === 403) throw new CliError('AUTH_REQUIRED', 'The endpoint rejected the deploy token');
    let receipt: { accepted?: boolean; diagnostics?: { code: string; severity?: string; message: string }[]; bundleHash?: string; awaitingOwnerApproval?: boolean; triggersAttached?: boolean };
    try { receipt = (await res.json()) as typeof receipt; } catch { throw new CliError('NETWORK', `The endpoint answered ${res.status} without a receipt`); }
    return {
      accepted: receipt.accepted === true, ...(receipt.bundleHash ? { bundleHash: receipt.bundleHash } : {}),
      ...(receipt.awaitingOwnerApproval !== undefined ? { awaitingOwnerApproval: receipt.awaitingOwnerApproval } : {}),
      ...(receipt.triggersAttached !== undefined ? { triggersAttached: receipt.triggersAttached } : {}),
      diagnostics: (receipt.diagnostics ?? []).map((d) => ({ code: d.code, severity: d.severity ?? 'error', message: d.message })), url: input.url,
    };
  },
  render: (d) => d.accepted
    ? `deployed ${d.bundleHash ?? ''}${d.awaitingOwnerApproval ? ' (awaiting owner approval; triggers stay detached)' : ''}`.trim()
    : d.diagnostics.map((x) => `${x.code} ${x.message}`).join('\n') || 'rejected',
});


// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { encodeFlowFlob } from '@initfinity/fdl';
import { z } from 'zod/v4';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { v1KindOf } from '../flowmerge-v1.js';
import { loadFlowV1, oldFormatError } from '../v1-flow.js';

export const DEFAULT_APP_URL = 'https://initfinity.io/app';
/** What the app accepts after `#open=`. */
const APP_MAX_ENCODED = 64 * 1024;
/** What the OS opener takes: Windows `start` is the tight one. */
const LAUNCH_MAX_ENCODED = { win32: 6 * 1024, other: 28 * 1024 } as const;

/** The most the server takes for a handoff (base64url characters). */
const HANDOFF_MAX_ENCODED = 900_000;

const output = z.object({
  url: z.string(),
  launched: z.boolean(),
  bytes: z.number(),
  method: z.enum(['fragment', 'handoff']),
  expiresAt: z.string().optional(),
});

export default defineCommand({
  path: ['open'],
  summary: 'Open a flow in the web app',
  description:
    'Encodes the flow as FLOB and opens it in the web editor through the URL fragment, which is never sent to a server. The editor shows what is in the flow and asks before opening it. Use --print-url to get the link without launching a browser. A flow too large for a link is handed off through your account instead: you must be signed in (`initfinity login`, with the flows:write scope) and the browser must be signed in to the same account; the link works once, for 5 minutes. Without a sign-in, write a file with `convert --out flow.flob` and drag it into the editor.',
  examples: [
    { cmd: 'initfinity open flows/hello.fdl', why: 'Edit a flow in the browser' },
    { cmd: 'initfinity open flows/hello.fdl --print-url', why: 'Print the link without launching (agents, SSH)' },
    { cmd: 'initfinity open flows/hello.fdl --app-url http://localhost:5173/app', why: 'Point at a local dev server' },
  ],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (.fdl, .flow, .json or .flob)' }),
    'app-url': z.string().default(DEFAULT_APP_URL).meta({ description: 'Editor address, for a local dev server' }),
    'print-url': z.boolean().default(false).meta({ description: 'Print the link and do not launch a browser' }),
    'api-url': z.string().optional().meta({ description: `API address for a handoff (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'FDL_PARSE', 'AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    let base: URL;
    try {
      base = new URL(input['app-url']);
    } catch {
      throw new CliError('USAGE_INVALID_VALUE', `--app-url is not a URL: ${input['app-url']}`, { pointer: '--app-url' });
    }
    if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) {
      throw new CliError('USAGE_INVALID_VALUE', '--app-url must be https (http only for localhost)', { pointer: '--app-url' });
    }
    base.hash = '';

    const src = path.resolve(ctx.cwd, input.file);
    if (!(await ctx.fs.exists(src))) throw new CliError('NOT_FOUND', `No such file: ${input.file}`, { pointer: input.file });
    if (!v1KindOf(await ctx.fs.readFile(src), new Uint8Array())) throw oldFormatError(input.file);
    const { flow } = await loadFlowV1(ctx, input.file);
    // A link to someone's hosted flow is theirs, not the editor's: it never travels in the link.
    const layout = (flow as { layout?: Record<string, unknown> }).layout;
    if (layout && 'hostedFlowId' in layout) { const { hostedFlowId: _link, ...rest } = layout; (flow as { layout?: unknown }).layout = rest; }
    const bytes = await encodeFlowFlob(flow as never);
    const encoded = Buffer.from(bytes).toString('base64url');
    const launching = !input['print-url'] && ctx.openUrl !== undefined;
    const limit = launching ? (process.platform === 'win32' ? LAUNCH_MAX_ENCODED.win32 : LAUNCH_MAX_ENCODED.other) : APP_MAX_ENCODED;
    let url = `${base.toString()}#open=v1.${encoded}`;
    let method: 'fragment' | 'handoff' = 'fragment';
    let expiresAt: string | undefined;
    if (encoded.length > limit) {
      const tooLarge = (hint: string) =>
        new CliError('USAGE_INVALID_VALUE', `${input.file} is too large for a link (${encoded.length} characters, limit ${limit})`, { pointer: input.file, hint });
      const drag = `Write a file with \`initfinity convert ${input.file} --out flow.flob\` and drag it into the editor.`;
      // Only a terminal can reach the network (MCP's offline tools cannot), and only a signed-in one can hand off.
      if (!ctx.fetch) throw tooLarge(drag);
      if (encoded.length > HANDOFF_MAX_ENCODED) throw tooLarge(drag);
      const apiUrl = resolveApiUrl(ctx, input['api-url']);
      let token: string;
      try {
        token = (await resolveCredential(ctx, apiUrl)).token;
      } catch (err) {
        if (err instanceof CliError && err.code === 'AUTH_REQUIRED') throw tooLarge(`Sign in with \`initfinity login\` to hand a large flow to the editor through your account, or: ${drag.charAt(0).toLowerCase()}${drag.slice(1)}`);
        throw err;
      }
      const { data } = await apiRequest(ctx, apiUrl, 'post', '/handoffs', { body: { payload: encoded }, token });
      url = `${base.toString()}#open=h.${data.id}`;
      method = 'handoff';
      expiresAt = data.expiresAt;
    }

    let launched = false;
    if (launching) {
      launched = await ctx.openUrl!(url);
      if (!launched) ctx.log('Could not start a browser; open the link below yourself, or pass --print-url.');
    }
    return { url, launched, bytes: bytes.length, method, ...(expiresAt ? { expiresAt } : {}) };
  },
  render: (d) => (d.launched ? 'Opened in your browser' : d.url),
});

// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { FLOW_FDL_PROMPT_SYNTAX } from '@initfinity/fdl';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import path from 'node:path';
import { apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { createMcpHandler, MCP_PROFILES, type McpProfile } from '../mcp.js';
import { clientRootPaths } from '../mcp-roots.js';

export default defineCommand({
  path: ['mcp'],
  summary: 'Run an MCP server over stdio',
  description:
    'Exposes the offline commands as MCP tools, the node catalog and FDL syntax as resources, and two prompts (author-flow, fix-diagnostics). The default tool profile is read-only; --tools authoring adds the commands that edit flow files (convert, fix, format, new) and --tools all adds the rest except self-update. Cloud tools are opt-in and use your saved sign-in or INITFINITY_TOKEN: --tools cloud-read (list, pull, diff, versions, runs, published, orgs, whoami, usage), cloud-write (push, restore, link) cloud-run (enable, disable, run) and cloud-publish (publish, unpublish; public pages, so kept apart); combine profiles with commas, for example --tools read,cloud-read. A cloud tool is offered only when the token has the scope it needs, enable, disable, restore, publish and unpublish (and a push to a live flow) require confirm: true, and files are limited to the working directory plus any --root. Add it to your agent with: claude mcp add initfinity -- initfinity mcp (or `initfinity mcp --tools authoring` to let it edit flow files)',
  keywords: ['model', 'context', 'protocol', 'assistant', 'tools', 'server', 'ai'],
  examples: [],
  input: z.object({
    tools: z.string().default('read').meta({ description: `Which tools to offer, comma separated: ${MCP_PROFILES.join(', ')} (default read)` }),
    root: z.array(z.string()).default([]).meta({ description: 'Another folder the tools may read and write (repeatable); the working directory is always allowed' }),
    'roots-from-client': z.boolean().default(false).meta({ description: 'Also allow the folders the editor says are open (MCP roots). Off by default: a client is not the user, and a wrong root exposes files such as ~/.ssh. The file system root and the home directory are never accepted.' }),
  }),
  output: z.object({ messages: z.number() }),
  errors: ['INTERNAL'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  silent: true,
  handler: async (input, ctx) => {
    if (!ctx.stdio || !ctx.registry) throw new CliError('INTERNAL', 'mcp needs stdio');
    const registry = ctx.registry as import('../registry.js').Registry;
    const profiles = input.tools.split(',').map((t) => t.trim()).filter(Boolean);
    const unknown = profiles.find((p) => !(MCP_PROFILES as readonly string[]).includes(p));
    if (unknown || profiles.length === 0) throw new CliError('USAGE_INVALID_VALUE', `--tools: unknown profile "${unknown ?? ''}"`, { hint: `Use ${MCP_PROFILES.join(', ')}, separated by commas.`, pointer: '--tools' });
    const wantsCloud = profiles.some((p) => p.startsWith('cloud-'));
    // The scopes come from the token itself, so the tools offered are exactly what it is allowed to do.
    let scopes: string[] | undefined;
    if (wantsCloud) {
      try {
        const apiUrl = resolveApiUrl(ctx);
        const cred = await resolveCredential(ctx, apiUrl);
        const { data } = await apiRequest({ ...ctx, client: 'mcp' }, apiUrl, 'get', '/whoami', { token: cred.token });
        scopes = data.token?.scopes ?? [];
      } catch (err) {
        ctx.log(`warning: cloud tools are off: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const handle = createMcpHandler(registry, ctx, {
      'initfinity://catalog': { name: 'Node catalog', mimeType: 'application/json', read: async () => JSON.stringify(await ctx.loadCatalog()) },
      'initfinity://fdl-syntax': { name: 'FDL syntax', mimeType: 'text/markdown', read: async () => FLOW_FDL_PROMPT_SYNTAX },
    }, { tools: profiles as McpProfile[], scopes, roots: [ctx.cwd, ...input.root.map((r) => path.resolve(ctx.cwd, r))] });
    let n = 0;
    let clientHasRoots = false;
    let pendingRoots: string | null = null;
    let rootsRequests = 0;
    for await (const line of ctx.stdio.lines) {
      if (!line.trim()) continue;
      n++;
      let req: Record<string, unknown> & { method?: string; id?: unknown; params?: { capabilities?: { roots?: unknown } }; result?: { roots?: unknown } };
      try {
        req = JSON.parse(line);
      } catch {
        ctx.stdio.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        continue;
      }
      if (!req || typeof req !== 'object') continue;
      // An answer to our own roots/list request, not a request for us.
      if (req.method === undefined && req.id !== undefined && ('result' in req || 'error' in req)) {
        if (req.id === pendingRoots) {
          pendingRoots = null;
          if (req.result) handle.setClientRoots(clientRootPaths(req.result.roots, ctx.env.HOME ?? ctx.env.USERPROFILE));
        }
        continue;
      }
      const res = await handle(req as never);
      if (res) ctx.stdio.write(JSON.stringify(res));
      if (input['roots-from-client']) {
        if (req.method === 'initialize') clientHasRoots = Boolean(req.params?.capabilities?.roots);
        else if (clientHasRoots && (req.method === 'notifications/initialized' || req.method === 'notifications/roots/list_changed')) {
          pendingRoots = `roots-${++rootsRequests}`;
          ctx.stdio.write(JSON.stringify({ jsonrpc: '2.0', id: pendingRoots, method: 'roots/list' }));
        }
      }
    }
    return { messages: n };
  },
});

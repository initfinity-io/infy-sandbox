// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { CommandContext } from './define.js';
import { resolveApiUrl, resolveCredential } from './api.js';
import { CliError } from './errors.js';
import { msg } from './run-messages.js';

type HostPkg = typeof import('@initfinity/host-node');
type Provider = import('@initfinity/host-node').LlmProvider;
type Env = Readonly<Record<string, string | undefined>>;

/** True for a host that is this machine: a model server there sits on a private address on purpose. */
export const isLoopback = (host: string): boolean => {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
};
const hostOf = (url: string): string | undefined => { try { return new URL(url).hostname; } catch { return undefined; } };

/**
 * The model server behind `INFY_LLM_*`, the same settings the eval judge uses. A base URL on this machine needs no extra
 * switch; any other private address still needs INFY_LLM_ALLOW_PRIVATE=1. `model` fills in a node that names none.
 */
export function llmFromEnv(env: Env, hn: HostPkg, fetchSeam?: unknown): { provider: Provider; model: string } | undefined {
  const model = env.INFY_LLM_MODEL ?? '';
  const kind = env.INFY_LLM_PROVIDER === 'anthropic' ? 'anthropic' : 'openai';
  const base = env.INFY_LLM_BASE_URL;
  if (!model && !base) return undefined;
  if (kind === 'openai' && !base) throw new CliError('USAGE_INVALID_VALUE', msg('llm.partial', { set: 'INFY_LLM_MODEL', missing: 'INFY_LLM_BASE_URL' }));
  const host = base ? hostOf(base) : undefined;
  const seam = { apiKey: env.INFY_LLM_KEY, allowPrivate: env.INFY_LLM_ALLOW_PRIVATE === '1' || (host !== undefined && isLoopback(host)), ...(fetchSeam ? { fetch: fetchSeam as typeof fetch } : {}) };
  const provider = kind === 'anthropic' ? hn.anthropicMessages({ ...seam, ...(base ? { baseUrl: base } : {}) }) : hn.openAiCompatible({ ...seam, baseUrl: base! });
  return { provider, model };
}

/** The logged-in account's own AI allowance, through the CLI route of the platform proxy (needs a token with `ai:use`). Signed in only when first used. */
function accountLlm(ctx: CommandContext & { llmFetch?: unknown }, hn: HostPkg): Provider {
  let inner: Provider | undefined;
  const build = async (): Promise<Provider> => {
    const apiUrl = resolveApiUrl(ctx);
    let cred;
    try { cred = await resolveCredential(ctx, apiUrl); } catch (e) {
      if (e instanceof CliError && e.code === 'AUTH_REQUIRED') throw new CliError('AUTH_REQUIRED', msg('llm.needsAccount'), { hint: 'Run `infy login` and approve the ai:use scope.' });
      throw e;
    }
    if (cred.scopes && !cred.scopes.includes('ai:use')) throw new CliError('AUTH_REQUIRED', msg('llm.needsScope'), { hint: 'Run `infy login` again and approve the ai:use scope.' });
    const host = hostOf(apiUrl);
    return hn.openAiCompatible({ baseUrl: `${apiUrl}/api/cli/v1/llm`, apiKey: cred.token, allowPrivate: host !== undefined && isLoopback(host), ...(ctx.llmFetch ? { fetch: ctx.llmFetch as typeof fetch } : {}) });
  };
  return { complete: async (r) => (inner ??= await build()).complete(r) };
}

/** `INFY_CRED_<NAME>`: the name a credential field refers to, upper-cased with other characters as underscores. */
const credEnvName = (name: string): string => `INFY_CRED_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

export interface LocalGrants { allowNet: readonly string[]; allowFs: readonly string[]; allowLlm: boolean; allowMcp?: readonly string[] }

/**
 * What `run` and `dev` give the host.
 *  - Secrets come only from `INFY_CRED_<NAME>` variables, and are on only when one is set; a missing one says which to set.
 *  - A model node with its own key needs no flag, only `--allow-net <its host>` and its credential.
 *  - A model node without one needs `--allow-llm`. It uses the `INFY_LLM_*` server when one is set, else the signed-in account.
 *  - An MCP node needs `--allow-mcp <server>` for each server it calls (a stdio server runs as a program on this machine).
 *  - A host on this machine in `--allow-net` may resolve to a private address; any other private range needs INFY_LLM_ALLOW_PRIVATE=1.
 */
export function localHostOptions(input: LocalGrants, ctx: CommandContext & { llmFetch?: unknown }, hn: HostPkg): Pick<import('@initfinity/host-node').NodeHostOptions, 'permissions' | 'credentials' | 'llm' | 'allowPrivate' | 'mcp'> {
  const env = ctx.env;
  const hasCred = Object.keys(env).some((k) => k.startsWith('INFY_CRED_') && env[k]);
  const fromEnv = input.allowLlm ? llmFromEnv(env, hn, ctx.llmFetch) : undefined;
  const provider = fromEnv?.provider ?? (input.allowLlm ? accountLlm(ctx, hn) : undefined);
  const base = hn.envCredentials(env as never);
  const mcpServers = [...(input.allowMcp ?? [])];
  const allowPrivate = env.INFY_LLM_ALLOW_PRIVATE === '1' || input.allowNet.some(isLoopback);
  return {
    permissions: { net: input.allowNet.length ? { allow: [...input.allowNet] } : false, fs: input.allowFs.length ? { read: [...input.allowFs], write: [...input.allowFs] } : false, env: false, exec: mcpServers.length > 0, code: true, secrets: hasCred, caps: [...(provider ? ['llm'] : []), ...(mcpServers.length ? ['mcp'] : [])], ...(mcpServers.length ? { mcp: mcpServers } : {}) },
    ...(mcpServers.length ? { mcp: { connect: hn.mcpConnector({ ...(allowPrivate ? { allowPrivate: true } : {}) }) } } : {}),
    ...(allowPrivate ? { allowPrivate: true } : {}),
    ...(hasCred ? { credentials: { hosts: base.hosts, resolve: (name: string) => { const v = base.resolve(name); if (v === undefined) throw new CliError('AUTH_REQUIRED', msg('llm.noCredential', { name, variable: credEnvName(name) })); return v; } } } : {}),
    ...(provider ? { llm: { complete: (r: import('@initfinity/host-node').LlmRequest) => provider.complete(fromEnv && !r.model ? { ...r, model: fromEnv.model } : r) } } : {}),
  };
}

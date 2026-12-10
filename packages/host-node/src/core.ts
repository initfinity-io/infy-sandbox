// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Credential, CredentialScheme, Ctx, FetchInit, FetchResponse, Json, NodeDefinition, Needs } from '@initfinity/node-api';
import { NodeError } from '@initfinity/node-api';
import {
  CapError, assertCredentialHost, createAccess, sha256Hex, createEgress, resolveCredential, startRun,
  type BlobStore, type CacheStore, type Clock, type CredentialStore, type EgressTransport, type Host, type HostInfo, type Invocation, type Outcome,
  type Permissions, type Plan, type RunHandle, type RunOptions,
} from '@initfinity/runtime';
import { systemClock } from './clock.js';
import type { LlmProvider, LlmRequest, LlmResult } from './llm.js';
import { pollJob, RemoteError, type RemoteOptions, type RemoteRequest } from './remote.js';
import { McpError, schemaHash, type McpOptions, type McpResult } from './mcp.js';
import { runQuickJs, type QuickJsOptions } from './quickjs.js';
import type { RunStore } from './store.js';
import { bytesToBase64, bytesToHex, hexToBytes } from './bytes.js';

/** How a node type runs: signed first-party code inline, everything else in QuickJS. */
export type NodeImpl =
  | { executor: 'inline'; def: NodeDefinition }
  | { executor: 'quickjs'; code: string; needs?: readonly Needs[]; limits?: Pick<QuickJsOptions, 'memoryBytes' | 'stackBytes' | 'deadlineMs'> };

export interface HostCoreOptions {
  /** Implementation per node type id. */
  nodes: { [type: string]: NodeImpl };
  permissions: Permissions;
  credentials?: CredentialStore;
  blobs?: BlobStore;
  transport: EgressTransport;
  /** Result cache for nodes that opt in. */
  cache?: CacheStore;
  /** Local development only: lets declared hosts resolve to loopback and private ranges. */
  allowPrivate?: boolean;
  /** Host capability providers behind `ctx.cap(name)`; each name must also be in `permissions.caps`. */
  caps?: { [name: string]: unknown };
  /** MCP client factory and pins behind the `mcp` capability. */
  mcp?: McpOptions;
  /** Remote compute adapters behind the `remote` capability. */
  remote?: RemoteOptions;
  /** The model provider behind the `llm` capability (BYO key lives in the provider). Calls are recorded, so replay never reaches the provider. */
  llm?: LlmProvider;
  /** Time source; default is the wall clock. */
  clock?: Clock;
  /** `ctx.fs` for nodes that declare `fs`; each path is checked against `permissions.fs` first. Absent means no file access. */
  fs?: { readText(path: string): Promise<string>; writeText(path: string, data: string): Promise<void>; list?(path: string): Promise<string[]>; remove?(path: string): Promise<void> };
  /** Where untrusted code runs, made once per bound host: an isolated worker. Absent runs QuickJS on the calling thread. */
  sandbox?: () => { run(inv: Invocation, code: string, o: QuickJsOptions): Promise<Outcome>; dispose(): void };
}

export interface NodeHost {
  host: Host;
  info: HostInfo;
  /** A host bound to one plan, so nodes can reach its `mcpServers`. `runFlow` uses it. */
  /** `revealed` collects the values of credentials nodes read with `ctx.reveal`; pass it as the run's `secrets` so they are removed from the trace and prompts. */
  forPlan(plan: Plan, runId?: string, revealed?: string[]): Host & { dispose(): void };
  /** Ends the sandbox of `host`. */
  dispose(): void;
}

/** Fetch bodies over this many bytes are recorded as blobs instead of inline. */
const FETCH_INLINE_BYTES = 65_536;

/** Puts a credential value on a request per its scheme; the default is a bearer token. */
function place(scheme: CredentialScheme | undefined, value: string, url: string): { headers: { [k: string]: string }; url: string } {
  switch (scheme?.type ?? 'bearer') {
    case 'basic': return { headers: { authorization: `Basic ${bytesToBase64(new TextEncoder().encode(value))}` }, url };
    case 'header': return { headers: { [(scheme as { name: string }).name.toLowerCase()]: value }, url };
    case 'url': {
      let u: URL;
      try { u = new URL(value); } catch { throw new CapError('credential-unavailable', 'The credential is not a valid URL.'); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new CapError('credential-unavailable', 'The credential is not an http or https URL.');
      return { headers: {}, url: u.toString() };
    }
    case 'query': { const u = new URL(url); u.searchParams.set((scheme as { name: string }).name, value); return { headers: {}, url: u.toString() }; }
    default: return { headers: { authorization: `Bearer ${value}` }, url };
  }
}

/** A request body as text: a string as given, bytes as UTF-8, anything else as JSON (with a content type when none is set). */
function encodeBody(body: string | Uint8Array | Json, headers: { [k: string]: string }): string {
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
  return JSON.stringify(body);
}

class Suspend extends Error { constructor(public kind: string, public data?: Json, public timeout?: { ms: number; outputs?: { [p: string]: Json } }) { super('suspended'); } }

/** Builds the Host the driver runs against, and the HostInfo the compiler checks plans with. */
export function createHost(o: HostCoreOptions): NodeHost {
  const access = createAccess(o.permissions);
  const transport = o.transport;
  const impls = o.nodes;
  const executors = [...new Set(Object.values(impls).map((i) => i.executor))];

  /** Guarded, credentialed, recorded fetch for one activation. */
  /** The `mcp` capability for one activation: approval, pin check and the call are one recorded effect of kind `mcp`. */
  function mcpFor(inv: Invocation, plan: Plan | undefined): { call(server: string, tool: string, args: Json): Promise<McpResult> } {
    return {
      async call(server, tool, args) {
        if (!o.mcp) throw new CapError('permission-denied', 'No MCP client is configured on this host.');
        if (!(o.permissions.mcp ?? []).includes(server)) throw new CapError('mcp-not-approved', `The MCP server ${server} is not approved to run.`);
        const spec = plan?.mcpServers?.[server];
        if (!spec) throw new CapError('permission-denied', `The flow does not declare the MCP server ${server}.`);
        if (spec.transport === 'stdio') access.exec();
        if (spec.transport === 'http') {
          const host = new URL(spec.url).hostname;
          const allow = o.permissions.net === false ? [] : o.permissions.net.allow;
          if (allow !== undefined && !allow.some((p) => (p.startsWith('*.') ? host.endsWith(p.slice(1)) : p === host))) throw new CapError('permission-denied', `The flow does not declare network access to ${host}.`);
        }
        const mcp = o.mcp;
        return inv.effects.call('mcp', async () => {
          let auth: { headers: { [name: string]: string }; url: string } | undefined;
          if (spec.transport === 'http' && spec.credential) {
            const value = await resolveCredential(o.credentials, spec.credential);
            await assertCredentialHost(o.credentials, spec.credential, new URL(spec.url).hostname);
            auth = place(undefined, value, spec.url);
          }
          const client = await mcp.connect(spec, server, auth);
          inv.onCancel('mcp', () => client.cancel?.());
          try {
            const listed = await client.listTools();
            const found = listed.find((t) => t.name === tool);
            if (!found) throw new McpError('mcp-tool-not-found', `The server ${server} has no tool ${tool}.`);
            const pin = mcp.pins?.[server]?.[tool];
            if (pin !== undefined && pin !== schemaHash(found)) throw new McpError('mcp-schema-drift', `The tool ${tool} on ${server} changed since it was approved. Run infy approve to pin it again.`);
            return (await client.callTool(tool, args, inv.signal)) as never;
          } finally { await client.close?.(); }
        }) as unknown as Promise<McpResult>;
      },
    };
  }

  /** The `llm` capability: one recorded effect per completion (its output is labeled `llm`). */
  function llmFor(inv: Invocation): { complete(req: Omit<LlmRequest, 'signal'>): Promise<LlmResult> } {
    return {
      complete(req) {
        const provider = o.llm;
        if (!provider) throw new CapError('permission-denied', 'No model provider is configured on this host.');
        return inv.effects.call('llm', async () => JSON.parse(JSON.stringify(await provider.complete({ ...req, signal: inv.signal }))) as Json) as unknown as Promise<LlmResult>;
      },
    };
  }

  /** The `remote` capability: submit once (recorded), then poll the recorded job and record the result. */
  function remoteFor(inv: Invocation, runId: string): { call(req: RemoteRequest): Promise<{ [port: string]: Json }> } {
    return {
      async call(req) {
        const r = o.remote;
        const adapter = r?.adapters[req.adapter];
        if (!r || !adapter) throw new CapError('permission-denied', `No remote adapter named ${req.adapter} is installed.`);
        const host = new URL(req.endpoint).hostname;
        const allow = o.permissions.net === false ? [] : o.permissions.net.allow;
        if (allow !== undefined && !allow.some((p) => (p.startsWith('*.') ? host.endsWith(p.slice(1)) : p === host))) throw new CapError('remote-host-not-granted', `The flow does not declare network access to ${host}.`);
        const clock = o.clock ?? systemClock;
        const failures = Number((await inv.state.node.get('remote.failures')) ?? 0);
        const key = `sha256:${sha256Hex(new TextEncoder().encode(`${runId}|${inv.activation.node}|${failures}`))}`;
        const sub = await inv.effects.call('remote', async () => ({ jobId: (await adapter.submit({ endpoint: req.endpoint, request: req.request, idempotencyKey: key, signal: inv.signal })).jobId }));
        inv.onCancel('remote', () => adapter.cancel(sub.jobId));
        return inv.effects.call('remote', async () => {
          try {
            await pollJob(adapter, sub.jobId, {
              clock, signal: inv.signal, pollMs: r.pollMs ?? 1000, timeoutMs: req.timeoutSec * 1000, progress: (i) => inv.progress(i),
              preview: async (p) => inv.preview(await inv.blob.put(p.data, p.mime)),
            });
          } catch (e) {
            if (e instanceof RemoteError && e.slug === 'remote-failed') inv.state.node.set('remote.failures', failures + 1);
            throw e;
          }
          return (await adapter.result(sub.jobId, { blob: inv.blob, signal: inv.signal })) as never;
        }) as Promise<{ [port: string]: Json }>;
      },
    };
  }

  function fetchFor(inv: Invocation): (url: string, init?: FetchInit) => Promise<FetchResponse> {
    const hosts = inv.node.node.needs?.net ?? [];
    return async (url, init) => {
      const auth = init?.auth as Credential | undefined;
      const recd = await inv.effects.call('fetch', async () => {
        const headers: { [k: string]: string } = { ...init?.headers };
        let target = url;
        // A credential that is placed in the URL must not reach an error message, which is recorded in the log.
        let urlSecret: string | undefined;
        if (auth) {
          // A credential that is itself the URL goes where its owner saved it; any other goes to the host this request names.
          const value = await resolveCredential(o.credentials, auth.$credential);
          if (auth.scheme?.type !== 'url') await assertCredentialHost(o.credentials, auth.$credential, new URL(url).hostname);
          const placed = place(auth.scheme, value, url);
          Object.assign(headers, placed.headers);
          target = placed.url;
          if (auth.scheme?.type === 'url') urlSecret = value;
        }
        const scrub = (m: string): string => (urlSecret ? m.split(urlSecret).join('[credential]').split(target).join('[credential]') : m);
        let res: Awaited<ReturnType<ReturnType<typeof createEgress>>>;
        const method = (init?.method ?? 'GET').toUpperCase();
        const wire = init?.body === undefined || method === 'GET' || method === 'HEAD' ? undefined : encodeBody(init.body, headers);
        try { res = await createEgress(transport, { hosts, allowPrivate: o.allowPrivate, hostKind: 'local', headers })(target, { method, ...(wire === undefined ? {} : { body: wire }) }); } catch (e) {
          if (e instanceof CapError) throw urlSecret ? new CapError(e.slug, scrub(e.message), e.grant) : e;
          // A transport failure is recorded too, so replay reproduces it without touching the network.
          return { error: { slug: 'net-error', message: scrub(`Network request failed: ${(e as Error).message}`) } } as never;
        }
        const body = typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? null);
        const raw = new TextEncoder().encode(body);
        // Small bodies stay inline in the log; large ones are blobs.
        if (raw.length > FETCH_INLINE_BYTES) return { status: res.status, headers: res.headers ?? {}, bodyBlob: await inv.blob.put(raw, 'application/octet-stream') } as never;
        return { status: res.status, headers: res.headers ?? {}, body } as never;
      }) as unknown as { status: number; headers: { [k: string]: string }; body?: string; bodyBlob?: unknown; error?: { slug: string; message: string } };
      if (recd.error) throw new NodeError(recd.error.slug, recd.error.message);
      const rec = { status: recd.status, headers: recd.headers, body: recd.body ?? new TextDecoder().decode(await inv.blob.read(recd.bodyBlob as never)) };
      return {
        ok: rec.status >= 200 && rec.status < 300, status: rec.status, headers: rec.headers,
        text: async () => rec.body, json: async () => JSON.parse(rec.body) as Json, bytes: async () => new TextEncoder().encode(rec.body),
      };
    };
  }

  async function inline(inv: Invocation, def: NodeDefinition, plan: Plan | undefined, runId: string, revealed: string[]): Promise<Outcome> {
    const needs = new Set<string>(def.needs ?? []);
    const lg = (l: string) => (m: string) => inv.log(l, m);
    const ctx: Ctx = {
      config: inv.node.config as never, signal: inv.signal,
      log: { debug: lg('debug'), info: lg('info'), warn: lg('warn'), error: lg('error') },
      run: { runId: '', nodeId: inv.activation.node, wave: 0, iteration: [], attempt: inv.attempt },
      state: {
        get: async (k) => inv.state.get(k), set: async (k, v) => inv.state.set(k, v),
        node: { get: async (k) => inv.state.node.get(k), set: async (k, v) => inv.state.node.set(k, v) },
      },
      now: () => inv.effects.now(), random: () => inv.effects.random(),
      randomBytes: async (n) => {
        if (!Number.isInteger(n) || n < 1 || n > 1024) throw new RangeError('randomBytes takes a whole number from 1 to 1024.');
        // Recorded as hex, so a replay gets the same bytes and the log never needs a second source.
        const hex = await inv.effects.call('randomBytes', () => bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(n))));
        return hexToBytes(hex);
      },
      sleep: (ms) => sleepFor(inv, ms),
      progress: (i) => inv.progress(i), preview: (b) => inv.preview(b as never),
      emit: (outputs) => inv.emit(outputs as never),
      suspend: (r) => Promise.reject(new Suspend(r.kind, r.data, r.timeout)),
      cap: ((name: string) => { access.cap(name); return name === 'mcp' ? mcpFor(inv, plan) : name === 'remote' ? remoteFor(inv, runId) : name === 'llm' ? llmFor(inv) : o.caps?.[name]; }) as Ctx['cap'],
      ...(needs.has('net') ? { fetch: fetchFor(inv) } : {}),
      ...(needs.has('secrets:raw') ? { reveal: async (c: Credential) => {
        const v = await resolveCredential(o.credentials, c.$credential);
        // Kept for the run's trace and prompts; the value itself is never written to the log.
        if (v && !revealed.includes(v)) revealed.push(v);
        return v;
      } } : {}),
      ...(needs.has('blob') ? { blob: {
        put: async (d, opts) => { if (!(d instanceof Uint8Array)) throw new TypeError('Streaming put is not supported yet.'); return inv.blob.put(d, opts.mime) as never; },
        read: (b) => inv.blob.read(b as never),
        stream: () => { throw new CapError('permission-denied', 'ctx.blob.stream is not supported yet.'); },
      } } : {}),
      ...(needs.has('fs') && o.fs ? { fs: {
        readText: async (p) => { access.fs(p, 'read'); return o.fs!.readText(p); },
        writeText: async (p, d) => { access.fs(p, 'write'); await o.fs!.writeText(p, d); },
        list: async (p) => { access.fs(p, 'read'); if (!o.fs!.list) throw new CapError('permission-denied', 'This host cannot list files.'); return o.fs!.list(p); },
        remove: async (p) => { access.fs(p, 'write'); if (!o.fs!.remove) throw new CapError('permission-denied', 'This host cannot delete files.'); await o.fs!.remove(p); },
      } } : {}),
    };
    try {
      return { kind: 'completed', outputs: (await def.run(inv.inputs as never, ctx)) as never };
    } catch (e) {
      if (e instanceof Suspend) return { kind: 'suspended', suspend: { kind: e.kind, ...(e.data === undefined ? {} : { prompt: e.data }), ...(e.timeout ? { timeout: e.timeout } : {}) } };
      throw e;
    }
  }

  const makeHost = (plan?: Plan, runId = 'run', revealed: string[] = []): Host & { dispose(): void } => {
    const sandbox = o.sandbox?.();
    return {
    dispose: () => sandbox?.dispose(),
    clock: o.clock ?? systemClock,
    blobs: o.blobs,
    ...(o.cache ? { cache: o.cache } : {}),
    async execute(inv) {
      const impl = impls[inv.node.type];
      if (!impl) throw new CapError('permission-denied', `No implementation for ${inv.node.type}.`);
      if (impl.executor === 'inline') return inline(inv, impl.def, plan, runId, revealed);
      access.code();
      // A sandboxed type may declare net itself, or a node may list the hosts it reaches in its own `needs.net` (std.code does).
      const needsNet = (impl.needs ?? []).includes('net') || (inv.node.node.needs?.net?.length ?? 0) > 0;
      const opts = { ...impl.limits, ...(needsNet ? { fetch: fetchHook(inv) } : {}), sleep: (ms: number) => sleepFor(inv, ms), ...(o.llm && o.permissions.caps.includes('llm') ? { llm: (r: unknown) => llmFor(inv).complete(r as never) as Promise<unknown> } : {}) };
      return sandbox ? sandbox.run(inv, impl.code, opts) : runQuickJs(inv, impl.code, opts);
    },
  }; };
  /** `ctx.sleep` for inline and sandboxed nodes: one recorded effect on the host clock. */
  async function sleepFor(inv: Invocation, ms: number): Promise<void> {
    if (!Number.isFinite(ms) || ms < 0 || ms > 86_400_000) throw new NodeError('bad-sleep', 'A sleep must be between 0 and 86400000 milliseconds.');
    await inv.effects.call('sleep', async () => { if (!(await (o.clock ?? systemClock).sleep(ms, inv.signal))) throw new NodeError('canceled', 'The sleep was interrupted.'); return null; });
  }
  // QuickJS gets the same guarded fetch, returning the raw record.
  function fetchHook(inv: Invocation): NonNullable<QuickJsOptions['fetch']> {
    const f = fetchFor(inv);
    // Sandboxed code never attaches credentials: `auth` is dropped, so it cannot name a secret.
    return async (url, init) => { const { auth: _auth, ...plain } = (init ?? {}) as FetchInit; const r = await f(url, plain); return { status: r.status, headers: r.headers, body: await r.text() }; };
  }
  const base = makeHost();
  return { host: base, dispose: () => base.dispose(), forPlan: makeHost, info: { permissions: o.permissions, executors } };
}

export interface RunFlowOptions extends RunOptions {
  runId?: string;
  store?: RunStore;
  /** Continue `runId` from its stored log. */
  resume?: boolean;
  answer?: RunOptions['answer'];
}

/** Starts or resumes a run, appending every new event to the run store. */
export async function runFlow(plan: Plan, nh: NodeHost, o: RunFlowOptions = {}): Promise<RunHandle> {
  const runId = o.runId ?? 'run';
  const log = o.resume && o.store ? await o.store.load(runId) : undefined;
  const store = o.store;
  // Appends are chained so events land in the file in seq order.
  let chain: Promise<void> = Promise.resolve();
  const secrets = [...(o.secrets ?? [])];
  const bound = nh.forPlan(plan, runId, secrets);
  const run = startRun(plan, { ...bound, runId }, {
    ...o, secrets, ...(log ? { log } : {}),
    onEvent(ev) { o.onEvent?.(ev); if (store) chain = chain.then(() => store.append(runId, ev)); },
  });
  return { ...run, done: run.done.then(async (r) => { await chain; bound.dispose(); return r; }) };
}


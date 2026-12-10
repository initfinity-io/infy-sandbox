// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Catalog } from '@initfinity/catalog';
import { parseFlowFdl } from '@initfinity/fdl';
import type { CredentialStore, StoredCredential } from './credentials.js';
import type { CommandContext } from './define.js';
import { memoryFs } from './fs.js';

/** A tiny catalog for tests and examples; the real one comes from `@initfinity/catalog`. */
export const TEST_CATALOG: Catalog = {
  catalogSchema: 1,
  catalogRevision: '0123456789abcdef',
  appVersion: '0.0.0-test',
  generatedAt: '2026-01-01T00:00:00.000Z',
  lang: 'en',
  nodes: [
    {
      typeKey: 'number',
      label: 'Number',
      category: 'source',
      runsIn: ['browser', 'cloud'],
      keywords: [],
      fields: [{ key: 'value', label: 'Value', type: 'number' }],
      ports: [{ id: 'out', direction: 'output' }],
      credentials: [],
    },
    {
      typeKey: 'comparison',
      label: 'Comparison',
      category: 'processor',
      runsIn: ['browser', 'cloud'],
      keywords: [],
      fields: [{ key: 'operator', label: 'Operator', type: 'select', options: [{ value: '>', label: '>' }, { value: '<', label: '<' }] }],
      ports: [
        { id: 'a', direction: 'input' },
        { id: 'b', direction: 'input' },
        { id: 'out', direction: 'output' },
      ],
      credentials: [],
    },
  ],
};

export const HELLO_FDL = `#fdl 1
flow "Hello"
a(std.const) value=10
b(std.const) value=5
cmp(std.compare) operator=">"

a.out -> cmp.a
b.out -> cmp.b
`;

/** A v1 flow for the `run` examples. */
export const HELLO_FLOW_JSON = JSON.stringify({ format: 'initfinity.flow/1', id: 'hello', name: 'hello', nodes: [{ id: 'greeting', type: 'std.const', version: 1, config: { value: 'hello' } }], edges: [] });

export const TEST_PLUGIN_FILES: Record<string, string> = {
  '/work/plugins/my-plugin/manifest.json': JSON.stringify({ name: 'my-plugin', version: '1.0.0', description: 'Test plugin', license: 'MIT', security: 'security@example.com', capabilities: ['engine'] }),
  '/work/plugins/my-plugin/index.js': 'export const manifest = {};\nexport async function register(api) { await api.nodes.define({ typeKey: "my-plugin-echo", display: { label: "Echo" }, run: () => ({}) }); }\nexport async function dispose() {}\n',
  '/work/plugins/my-plugin/nodes.json': JSON.stringify([{ typeKey: 'my-plugin-echo', label: 'Echo', ports: [{ id: 'in', direction: 'input' }, { id: 'out', direction: 'output' }] }]),
};

export function testContext(files: Record<string, string | Uint8Array> = { '/work/flows/hello.fdl': HELLO_FDL, '/work/flows/hello.json': HELLO_FLOW_JSON, '/work/.git/HEAD': 'ref: refs/heads/main\n', ...TEST_PLUGIN_FILES }): CommandContext & { fs: ReturnType<typeof memoryFs>; logs: string[] } {
  const logs: string[] = [];
  return {
    log: (m) => void logs.push(m),
    logs,
    env: {},
    cwd: '/work',
    fs: memoryFs(files),
    loadCatalog: async () => TEST_CATALOG,
    confirm: async () => false,
    /** Run logs stay in memory so no test writes under .infy. */
    runStore: (() => { const logs = new Map<string, unknown[]>(); return { append: async (id: string, e: unknown) => void logs.set(id, [...(logs.get(id) ?? []), e]), load: async (id: string) => logs.get(id) ?? [], list: async () => [...logs.keys()] }; })(),
  };
}

/** In-memory credential store for tests. */
export function memoryCredentials(initial: Record<string, StoredCredential> = {}): CredentialStore & { saved: Map<string, StoredCredential> } {
  const saved = new Map(Object.entries(initial));
  return {
    saved,
    load: async (apiUrl) => {
      const credential = saved.get(apiUrl);
      return credential ? { credential, store: 'keychain' as const } : null;
    },
    save: async (apiUrl, credential) => {
      saved.set(apiUrl, credential);
      return 'keychain' as const;
    },
    remove: async (apiUrl) => saved.delete(apiUrl),
  };
}

export const FAKE_FLOW_ID = '3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c';
export const FAKE_NEW_FLOW_ID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
/** A credential the fake API already holds. */
export const FAKE_CREDENTIAL_ID = 'cred_11111111-2222-4333-8444-555555555555';
/** The hidden row the fake gives an inline run; its runs read back like any flow's. */
export const FAKE_SCRATCH_ID = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
export const FAKE_EXECUTION_ID = '5c1f0a52-8f1e-4a3b-9c1d-6e7f8a9b0c1d';
export const FAKE_TOKEN = 'infy_' + 'T'.repeat(49);

export const FAKE_HANDOFF_ID = 'H'.repeat(32);

export interface FakeApiOptions {
  /** Polls that answer authorization_pending before the login is approved. */
  pending?: number;
  /** What the token endpoint finally answers: a token, or an OAuth error code. */
  outcome?: 'approved' | 'access_denied' | 'expired_token';
  /** Answer slow_down once, with this interval. */
  slowDown?: number;
  /** Scopes the fake token holds; routes needing another answer 403 scope_missing. */
  scopes?: string[];
  /** Statuses a run reports on successive reads; the last repeats. Default: running, then completed. */
  runStatuses?: string[];
  /** Error text the finished run carries. */
  runError?: string;
  /** Make an inline run answer 409 scratch_limit_reached. */
  scratchFull?: boolean;
  /** Make the backup routes answer 403 plan_required. */
  backupsNeedPlan?: boolean;
  /** Make deploy answer 422 deploy_blocked with this message. */
  deployBlocked?: string;
  /** Make publish answer 422 publish_blocked with this message. */
  publishBlocked?: string;
  /** Make credential delete answer 409 credential_in_use unless force=true. */
  credentialInUse?: boolean;
  /** Further tokens the API accepts besides FAKE_TOKEN (an older sign-in being replaced). */
  alsoValid?: string[];
  /** Replace any response: return a Response to short-circuit. */
  override?: (req: FakeRequest) => Response | undefined;
}
export interface FakeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
}

export interface FakeApi {
  fetch: typeof fetch;
  requests: FakeRequest[];
  /** The cloud copy of FAKE_FLOW_ID. Change `definition` and `etag` to simulate someone else saving. */
  remote: { name: string; enabled: boolean; definition: string; etag: string };
  /** Every credential value the fake API was sent, so tests can check where the secret did and did not go. */
  secretsReceived: string[];
  /** Every PUT that reached the fake storage host, with whether it carried an Authorization header. */
  uploads: Array<{ url: string; bytes: number; authorized: boolean }>;
}

/** A stand-in for the `/api/cli/v1` server, with the same JSON shapes. `requests` records every call. */
export function fakeApi(options: FakeApiOptions = {}): FakeApi {
  const requests: FakeRequest[] = [];
  const uploads: Array<{ url: string; bytes: number; authorized: boolean }> = [];
  const backups: Array<{ id: string; name: string; size: number; createdAt: string }> = [{ id: '11111111-2222-3333-4444-666666666666', name: 'old.zip', size: 2_000_000, createdAt: '2026-11-01T00:00:00.000Z' }];
  let pendingUpload: { key: string; size: number } | null = null;
  let polls = 0;
  let requestedOrg: string | null = null;
  let slowed = false;
  const scopes = options.scopes ?? ['account:read', 'flows:read', 'executions:read'];
  const flow = parseFlowFdl(HELLO_FDL).flow;
  const definition = JSON.stringify(flow);
  let saves = 0;
  let reads = 0;
  const statuses = options.runStatuses ?? ['running', 'completed'];
  const remote = { name: 'Cloud flow', enabled: false, definition, etag: '"abc123"' };
  const published = new Set<string>(['daily-digest']);
  let acceptedPluginTerms = false;
  const secretsReceived: string[] = [];
  const stored = new Map<string, { name: string | null; provider: string | null }>([[FAKE_CREDENTIAL_ID, { name: 'Slack webhook', provider: 'slack' }]]);
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req-test', ...headers } });
  const need = (scope: string, req: FakeRequest) => {
    if (![FAKE_TOKEN, ...(options.alsoValid ?? [])].some((t) => req.headers.get('authorization') === `Bearer ${t}`)) return json({ error: { code: 'unauthorized', message: 'Missing, invalid, expired or revoked token' } }, 401);
    return scopes.includes(scope) ? null : json({ error: { code: 'scope_missing', message: `This token lacks the ${scope} scope`, details: { scope } } }, 403);
  };

  // Idempotency-Key, as the server does it: the first success is remembered and replayed; the same key
  // with a different request is refused. Failures are not remembered.
  const seenKeys = new Map<string, { fingerprint: string; response: Response }>();
  const keyed = (req: FakeRequest, make: () => Response): Response => {
    const key = req.headers.get('idempotency-key');
    if (!key) return make();
    const fingerprint = `${req.method} ${req.path} ${JSON.stringify(req.body)}`;
    const seen = seenKeys.get(key);
    if (seen) {
      if (seen.fingerprint !== fingerprint) return json({ error: { code: 'idempotency_key_reused', message: 'This Idempotency-Key was already used for a different request' } }, 422);
      const headers = new Headers(seen.response.headers);
      headers.set('idempotent-replayed', 'true');
      return new Response(seen.response.clone().body, { status: seen.response.status, headers });
    }
    const response = make();
    if (response.ok) seenKeys.set(key, { fingerprint, response: response.clone() });
    return response;
  };

  const impl = async (input: URL | RequestInfo, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const req: FakeRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    if (url.host === 'storage.example') {
      const size = init?.body instanceof Uint8Array ? init.body.length : 0;
      uploads.push({ url: url.toString(), bytes: size, authorized: req.headers.has('authorization') });
      return new Response(null, { status: req.method === 'PUT' ? 200 : 405 });
    }
    requests.push(req);
    const over = options.override?.(req);
    if (over) return over;

    if (req.path === '/api/cli/v1/auth/device' && req.method === 'POST') {
      requestedOrg = (req.body as { organization?: string } | undefined)?.organization ?? null;
      return json({
        device_code: 'D'.repeat(43),
        user_code: 'BCDF-GHJK',
        verification_uri: 'https://initfinity.io/auth/cli',
        verification_uri_complete: 'https://initfinity.io/auth/cli?code=BCDF-GHJK',
        expires_in: 600,
        interval: 5,
      });
    }
    if (req.path === '/api/cli/v1/auth/token' && req.method === 'POST') {
      polls++;
      if (options.slowDown && !slowed) {
        slowed = true;
        return json({ error: 'slow_down', interval: options.slowDown }, 400);
      }
      if (polls <= (options.pending ?? 0)) return json({ error: 'authorization_pending' }, 400);
      if (options.outcome === 'access_denied' || options.outcome === 'expired_token') return json({ error: options.outcome }, 400);
      return json({ access_token: FAKE_TOKEN, token_type: 'bearer', expires_at: '2027-02-04T00:00:00.000Z', scopes, organization_id: requestedOrg ? `org_${requestedOrg}` : null });
    }
    if (req.path === '/api/cli/v1/whoami') {
      const denied = need('account:read', req);
      return denied ?? json({ userId: 'user_1', email: 'dev@example.com', plan: 'pro', auth: 'token', token: { id: 't1', scopes, flowIds: [] }, organizationId: null });
    }
    if (req.path === '/api/cli/v1/flows' && req.method === 'POST') {
      const denied = need('flows:write', req);
      if (denied) return denied;
      const body = req.body as { name?: string; definition?: string };
      if (!body?.name || !body.definition) return json({ error: { code: 'invalid_request', message: 'name is required' } }, 400);
      return keyed(req, () => json({ id: FAKE_NEW_FLOW_ID, name: body.name, enabled: false, etag: '"new1"', createdAt: '2026-01-03T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z' }, 201, { etag: '"new1"' }));
    }
    if (req.path === '/api/cli/v1/handoffs' && req.method === 'POST') {
      const denied = need('flows:write', req);
      if (denied) return denied;
      const payload = (req.body as { payload?: unknown } | undefined)?.payload;
      if (typeof payload !== 'string' || !/^[A-Za-z0-9_-]+$/.test(payload)) return json({ error: { code: 'invalid_request', message: 'payload must be a base64url string', details: { field: 'payload' } } }, 400);
      return json({ id: FAKE_HANDOFF_ID, expiresAt: '2026-01-06T00:05:00.000Z' }, 201);
    }
    if (req.path === '/api/cli/v1/flows') {
      const denied = need('flows:read', req);
      return (
        denied ??
        json({ flows: [{ id: FAKE_FLOW_ID, name: remote.name, enabled: remote.enabled, bytes: remote.definition.length, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }], nextCursor: null })
      );
    }
    if (req.path === '/api/cli/v1/schedules') {
      const denied = need('flows:read', req);
      if (denied) return denied;
      const only = req.query.get('flow');
      // A live flow has one schedule, on its interval node; a flow that is switched off has none.
      const mine = remote.enabled && (only === null || only === FAKE_FLOW_ID);
      return json({ schedules: mine ? [{ flowId: FAKE_FLOW_ID, flowName: remote.name, nodeId: 'interval-1', cron: '0 9 * * *', enabled: true, lastRunAt: null, nextRunAt: '2026-01-06T09:00:00.000Z' }] : [] });
    }
    if (req.path.startsWith('/api/cli/v1/backups')) {
      const denied = need('backups:manage', req);
      if (denied) return denied;
      if (options.backupsNeedPlan && req.method !== 'GET') return json({ error: { code: 'plan_required', message: 'Cloud backups need a Pro or Team plan' } }, 403);
      if (req.path === '/api/cli/v1/backups' && req.method === 'GET') return json({ backups, usedBytes: backups.reduce((a, b) => a + b.size, 0), quotaBytes: 50_000_000 });
      if (req.path === '/api/cli/v1/backups/uploads' && req.method === 'POST') {
        const b = req.body as { name: string; size: number };
        pendingUpload = { key: 'backups/user/abc.zip', size: b.size };
        return json({ uploadUrl: 'https://storage.example/put?sig=1', key: pendingUpload.key, expiresIn: 900, name: b.name });
      }
      if (req.path === '/api/cli/v1/backups' && req.method === 'POST') {
        const b = req.body as { key: string; name: string };
        if (!pendingUpload || pendingUpload.key !== b.key || uploads.length === 0) return json({ error: { code: 'invalid_request', message: 'The upload was not found; finish uploading the file before registering it', details: { field: 'key' } } }, 400);
        const row = { id: '11111111-2222-3333-4444-777777777777', name: b.name.toLowerCase().endsWith('.zip') ? b.name : `${b.name}.zip`, size: pendingUpload.size, createdAt: '2026-11-07T00:00:00.000Z' };
        backups.unshift(row);
        return json(row, 201);
      }
    }
    if (req.path === '/api/cli/v1/token/revoke' && req.method === 'POST') {
      const denied = need('account:read', req);
      return denied ?? json({ revoked: true });
    }
    if (req.path === '/api/cli/v1/orgs') {
      const denied = need('account:read', req);
      return denied ?? json({ orgs: [{ id: 'org_acme', name: 'Acme', slug: 'acme', role: 'admin', plan: 'team', current: false }] });
    }
    if (req.path === '/api/cli/v1/usage') {
      const denied = need('account:read', req);
      return denied ?? json({ used: 7, limit: 100, plan: 'pro', resetAt: '2026-12-01T00:00:00.000Z', outbound: { used: null, limit: 5000 } });
    }
    const live = /^\/api\/cli\/v1\/flows\/([^/]+)\/(deploy|undeploy)$/.exec(req.path);
    if (live && live[1] === FAKE_FLOW_ID && req.method === 'POST') {
      const denied = need('flows:deploy', req);
      if (denied) return denied;
      const ifMatch = req.headers.get('if-match');
      if (ifMatch && ifMatch !== remote.etag) return json({ error: { code: 'precondition_failed', message: 'The flow changed since you last read it', details: { currentEtag: remote.etag } } }, 412, { etag: remote.etag });
      if (live[2] === 'deploy' && options.deployBlocked) return json({ error: { code: 'deploy_blocked', message: options.deployBlocked } }, 422);
      remote.enabled = live[2] === 'deploy';
      return json({ id: FAKE_FLOW_ID, name: remote.name, enabled: remote.enabled, etag: remote.etag, updatedAt: '2026-01-04T00:00:00.000Z' });
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}/publish` && req.method === 'POST') {
      const denied = need('flows:publish', req);
      if (denied) return denied;
      const body = (req.body ?? {}) as { slug?: string; title?: string };
      if (typeof body.slug !== 'string' || !/^[a-z0-9][a-z0-9-]{2,29}$/.test(body.slug)) return json({ error: { code: 'invalid_request', message: 'Subdomain must be 3 to 30 lowercase letters, numbers, or hyphens', details: { field: 'slug' } } }, 400);
      if (options.publishBlocked) return json({ error: { code: 'publish_blocked', message: options.publishBlocked, details: { reason: 'plaintext_secret' } } }, 422);
      published.add(body.slug);
      return json({ slug: body.slug, url: `/f/dev/${body.slug}`, title: body.title?.trim() || remote.name });
    }
    if (req.path === '/api/cli/v1/plugins/terms' && req.method === 'GET') {
      const denied = need('plugins:publish', req);
      return denied ?? json({ version: 'v-test', text: 'Test terms' });
    }
    const pluginUp = /^\/api\/cli\/v1\/plugins\/([a-z][a-z0-9-]{2,39})\/versions$/.exec(req.path);
    if (pluginUp && req.method === 'POST') {
      const denied = need('plugins:publish', req);
      if (denied) return denied;
      const body = (req.body ?? {}) as { package?: string; acceptTerms?: string };
      if (body.acceptTerms === 'v-test') acceptedPluginTerms = true;
      if (!acceptedPluginTerms) return json({ error: { code: 'terms_required', message: 'Accept the plugin developer terms first', details: { version: 'v-test' } } }, 403);
      if (typeof body.package !== 'string' || body.package === '') return json({ error: { code: 'invalid_request', message: 'package is required', details: { field: 'package' } } }, 400);
      return json({ name: pluginUp[1], version: '1.0.0', status: 'pending', scan: { blocked: [], review: ['first version of a new plugin'], notes: [] } }, 201);
    }
    const pluginHide = /^\/api\/cli\/v1\/plugins\/([a-z][a-z0-9-]{2,39})\/withdraw$/.exec(req.path);
    if (pluginHide && req.method === 'POST') {
      const denied = need('plugins:publish', req);
      if (denied) return denied;
      if (pluginHide[1] !== 'my-plugin') return json({ error: { code: 'not_found', message: 'Plugin not found' } }, 404);
      return json({ name: pluginHide[1], hidden: 2 });
    }
    const pluginStatus = /^\/api\/cli\/v1\/plugins\/([a-z][a-z0-9-]{2,39})\/versions\/([^/]+)$/.exec(req.path);
    if (pluginStatus && req.method === 'GET') {
      const denied = need('plugins:publish', req);
      if (denied) return denied;
      if (pluginStatus[1] !== 'my-plugin') return json({ error: { code: 'not_found', message: 'Version not found' } }, 404);
      return json({ name: pluginStatus[1], version: pluginStatus[2], status: 'pending', scan: { blocked: [], review: [], notes: [] }, reviewNote: null, createdAt: '2026-01-04T00:00:00.000Z' });
    }
    if (req.path === '/api/cli/v1/published' && req.method === 'GET') {
      const denied = need('flows:read', req);
      if (denied) return denied;
      return json({ pages: [...published].map((slug) => ({ slug, title: 'Daily digest', description: null, url: `/f/dev/${slug}`, status: 'public', reviewed: false, updatedAt: '2026-01-04T00:00:00.000Z' })) });
    }
    if (req.path === '/api/cli/v1/credentials') {
      const denied = need('credentials:manage', req);
      if (denied) return denied;
      const view = (id: string) => ({ id, ...stored.get(id)!, createdAt: '2026-01-04T00:00:00.000Z', updatedAt: '2026-01-04T00:00:00.000Z' });
      if (req.method === 'GET') return json({ credentials: [...stored.keys()].map(view) });
      if (req.method === 'POST') {
        const body = (req.body ?? {}) as { name?: string; provider?: string; value?: string };
        if (!body.name || !body.value) return json({ error: { code: 'invalid_request', message: 'name and value are required', details: { field: body.name ? 'value' : 'name' } } }, 400);
        secretsReceived.push(body.value);
        const id = `cred_00000000-0000-4000-8000-${String(stored.size).padStart(12, '0')}`;
        stored.set(id, { name: body.name, provider: body.provider ?? null });
        return json(view(id), 201);
      }
    }
    const cred = /^\/api\/cli\/v1\/credentials\/([^/]+)$/.exec(req.path);
    if (cred) {
      const denied = need('credentials:manage', req);
      if (denied) return denied;
      const id = cred[1]!;
      if (!stored.has(id)) return json({ error: { code: 'not_found', message: 'Credential not found' } }, 404);
      if (req.method === 'PUT') {
        const body = (req.body ?? {}) as { name?: string; provider?: string; value?: string };
        if (body.value) secretsReceived.push(body.value);
        const prev = stored.get(id)!;
        stored.set(id, { name: body.name ?? prev.name, provider: body.provider ?? prev.provider });
        return json({ id, ...stored.get(id)!, createdAt: '2026-01-04T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' });
      }
      if (req.method === 'DELETE') {
        if (options.credentialInUse && req.query.get('force') !== 'true') return json({ error: { code: 'credential_in_use', message: '1 live flow(s) use this credential; they would stop working. Pass force to delete it anyway', details: { flows: [{ id: FAKE_FLOW_ID, name: remote.name }] } } }, 409);
        stored.delete(id);
        return json({ id, deleted: true });
      }
    }
    const unpub = /^\/api\/cli\/v1\/published\/([^/]+)$/.exec(req.path);
    if (unpub && req.method === 'DELETE') {
      const denied = need('flows:publish', req);
      if (denied) return denied;
      if (!published.delete(unpub[1]!)) return json({ error: { code: 'not_found', message: 'No published page with that slug' } }, 404);
      return json({ slug: unpub[1], unpublished: true });
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}/run` && req.method === 'POST') {
      const denied = need('flows:run', req);
      if (denied) return denied;
      if (!remote.enabled && (req.body as { draft?: boolean } | undefined)?.draft !== true) return json({ error: { code: 'flow_not_live', message: 'This flow is switched off; deploy it or run it as a draft' } }, 409);
      return keyed(req, () => json({ executionId: FAKE_EXECUTION_ID, status: 'queued' }, 202));
    }
    if (req.path === '/api/cli/v1/runs' && req.method === 'POST') {
      const denied = need('flows:run', req);
      if (denied) return denied;
      if (options.scratchFull) return json({ error: { code: 'scratch_limit_reached', message: 'You already have 20 recent inline runs; they are cleared after 24 hours', details: { limit: 20 } } }, 409);
      if (typeof (req.body as { definition?: unknown } | undefined)?.definition !== 'string') return json({ error: { code: 'invalid_request', message: 'definition must be a string of JSON', details: { field: 'definition' } } }, 400);
      return keyed(req, () => json({ flowId: FAKE_SCRATCH_ID, executionId: FAKE_EXECUTION_ID, status: 'queued', expiresAt: '2026-01-06T10:00:00.000Z' }, 202));
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}/executions` || req.path === `/api/cli/v1/flows/${FAKE_SCRATCH_ID}/executions`) {
      const denied = need('executions:read', req);
      return denied ?? json({ executions: [{ id: FAKE_EXECUTION_ID, status: 'completed', error: null, durationMs: 42, draft: false, createdAt: '2026-01-05T10:00:00.000Z', updatedAt: '2026-01-05T10:00:01.000Z' }] });
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}/executions/${FAKE_EXECUTION_ID}` || req.path === `/api/cli/v1/flows/${FAKE_SCRATCH_ID}/executions/${FAKE_EXECUTION_ID}`) {
      const denied = need('executions:read', req);
      if (denied) return denied;
      const status = statuses[Math.min(reads++, statuses.length - 1)]!;
      const done = status === 'completed' || status === 'failed';
      return json({ id: FAKE_EXECUTION_ID, status, error: status === 'failed' ? (options.runError ?? 'Node failed') : null, result: done && status === 'completed' ? '{"sum":15}' : null, resultTruncated: false, durationMs: done ? 42 : null, draft: false, createdAt: '2026-01-05T10:00:00.000Z', updatedAt: '2026-01-05T10:00:01.000Z' });
    }
    const restore = /^\/api\/cli\/v1\/flows\/([^/]+)\/versions\/([^/]+)\/restore$/.exec(req.path);
    if (restore && restore[1] === FAKE_FLOW_ID && req.method === 'POST') {
      const denied = need('flows:write', req);
      if (denied) return denied;
      const ifMatch = req.headers.get('if-match');
      if (!ifMatch) return json({ error: { code: 'precondition_required', message: 'Send If-Match' } }, 428);
      if (ifMatch !== remote.etag) return json({ error: { code: 'precondition_failed', message: 'The flow changed since you last read it', details: { currentEtag: remote.etag } } }, 412, { etag: remote.etag });
      if (restore[2] !== FAKE_NEW_FLOW_ID) return json({ error: { code: 'not_found', message: 'Version not found' } }, 404);
      remote.etag = `"restored${++saves}"`;
      return json({ id: FAKE_FLOW_ID, name: remote.name, enabled: remote.enabled, etag: remote.etag, updatedAt: '2026-01-04T00:00:00.000Z' }, 200, { etag: remote.etag });
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}/versions`) {
      const denied = need('flows:read', req);
      return denied ?? json({ versions: [{ id: FAKE_NEW_FLOW_ID, name: remote.name, etag: remote.etag, bytes: remote.definition.length, createdAt: '2026-01-02T00:00:00.000Z' }] });
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}` && req.method === 'PUT') {
      const denied = need('flows:write', req);
      if (denied) return denied;
      const ifMatch = req.headers.get('if-match');
      if (!ifMatch) return json({ error: { code: 'precondition_required', message: 'Send If-Match' } }, 428);
      if (ifMatch !== remote.etag) return json({ error: { code: 'precondition_failed', message: 'The flow changed since you last read it', details: { currentEtag: remote.etag } } }, 412, { etag: remote.etag });
      const body = req.body as { name?: string; definition?: string };
      if (body.definition) remote.definition = body.definition;
      if (body.name) remote.name = body.name;
      remote.etag = `"saved${++saves}"`;
      return json({ id: FAKE_FLOW_ID, name: remote.name, enabled: remote.enabled, etag: remote.etag, updatedAt: '2026-01-04T00:00:00.000Z' }, 200, { etag: remote.etag });
    }
    if (req.path === `/api/cli/v1/flows/${FAKE_FLOW_ID}`) {
      const denied = need('flows:read', req);
      return denied ?? json({ id: FAKE_FLOW_ID, name: remote.name, enabled: remote.enabled, definition: remote.definition, etag: remote.etag, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }, 200, { etag: remote.etag });
    }
    return json({ error: { code: 'not_found', message: 'Flow not found' } }, 404);
  };
  return { fetch: impl as typeof fetch, requests, remote, secretsReceived, uploads };
}
